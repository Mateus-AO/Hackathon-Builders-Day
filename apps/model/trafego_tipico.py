"""Trânsito típico de sábado de manhã a partir do GPS oficial da frota do Rio.

Lê os arquivos de histórico ($MOBILIDADE_DIR/historico/gps-2026-11-DD.jsonl.xz),
calcula a velocidade entre registros consecutivos de cada ônibus (descartando
saltos > 120 km/h, intervalos > 120 s, paradas prolongadas em ponto final e VLT)
e agrega por quadrícula de 250 m e faixa de 10 minutos (horário do Rio, BRT).

Uso:
    python trafego_tipico.py --dias 07 14 --saida data/trafego_tipico_07_14.json
    python trafego_tipico.py --dias 07 14 21 --saida data/trafego_tipico.json
"""
import argparse
import collections
import datetime as dt
import gzip
import json
import lzma
import math
import os
import statistics
import sys
import time
from pathlib import Path

AQUI = Path(__file__).resolve().parent
OFFICIAL = Path(os.environ.get('MOBILIDADE_DIR') or AQUI / 'dados' / 'mobilidade')
SCRIPTS_DIR = OFFICIAL / 'scripts'
if SCRIPTS_DIR.is_dir() and str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

try:
    from baseline_previsao import abre_gps, dist_m, epoch  # noqa: E402
except ImportError:
    def abre_gps(caminho):
        if caminho.endswith('.xz'):
            return lzma.open(caminho, 'rt', encoding='utf-8')
        if caminho.endswith('.gz'):
            return gzip.open(caminho, 'rt', encoding='utf-8')
        return open(caminho, encoding='utf-8')

    def epoch(s):
        try:
            x = float(s)
            return x / 1000 if x > 1e11 else x
        except ValueError:
            return dt.datetime.fromisoformat(str(s).replace('Z', '+00:00')).timestamp()

    def dist_m(a, b, c, d):
        p1, p2 = math.radians(a), math.radians(c)
        x = (math.sin((p2 - p1) / 2) ** 2
             + math.cos(p1) * math.cos(p2) * math.sin(math.radians(d - b) / 2) ** 2)
        return 2 * 6371000 * math.asin(math.sqrt(x))

BRT = dt.timezone(dt.timedelta(hours=-3))
LAT0 = -22.9
LON0 = -43.2
KX = 111320.0 * math.cos(math.radians(LAT0))
KY = 110540.0
GRID_M = 250
SLOT_MIN = 10
MIN_N = 20
MAX_DT_S = 120.0
MAX_VEL_KMH = 120.0
PARADO_VEL_KMH = 1.0
PARADO_MIN_S = 180.0
PARADO_MAX_DIST_M = 50.0

PADRAO_JSON = AQUI / 'data' / 'trafego_tipico.json'
_CACHE = {}


def quadricula(lat, lon):
    """Retorna (ix, iy) da quadrícula de GRID_M metros."""
    ix = math.floor(((lon - LON0) * KX) / GRID_M)
    iy = math.floor(((lat - LAT0) * KY) / GRID_M)
    return ix, iy


def centro_quadricula(ix, iy):
    """Retorna (lat, lon) aproximados do centro da quadrícula (ix, iy)."""
    lon = LON0 + ((ix + 0.5) * GRID_M) / KX
    lat = LAT0 + ((iy + 0.5) * GRID_M) / KY
    return round(lat, 5), round(lon, 5)


def eh_vlt(registro):
    """Identifica registros do VLT para exclusão."""
    modo = (registro.get('modo') or '').strip().lower()
    if 'vlt' in modo:
        return True
    servico = (registro.get('servico') or '').strip().lower()
    if servico.startswith('vlt'):
        return True
    return False


def percentil(ordenado, p):
    """Percentil p (0..100) por interpolação linear em lista já ordenada."""
    n = len(ordenado)
    if n == 1:
        return ordenado[0]
    pos = (n - 1) * (p / 100.0)
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return ordenado[lo]
    return ordenado[lo] + (ordenado[hi] - ordenado[lo]) * (pos - lo)


