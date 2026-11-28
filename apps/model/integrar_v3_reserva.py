"""Bancada offline da v3. Treino e calibração em 07/14, escore oficial em 21/11."""
import argparse
import bisect
import collections
import concurrent.futures
import csv
import functools
import json
import math
from pathlib import Path
import sys

import lightgbm as lgb
import numpy as np

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import avaliar_local as aval
import modelo_eta as modelo
import trafego_tipico as tipico
import trajeto
import chegadas_observadas as oficial
from chegadas_observadas import KX, KY, LAT0

GTFS = aval.D / 'referencias' / 'gtfs_schedule.zip'
SAIDA = AQUI / 'saida' / 'integracao-v3-reserva'
PEDIDOS = AQUI / 'saida' / 'pedidos-rede-21-1410.csv'
BASE = modelo.BASE
NAN = float('nan')

EXTRAS = [
    # atraso a montante
    'atraso3', 'atraso6', 'atraso12', 'razao3', 'razao6', 'razao12',
    'atraso_linha6', 'razao_linha6',
    # headway e ônibus da frente
    'hw_destino', 'hw_par', 'hw_atual', 'lider_viagem', 'lider_razao', 'lider_idade', 'lider_eta',
    'lider2_razao', 'lider_n',
    # trânsito típico
    'eta_tipico', 'cob_tipico', 'razao_agora_tipico', 'ritmo_tipico600', 'eta_tipico_ritmo',
    # parada e veículo do mesmo traçado à frente
    'dist_ponto', 'parado_longe', 'terminal', 'frente_dist', 'frente_parado', 'frente_v300',
    'frente_idade', 'frente_antes_destino',
    # relativos à heurística
    'base_por_km', 'misto_linha', 'ultima_linha', 'grade_linha',
]

class InstanteExtra(trajeto.Instante):
    """Guarda também quando cada veículo passou por cada ponto de cada traçado."""

    def __init__(self, *args, **kwargs):
        self.no_ponto = collections.defaultdict(dict)  # (traçado, ponto) -> {veículo: instante}
        self.minhas = collections.defaultdict(dict)    # (veículo, traçado) -> {ponto: instante}

        super().__init__(*args, **kwargs)

    def _percorrer(self, registros):
        self._atual = len(self.veiculos)
        return super()._percorrer(registros)

    def _percorrer_traçado(self, shape, registros, x, y, proprias):
        antes = len(proprias)
        trecho = super()._percorrer_traçado(shape, registros, x, y, proprias)
        for fim, _, (_, ponto) in proprias[antes:]:
            quem = self._atual
            self.no_ponto[(shape, ponto)][quem] = fim
            self.minhas[(quem, shape)][ponto] = fim
        return trecho

    def numerar(self):
        # `veiculos` é preenchido na ordem de chamada de `_percorrer`.
        self.numero = {v: i for i, v in enumerate(self.veiculos)}
        self.frota = collections.defaultdict(list)  # traçado -> [(metros, veículo, idade, parado, v300)]
        for veiculo, estado in self.veiculos.items():
            trecho = estado['trecho']
            if trecho is None:
                continue
            historia = trecho['no_trajeto']
            t, metros = historia[-1]
            if self.T - t > 300:
                continue
            antigo = next(h for h in historia if h[0] >= t - 300)
            v300 = (metros - antigo[1]) / (t - antigo[0]) if t > antigo[0] else NAN
            self.frota[trecho['shape']].append((metros, veiculo, self.T - t, parado_ha(historia), v300))
        for lista in self.frota.values():
            lista.sort()


def parado_ha(historia):
    t_atual, atual = historia[-1]
    desde = t_atual
    for quando, metros in reversed(historia):
        if abs(atual - metros) > 40:
            break
        desde = quando
    return t_atual - desde


_celulas = {}