def ler_gps_dia(caminho):
    """Lê um arquivo gps-AAAA-MM-DD.jsonl.xz agrupado por id_veiculo, excluindo VLT."""
    por_veiculo = collections.defaultdict(list)
    with abre_gps(str(caminho)) as f:
        for linha in f:
            try:
                bloco = json.loads(linha)
            except json.JSONDecodeError:
                continue
            recebido = epoch(bloco['minuto_utc'])
            for r in bloco.get('registros', ()):
                if eh_vlt(r):
                    continue
                lat = r.get('latitude')
                lon = r.get('longitude')
                ts_str = r.get('datetime')
                vid = r.get('id_veiculo')
                if lat is None or lon is None or not ts_str or not vid:
                    continue
                try:
                    t = epoch(ts_str)
                    lat = float(lat)
                    lon = float(lon)
                except (TypeError, ValueError):
                    continue
                if t < recebido - 600 or t > recebido + 120:
                    continue
                por_veiculo[vid].append((t, lat, lon))
    return por_veiculo


def acumular_velocidades(por_veiculo, baldes):
    """Calcula velocidades entre registros consecutivos e adiciona em baldes[(ix, iy, faixa)]."""
    for regs in por_veiculo.values():
        if len(regs) < 2:
            continue
        regs.sort(key=lambda x: x[0])

        # Monta segmentos válidos (dt em (0, MAX_DT_S], vel <= MAX_VEL_KMH)
        segmentos = []
        for i in range(len(regs) - 1):
            t1, lat1, lon1 = regs[i]
            t2, lat2, lon2 = regs[i + 1]
            dt_s = t2 - t1
            if dt_s <= 0 or dt_s > MAX_DT_S:
                segmentos.append(None)
                continue
            d_m = dist_m(lat1, lon1, lat2, lon2)
            vel_kmh = (d_m / dt_s) * 3.6
            if vel_kmh > MAX_VEL_KMH:
                segmentos.append(None)
                continue
            segmentos.append((t1, t2, lat1, lon1, lat2, lon2, vel_kmh))

        # Detecta sequências contínuas de veículo parado em ponto final/garagem
        descartar = [False] * len(segmentos)
        n_seg = len(segmentos)
        i = 0
        while i < n_seg:
            seg = segmentos[i]
            if seg is None or seg[6] >= PARADO_VEL_KMH:
                i += 1
                continue
            j = i
            while j < n_seg and segmentos[j] is not None and segmentos[j][6] < PARADO_VEL_KMH:
                j += 1
            duracao = segmentos[j - 1][1] - segmentos[i][0]
            desloc = dist_m(segmentos[i][2], segmentos[i][3], segmentos[j - 1][4], segmentos[j - 1][5])
            if duracao >= PARADO_MIN_S and desloc < PARADO_MAX_DIST_M:
                for k in range(i, j):
                    descartar[k] = True
            i = j

        for idx, seg in enumerate(segmentos):
            if seg is None or descartar[idx]:
                continue
            t1, t2, lat1, lon1, lat2, lon2, vel_kmh = seg
            lat_m = (lat1 + lat2) * 0.5
            lon_m = (lon1 + lon2) * 0.5
            ix, iy = quadricula(lat_m, lon_m)
            t_mid = (t1 + t2) * 0.5
            brt = dt.datetime.fromtimestamp(t_mid, tz=BRT)
            faixa = ((brt.hour * 60 + brt.minute) // SLOT_MIN) * SLOT_MIN
            baldes[(ix, iy, faixa)].append(vel_kmh)


def construir_tabela(dias, mobilidade_dir=None):
    """Processa os dias informados e retorna o dicionário pronto para serialização em JSON."""
    base = Path(mobilidade_dir) if mobilidade_dir else OFFICIAL
    baldes = collections.defaultdict(list)
    dias_norm = []

    for dia in dias:
        dd = str(dia).strip().zfill(2)
        nome_dia = f'2026-11-{dd}'
        caminho = base / 'historico' / f'gps-{nome_dia}.jsonl.xz'
        if not caminho.is_file():
            raise FileNotFoundError(f'Arquivo de GPS não encontrado: {caminho}')
        dias_norm.append(nome_dia)
        por_veiculo = ler_gps_dia(caminho)
        acumular_velocidades(por_veiculo, baldes)

    celulas = {}
    total_publicadas = 0
    for (ix, iy, faixa), valores in baldes.items():
        n = len(valores)
        if n < MIN_N:
            continue
        valores.sort()
        chave_grid = f'{ix},{iy}'
        if chave_grid not in celulas:
            celulas[chave_grid] = {}
        celulas[chave_grid][str(faixa)] = {
            'mediana': round(percentil(valores, 50), 1),
            'p25': round(percentil(valores, 25), 1),
            'p75': round(percentil(valores, 75), 1),
            'n': n,
        }
        total_publicadas += 1

    # Ordena chaves para saída determinística
    celulas_ord = {
        k: dict(sorted(v.items(), key=lambda kv: int(kv[0])))
        for k, v in sorted(celulas.items())
    }

    return {
        'source': 'SMTR/Prefeitura do Rio: GPS da frota',
        'period': {
            'days': dias_norm,
            'window': '10h00-11h30 (BRT)',
        },
        'unit': 'km/h',
        'grid_m': GRID_M,
        'slot_min': SLOT_MIN,
        'min_n': MIN_N,
        'origin': {'lat0': LAT0, 'lon0': LON0},
        'published_cells': total_publicadas,
        'cells': celulas_ord,
    }


def _carregar_indice(caminho=None):
    arq = Path(caminho) if caminho is not None else PADRAO_JSON
    chave = str(arq.resolve())
    if chave not in _CACHE:
        with open(arq, encoding='utf-8') as f:
            dados = json.load(f)
        celulas = dados.get('cells', {})
        medianas_dia = {}
        for grid_k, faixas in celulas.items():
            meds = [info['mediana'] for info in faixas.values() if 'mediana' in info]
            if meds:
                medianas_dia[grid_k] = round(statistics.median(meds), 1)
        _CACHE[chave] = (celulas, medianas_dia)
    return _CACHE[chave]


def velocidade_tipica(lat, lon, minuto_do_dia, caminho=None):
    """Retorna a velocidade típica (km/h) para (lat, lon, minuto_do_dia).

    Fallback:
    1. Faixa exata de 10 min na quadrícula.
    2. Faixa vizinha (-10 min / +10 min) na mesma quadrícula.
    3. Mediana da quadrícula no dia todo.
    Retorna None se a quadrícula não tiver dados publicados.
    """
    celulas, medianas_dia = _carregar_indice(caminho)
    ix, iy = quadricula(lat, lon)
    grid_k = f'{ix},{iy}'
    faixas = celulas.get(grid_k)
    if not faixas:
        return None

    # minuto_do_dia é horário do Rio (BRT); quem tem epoch UTC converte com ((T - 3*3600) % 86400) / 60.
    faixa = ((int(minuto_do_dia) % 1440) // SLOT_MIN) * SLOT_MIN
    exata = faixas.get(str(faixa))
    if exata is not None:
        return exata['mediana']

    vizinhas = []
    for delta in (-SLOT_MIN, SLOT_MIN):
        v = faixas.get(str(faixa + delta))
        if v is not None:
            vizinhas.append(v['mediana'])
    if vizinhas:
        return round(sum(vizinhas) / len(vizinhas), 1)

    return medianas_dia.get(grid_k)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--dias', nargs='+', required=True, help='Dias de novembro/2026 (ex.: 07 14)')
    parser.add_argument('--saida', required=True, type=Path, help='Caminho do JSON de saída')
    parser.add_argument('--mobilidade-dir', type=Path, default=None, help='Sobrescreve MOBILIDADE_DIR')
    args = parser.parse_args()

    t0 = time.perf_counter()
    tabela = construir_tabela(args.dias, args.mobilidade_dir)
    args.saida.parent.mkdir(parents=True, exist_ok=True)
    with open(args.saida, 'w', encoding='utf-8') as f:
        json.dump(tabela, f, ensure_ascii=False, separators=(',', ':'))
    dt_exec = time.perf_counter() - t0
    tam = args.saida.stat().st_size
    print(
        f'Gravado {args.saida} ({tam:,} bytes) | '
        f'{tabela["published_cells"]:,} células em {len(tabela["cells"]):,} quadrículas | '
        f'{dt_exec:.2f}s'
    )


if __name__ == '__main__':
    main()