def tempo_tipico(rede, shape, tabela, minuto_brt):
    """Segundos típicos e metros cobertos acumulados nas bordas de 150 m do traçado."""
    chave = (shape, tabela, minuto_brt // 10)
    if chave not in _celulas:
        bordas, _ = rede.amostras(shape)
        x, y, d = rede.shapes[shape]
        meio = (bordas[:-1] + bordas[1:]) / 2
        lat = np.interp(meio, d, y) / KY + LAT0
        lon = np.interp(meio, d, x) / KX - 43.2
        comprimento = np.diff(bordas)
        segundos, coberto = np.zeros(len(meio)), np.zeros(len(meio))
        for i in range(len(meio)):
            v = tipico.velocidade_tipica(float(lat[i]), float(lon[i]), minuto_brt, caminho=tabela)
            if v is None:
                segundos[i] = comprimento[i] / 5.0
            else:
                segundos[i] = comprimento[i] / max(v / 3.6, 0.8)
                coberto[i] = comprimento[i]
        _celulas[chave] = (bordas, trajeto.acumulado(segundos), trajeto.acumulado(coberto))
    return _celulas[chave]


def extras(instante, veiculo, ponto, base, tabela):
    f = dict.fromkeys(EXTRAS, NAN)
    rede, T = instante.rede, instante.T
    estado = instante.veiculos.get(veiculo)
    parada = rede.stops.get(ponto)
    if estado is None or T - estado['ultimo'][0] > 900 or not parada or estado['trecho'] is None:
        return [f[n] for n in EXTRAS]
    trecho = estado['trecho']
    shape = trecho['shape']
    perfil = instante.perfil(shape)
    distancias, ids = perfil['d'], perfil['ids']
    historia = trecho['no_trajeto']
    t_atual, atual = historia[-1]

    proprias = sorted(estado['proprias'])
    pares = [(dur, instante.historico.par.get(par), par) for _, dur, par in proprias]
    com_tipico = [(d, t) for d, t, _ in pares if t]
    for n in (3, 6, 12):
        ultimos = com_tipico[-n:]
        if ultimos:
            feito, esperado = sum(d for d, _ in ultimos), sum(t for _, t in ultimos)
            f[f'atraso{n}'], f[f'razao{n}'] = feito - esperado, feito / max(esperado, 1)
    do_traçado = [(d, instante.historico.traçado[(shape, *par)][0]) for d, _, par in pares
                  if (shape, *par) in instante.historico.traçado][-6:]
    if do_traçado:
        feito, esperado = sum(d for d, _ in do_traçado), sum(t for _, t in do_traçado)
        f['atraso_linha6'], f['razao_linha6'] = feito - esperado, feito / max(esperado, 1)

    f['dist_ponto'] = float(np.min(np.abs(distancias - atual)))
    f['parado_longe'] = float(parado_ha(historia) > 180 and f['dist_ponto'] > 60)
    f['terminal'] = float(atual < distancias[0] + 200 or atual > distancias[-1] - 200)
    frente = next((v for v in instante.frota.get(shape, ()) if v[0] > atual + 20 and v[1] != veiculo), None)
    if frente:
        f['frente_dist'], f['frente_idade'] = frente[0] - atual, frente[2]
        f['frente_parado'], f['frente_v300'] = frente[3], frente[4]
    candidatos = [i for i, s in enumerate(ids) if s == ponto and distancias[i] > atual + 1]
    if not candidatos:
        return [f[n] for n in EXTRAS]
    alvo = candidatos[0]
    destino = float(distancias[alvo])
    eu = instante.numero[veiculo]
    if frente:
        f['frente_antes_destino'] = float(frente[0] < destino)

    outros = [q for v, q in instante.no_ponto.get((shape, ponto), {}).items() if v != eu]
    if outros:
        f['hw_destino'] = T - max(outros)
    if alvo:
        lista = instante.passagens.get((ids[alvo - 1], ponto))
        if lista:
            f['hw_par'] = T - lista[-1][0]

    # Ônibus da frente: quem fez, por último, o caminho do meu último ponto passado até o destino.
    minhas = instante.minhas.get((eu, shape), {})
    p = bisect.bisect_right(distancias, atual) - 1
    if 0 <= p < alvo:
        origem = ids[p]
        na_origem = instante.no_ponto.get((shape, origem), {})
        lideres = []
        for v, chegou in instante.no_ponto.get((shape, ponto), {}).items():
            saiu = na_origem.get(v)
            if v != eu and saiu is not None and chegou > saiu:
                lideres.append((chegou, chegou - saiu, saiu))
        lideres.sort(reverse=True)
        f['lider_n'] = len(lideres)
        meu = minhas.get(origem)
        if meu is not None:
            antes = [q for v, q in na_origem.items() if v != eu and q < meu]
            if antes:
                f['hw_atual'] = meu - max(antes)
        hist = float(perfil['linha'][alvo] - perfil['linha'][p])
        if lideres:
            chegou, viagem, _ = lideres[0]
            f['lider_viagem'], f['lider_idade'] = viagem, T - chegou
            f['lider_razao'] = viagem / max(hist, 1)
            resto = float(perfil['linha'][alvo] - np.interp(atual, distancias, perfil['linha']))
            f['lider_eta'] = resto * f['lider_razao'] - (T - t_atual)
        if len(lideres) > 1:
            f['lider2_razao'] = lideres[1][1] / max(hist, 1)

    minuto_brt = int((T % 86400) // 60) - 180
    bordas, seg, cob = tempo_tipico(rede, shape, tabela, minuto_brt)

    def entre(vetor, a, b):
        return float(np.interp(b, bordas, vetor) - np.interp(a, bordas, vetor))

    eta = entre(seg, atual, destino)
    f['eta_tipico'] = eta
    f['cob_tipico'] = entre(cob, atual, destino) / max(destino - atual, 1.0)
    grade_agora = float(np.interp(destino, perfil['bordas'], perfil['grade'])
                        - np.interp(atual, perfil['bordas'], perfil['grade']))
    if eta > 1:
        f['razao_agora_tipico'] = grade_agora / eta
    antigo = next(h for h in historia if h[0] >= t_atual - 600)
    if atual - antigo[1] > 200:
        esperado = entre(seg, antigo[1], atual)
        if esperado > 1:
            f['ritmo_tipico600'] = (t_atual - antigo[0]) / esperado
            f['eta_tipico_ritmo'] = eta * f['ritmo_tipico600'] - (T - t_atual)
    resto = float(perfil['linha'][alvo] - np.interp(atual, distancias, perfil['linha']))
    f['base_por_km'] = base / max((destino - atual) / 1000, 0.05)
    if resto > 1:
        f['misto_linha'] = float(perfil['misto'][alvo] - np.interp(atual, distancias, perfil['misto'])) / resto
        f['ultima_linha'] = float(perfil['ultima'][alvo] - np.interp(atual, distancias, perfil['ultima'])) / resto
        f['grade_linha'] = grade_agora / resto
    return [f[n] for n in EXTRAS]



HORAS_TREINO = range(13 * 3600 + 20 * 60, 14 * 3600 + 10 * 60 + 1, 240)
tipico._carregar_indice = functools.lru_cache(maxsize=4)(tipico._carregar_indice)


def carregar_gps(caminho, corte):
    gps = collections.defaultdict(list)
    with trajeto.abre_gps(str(caminho)) as f:
        for linha in f:
            bloco = json.loads(linha)
            recebido = trajeto.epoch(bloco['minuto_utc'])
            if recebido >= corte:
                continue
            for r in bloco['registros']:
                lat, lon = r.get('latitude'), r.get('longitude')
                if lat is None or lon is None or not r.get('datetime'):
                    continue
                t = trajeto.epoch(r['datetime'])
                if t >= corte or not recebido - 600 <= t <= recebido + 120:
                    continue
                v = r['id_veiculo']
                gps[v].append((t, lat, lon, sys.intern(r.get('shape_id') or ''),
                               float(r.get('velocidade') or 0), recebido))
    for lista in gps.values():
        lista.sort()
    return gps


def tempos_tipicos(rede, shape, distancias, minuto, tabela):
    x, y, d = rede.shapes[shape]
    n = len(distancias) - 1
    esperado, coberto = np.zeros((2, n))
    for i, (a, b) in enumerate(zip(distancias, distancias[1:])):
        bordas = np.linspace(a, b, max(1, math.ceil((b - a) / 125)) + 1)
        meios = (bordas[1:] + bordas[:-1]) / 2
        latitudes = np.interp(meios, d, y) / KY + LAT0
        longitudes = np.interp(meios, d, x) / KX - 43.2
        for metros, lat, lon in zip(np.diff(bordas), latitudes, longitudes):
            referencia = tipico.velocidade_tipica(lat, lon, minuto, caminho=tabela)
            if referencia is None:
                continue
            esperado[i] += 3.6 * metros / max(referencia, 3.0)
            coberto[i] += metros
    total = np.diff(distancias)
    return np.divide(esperado * total, coberto, out=np.full(n, np.nan),
                     where=(coberto > 0) & (coberto >= 0.5 * total))


def misturar(inst, perfil, tipico_calibrado):
    linha = np.diff(perfil['linha'])
    distancias, ids = perfil['d'], perfil['ids']
    grade = np.diff(np.interp(distancias, perfil['bordas'], perfil['grade']))
    sem_historico = np.diff(perfil['cob_hist']) < 0.5
    reserva = np.where(sem_historico & np.isfinite(tipico_calibrado), tipico_calibrado, linha)
    misto = np.maximum(0.0, reserva + 0.5 * (grade - linha))
    for i, par in enumerate(zip(ids, ids[1:])):
        passagens = [(fim, dur) for fim, dur in inst.passagens.get(par, ()) if fim >= inst.T - 1800]
        if passagens:
            pesos = [math.exp((fim - inst.T) / 1800) for fim, _ in passagens]
            total = sum(pesos)
            misto[i] = (linha[i] + sum(w * dur for w, (_, dur) in zip(pesos, passagens))) / (total + 1.0)
    return misto


def matrizes(inst, pedidos, tabela):
    # Shapes e normalização usam os pedidos disponíveis e GPS anterior ao corte.
    inst.numerar()

    def atributos(veiculo, ponto):
        linha = trajeto.atributos(inst, veiculo, ponto)
        return linha + extras(inst, veiculo, ponto, linha[BASE], tabela)

    perfis = {}
    for veiculo, _ in pedidos:
        estado = inst.veiculos.get(veiculo)
        trecho = estado and estado['trecho']
        if trecho:
            shape = trecho['shape']
            if shape not in perfis:
                perfis[shape] = inst.perfil(shape)
    X = np.asarray([atributos(v, p) for v, p in pedidos], dtype=np.float32)
    minuto = (inst.T / 60 - 180) % 1440 + 5
    dados = {s: tempos_tipicos(inst.rede, s, p['d'], minuto, tabela) for s, p in perfis.items()}
    razoes = []
    for shape, perfil in perfis.items():
        tempos = dados[shape]
        m = (np.diff(perfil['cob_hist']) > 0.5) & (tempos > 5)
        razoes.extend(np.diff(perfil['linha'])[m] / tempos[m])
    escala = float(np.median(razoes)) if razoes else 1.0
    for shape, perfil in perfis.items():
        ajustado = misturar(inst, perfil, dados[shape] * escala)
        inst._perfis[shape] = {**perfil, 'misto': trajeto.acumulado(ajustado)}
    M = np.asarray([atributos(v, p) for v, p in pedidos], dtype=np.float32)
    return X, M


def tabela_de(dias):
    if dias == ['07', '14']:
        return AQUI / 'data' / 'trafego_tipico_07_14.json'
    existente = AQUI / 'saida' / 'integracao-v3' / f'trafego-tipico-{dias[0]}.json'
    return existente if existente.is_file() else SAIDA / existente.name


def salvar(arquivo, **arrays):
    temporario = arquivo.with_suffix('.tmp.npz')
    np.savez(temporario, **arrays)
    temporario.replace(arquivo)


def preparar_dia(dia, outro):
    original = oficial.projeta
    geometrias = {}

    @functools.lru_cache(maxsize=400_000)
    def cache(x, y, geometria, anterior, janela):
        return original(x, y, geometrias[geometria], anterior, janela=janela)

    def projetar(x, y, geometria, anterior=None, janela=(-150, 2500)):
        chave = id(geometria)
        geometrias[chave] = geometria
        return cache(x, y, chave, anterior, janela)

    oficial.projeta = projetar
    try:
        gerar_treino(dia, outro)
    finally:
        oficial.projeta = original


def gerar_treino(dia, outro):
    arquivo = SAIDA / f'treino-{dia}.npz'
    if arquivo.exists():
        return
    tabela = tabela_de([outro])
    chegadas = aval.historico(dia)
    corte = trajeto.epoch(f'2026-11-{dia}T14:10:00Z')
    gps = carregar_gps(modelo.caminho_do_gps(chegadas), corte)
    if not tabela.exists():
        tipico_dia = tipico.construir_tabela([outro], trajeto.OFFICIAL)
        tabela.write_text(json.dumps(tipico_dia), encoding='utf-8')
    rede = trajeto.Rede(GTFS)
    reais = aval.carrega_chegadas(str(chegadas))
    meia_noite = int(corte) // 86400 * 86400
    X, M, y, projecoes = [], [], [], {}
    for deslocamento in HORAS_TREINO:
        T = meia_noite + deslocamento
        historico = trajeto.Historico([aval.historico(outro)], trajeto.chegadas_ate(rede, gps, T))
        inst = InstanteExtra(rede, gps, historico, T, projecoes)
        pedidos = list(modelo.pedidos_de_treino(inst))
        v3, trafego = matrizes(inst, pedidos, tabela)
        indices, reais_no_instante = [], []
        for j, chave in enumerate(pedidos):
            lista = reais.get(chave, ())
            i = bisect.bisect_right(lista, T)
            if i < len(lista) and lista[i] - T <= modelo.HORIZONTE:
                indices.append(j)
                reais_no_instante.append(lista[i] - T)
        X.append(v3[indices])
        M.append(trafego[indices])
        y.extend(reais_no_instante)
        print(f'{dia} {trajeto.iso(T)}: {len(indices)} exemplos', flush=True)
    salvar(arquivo, X=np.concatenate(X), M=np.concatenate(M), y=np.array(y))


def preparar_holdout(pedidos):
    arquivo = SAIDA / 'teste-21.npz'
    if arquivo.exists():
        return
    T = trajeto.epoch('2026-11-21T14:10:00Z')
    assert all(trajeto.epoch(p['feita_em']) == T for p in pedidos)
    gps = carregar_gps(modelo.caminho_do_gps(aval.historico('21')), T)
    rede = trajeto.Rede(GTFS)
    dias = ['07', '14']
    hist = trajeto.Historico([aval.historico(d) for d in dias], trajeto.chegadas_ate(rede, gps, T))
    inst = InstanteExtra(rede, gps, hist, T)
    X, M = matrizes(inst, [(p['id_veiculo'], p['stop_id']) for p in pedidos], tabela_de(dias))
    salvar(arquivo, X=X, M=M)


def colunas(perda):
    tirar = {'traçado', 'lat', 'lon', 'lat_ponto', 'lon_ponto', 'minuto'}
    nomes = trajeto.ATRIBUTOS + EXTRAS if perda == 'log-todos' else trajeto.ATRIBUTOS
    return [i for i, nome in enumerate(nomes) if perda == 'q45' or nome not in tirar]


def treinar(X, y, perda, salvar_modelo=None):
    cols = colunas(perda)
    log = perda != 'q45'
    alvo = np.log((y + 30) / (X[:, BASE] + 30)) if log else y - X[:, BASE]
    config = dict(objective='quantile', alpha=0.45, learning_rate=0.03, num_leaves=31,
                  min_data_in_leaf=1000, feature_fraction=0.8, bagging_fraction=0.8,
                  bagging_freq=1, lambda_l2=5.0, cat_smooth=50, verbosity=-1, seed=2026,
                  deterministic=True, force_row_wise=True, num_threads=3)
    if log:
        config.update(objective='regression_l1')
        config.pop('alpha')
    dados = lgb.Dataset(X[:, cols], alvo,
                        categorical_feature=[j for j, i in enumerate(cols) if i < len(trajeto.ATRIBUTOS) and trajeto.ATRIBUTOS[i] in trajeto.CATEGORICOS])
    modelo = lgb.train(config, dados, num_boost_round=600)
    if salvar_modelo is not None:
        modelo.save_model(str(salvar_modelo))
    return lambda entrada: modelo.predict(entrada[:, cols], num_threads=3)


def calibrar(p, y):
    faixas = []
    for lo, hi in ((0, 300), (300, 600), (600, 1e9)):
        m = (p >= lo) & (p < hi)
        melhor = (np.sum(np.abs(p[m] - y[m]) <= 120), 1.0, 0.0)
        for fator in np.arange(0.92, 1.081, 0.01):
            for soma in range(-45, 46, 5):
                n = np.sum(np.abs(p[m] * fator + soma - y[m]) <= 120)
                if n > melhor[0]:
                    melhor = (n, fator, soma)
        faixas.append((lo, hi, melhor[1], melhor[2]))
    return faixas


def residual(A, B, teste, perda, calibracao_fixa=False):
    Xa, ya = A
    Xb, yb = B
    X, y = np.concatenate([Xa, Xb]), np.concatenate([ya, yb])
    def voltar(base, res, peso):
        if perda != 'q45':
            return np.clip((base + 30) * np.exp(peso * res) - 30, 0, 3600)
        return np.clip(base + peso * res, 0, 3600)
    if calibracao_fixa:
        peso = 0.75
        cal = [(0, 300, 0.93, 35), (300, 600, 0.97, 15), (600, 1e9, 0.98, 10)]
        print(f'Calibração de referência em 07/14 sobre v2, peso {peso}: {cal}', flush=True)
    else:
        fora = np.concatenate([treinar(Xb, yb, perda)(Xa), treinar(Xa, ya, perda)(Xb)])
        peso = max((0.25, 0.5, 0.75, 1.0, 1.25),
                   key=lambda w: np.mean(np.abs(np.rint(voltar(X[:, BASE], fora, w)) - y) <= 120))
        cal = calibrar(voltar(X[:, BASE], fora, peso), y)
        print(f'Peso CV {peso}, calibração {cal}', flush=True)
    p = voltar(teste[:, BASE], treinar(X, y, perda)(teste), peso)
    q = p.copy()
    for lo, hi, fator, soma in cal:
        m = (p >= lo) & (p < hi)
        q[m] = p[m] * fator + soma
    return np.clip(q, 0, 3600), {'peso': peso, 'faixas': cal}


def medir(nome, p, pedidos):
    arquivo = SAIDA / f'previsoes-{nome}.csv'
    with arquivo.open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(['feita_em', 'id_veiculo', 'stop_id', 'chegada_prevista'])
        for pedido, s in zip(pedidos, np.clip(p, 0, 3600)):
            t = pedido['feita_em']
            w.writerow([t, pedido['id_veiculo'], pedido['stop_id'], trajeto.iso(trajeto.epoch(t) + float(s))])
    print(f'{nome}: ', end='', flush=True)
    aval.medir(arquivo, PEDIDOS, aval.historico('21'))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('variante', choices=['trafego', 'residual', 'combinada', 'todas'])
    ap.add_argument('--perda', choices=['log-todos', 'log-sem-tracado', 'q45'], default='log-todos')
    ap.add_argument('--calibracao-v2', action='store_true', help='Usa a calibração de referência de si-log+todos.')
    args = ap.parse_args()
    if args.calibracao_v2 and args.perda != 'log-todos':
        ap.error('--calibracao-v2 usa o modelo log-todos.')
    SAIDA.mkdir(parents=True, exist_ok=True)
    with PEDIDOS.open(encoding='utf-8-sig', newline='') as f:
        pedidos = list(csv.DictReader(f))
    preparar_holdout(pedidos)
    with np.load(SAIDA / 'teste-21.npz') as z:
        teste = {k: z[k] for k in ('X', 'M')}
    if args.variante in ('trafego', 'todas'):
        medir('base-controle', teste['X'][:, BASE], pedidos)
        medir('trafego', teste['M'][:, BASE], pedidos)
    if args.variante == 'trafego':
        return
    if not all((SAIDA / f'treino-{d}.npz').is_file() for d in ('07', '14')):
        with concurrent.futures.ProcessPoolExecutor(max_workers=2) as pool:
            tarefas = [pool.submit(preparar_dia, d, o) for d, o in (('07', '14'), ('14', '07'))]
            for tarefa in concurrent.futures.as_completed(tarefas):
                tarefa.result()
    for variante, coluna in (('residual', 'X'), ('combinada', 'M')):
        if args.variante not in (variante, 'todas'):
            continue
        with np.load(SAIDA / 'treino-07.npz') as a, np.load(SAIDA / 'treino-14.npz') as b:
            segundos, calibracao = residual((a[coluna], a['y']), (b[coluna], b['y']), teste[coluna], args.perda, args.calibracao_v2)
        nome = f'{variante}-{args.perda}' + ('-cal-v2' if args.calibracao_v2 else '')
        medir(nome, segundos, pedidos)
        (SAIDA / f'calibracao-{nome}.json').write_text(json.dumps(calibracao), encoding='utf-8')


if __name__ == '__main__':
    main()

