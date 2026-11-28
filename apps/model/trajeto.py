"""Posição no traçado, tempos históricos e trânsito recente da frota.

Tudo o que um `Instante` conhece vem de registros com `datetime` e `minuto_utc`
anteriores a ele. A projeção no traçado é a mesma do gabarito oficial
(`chegadas_observadas.py`, do repositório do evento).
"""
import bisect
import collections
import csv
import gzip
import json
import math
import os
import statistics
import sys
from pathlib import Path

import numpy as np

# Pasta `mobilidade/` do repositório oficial do evento (ver README).
OFFICIAL = Path(os.environ.get('MOBILIDADE_DIR') or Path(__file__).resolve().parent / 'dados' / 'mobilidade')
sys.path.insert(0, str(OFFICIAL / 'scripts'))
from baseline_previsao import abre_gps, dist_m, epoch, iso  # noqa: E402
from chegadas_observadas import carrega_gtfs, chegadas, pontos_no_shape, projeta, xy  # noqa: E402

NAN = float('nan')
JANELA = 1800          # segundos de GPS que um instante enxerga
MESMO_DIA = 6 * 3600   # alcance das chegadas do próprio dia; nunca atravessa para outro sábado
JANELA_TRANSITO = 1800  # passagens recentes entre dois pontos
JANELA_GRADE = 600      # velocidade da frota por quadrícula
FORA_DO_TRAJETO = 60    # metros
RITMO_PADRAO = 5.0      # m/s, quando não há histórico
LADO = 300              # metros da quadrícula
PASSO = 150             # metros da amostragem do traçado na quadrícula
# Trânsito recente da frota. `ultimas` passagens do mesmo par na `janela` entram com peso
# n/(n+k); sem passagem, `corredor` é o peso da velocidade da frota (qualquer linha) na quadrícula.
TRANSITO = {'usar': True, 'janela': JANELA_TRANSITO, 'ultimas': 5, 'k': 2.0, 'corredor': 0.75}


class Rede:
    def __init__(self, gtfs):
        self.stops, self.seq, self.shapes, self.info = carrega_gtfs(str(gtfs))
        self.indice = {s: i for i, s in enumerate(sorted(self.shapes))}
        self._pontos = {}
        self._amostras = {}

    def pontos(self, shape):
        """(distâncias no traçado, ids dos pontos) em ordem; vazio se o traçado não serve."""
        if shape not in self._pontos:
            pts = pontos_no_shape(self.seq[shape], self.stops, self.shapes[shape]) if shape in self.seq and shape in self.shapes else []
            self._pontos[shape] = (np.array([p[3] for p in pts], float), [p[1] for p in pts]) if len(pts) >= 2 else None
        return self._pontos[shape]

    def amostras(self, shape):
        """Bordas, quadrícula e rumo de cada pedaço de PASSO metros do traçado."""
        if shape not in self._amostras:
            x, y, d = self.shapes[shape]
            bordas = np.append(np.arange(0, d[-1], PASSO), d[-1])
            bx, by = np.interp(bordas, d, x), np.interp(bordas, d, y)
            mx, my = (bx[:-1] + bx[1:]) / 2, (by[:-1] + by[1:]) / 2
            chaves = [(int(a // LADO), int(b // LADO), rumo(dx, dy))
                      for a, b, dx, dy in zip(mx, my, np.diff(bx), np.diff(by))]
            self._amostras[shape] = (bordas, chaves)
        return self._amostras[shape]


def rumo(dx, dy):
    return int((math.atan2(dy, dx) + math.pi) / (math.pi / 2) + 0.5) % 4


def carregar_gps(caminhos):
    gps = collections.defaultdict(list)
    for caminho in caminhos:
        with abre_gps(str(caminho)) as f:
            for linha in f:
                minuto = json.loads(linha)
                recebido = epoch(minuto['minuto_utc'])
                for r in minuto['registros']:
                    if r.get('latitude') is None or r.get('longitude') is None or not r.get('datetime'):
                        continue
                    observado = epoch(r['datetime'])
                    if not recebido - 600 <= observado <= recebido + 120:
                        continue
                    gps[r['id_veiculo']].append((observado, r['latitude'], r['longitude'], sys.intern(r.get('shape_id') or ''),
                                                 float(r.get('velocidade') or 0), recebido))
    for registros in gps.values():
        registros.sort()
    return gps


def ler_chegadas(caminho):
    """Gera (veículo, traçado, sequência, ponto, instante) das chegadas observadas."""
    with gzip.open(caminho, 'rt', encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            try:
                yield r['id_veiculo'], r['shape_id'], int(r['stop_sequence']), r['stop_id'], epoch(r['chegada_observada'])
            except (ValueError, KeyError):
                continue


def chegadas_ate(rede, gps, instante):
    """Chegadas do próprio dia, pelo algoritmo oficial, só com o GPS disponível no instante."""
    vistos = {}
    for veiculo, registros in gps.items():
        fim = bisect.bisect_left(registros, (instante,))
        inicio = bisect.bisect_left(registros, (instante - MESMO_DIA,))
        disponiveis = [r for r in registros[inicio:fim] if r[5] < instante]
        if disponiveis:
            vistos[veiculo] = disponiveis
    linhas, _ = chegadas(vistos, rede.stops, rede.seq, rede.shapes, rede.info)
    return [(c[0], c[3], c[6], c[7], c[9]) for c in linhas]


class Historico:
    """Mediana do tempo entre pontos consecutivos, por traçado e juntando todos os traçados."""

    def __init__(self, caminhos, do_dia=(), peso_do_dia=1):
        """`do_dia` são chegadas do próprio dia (ver `chegadas_ate`), contadas `peso_do_dia` vezes."""
        por_traçado = collections.defaultdict(list)
        por_par = collections.defaultdict(list)
        fontes = [(ler_chegadas(caminho), 1) for caminho in caminhos]
        if do_dia:
            fontes.append((do_dia, peso_do_dia))
        for fonte, peso in fontes:
            grupos = collections.defaultdict(list)
            for veiculo, shape, seq, ponto, quando in fonte:
                grupos[(veiculo, shape)].append((quando, seq, ponto))
            for (_, shape), chegadas in grupos.items():
                chegadas.sort()
                for a, b in zip(chegadas, chegadas[1:]):
                    decorrido = b[0] - a[0]
                    if b[1] == a[1] + 1 and 0 < decorrido <= 600:
                        por_traçado[(shape, a[2], b[2])] += [decorrido] * peso
                        por_par[(a[2], b[2])] += [decorrido] * peso
        self.traçado = {k: (statistics.median(v), len(v)) for k, v in por_traçado.items()}
        self.par = {k: statistics.median(v) for k, v in por_par.items()}


def acumulado(valores):
    return np.concatenate([[0.0], np.cumsum(valores)])


class Instante:
    """Estado da rede visto no instante T."""

    def __init__(self, rede, gps, historico, instante, projecoes=None, transito=None):
        """`projecoes` reaproveita projeções entre instantes do mesmo dia (mesma entrada, mesma saída)."""
        self.rede, self.historico, self.T = rede, historico, instante
        self._projecoes = projecoes
        self.transito = {**TRANSITO, **(transito or {})}
        self.veiculos = {}
        self.passagens = collections.defaultdict(list)  # (a, b) -> [(fim, duração)]
        self.grade = collections.defaultdict(lambda: [0.0, 0.0])  # quadrícula -> [metros, segundos]
        self._perfis = {}
        for veiculo, registros in gps.items():
            inicio = bisect.bisect_left(registros, (instante - JANELA,))
            fim = bisect.bisect_left(registros, (instante,))
            vistos = [r for r in registros[inicio:fim] if r[5] < instante]
            if vistos:
                self.veiculos[veiculo] = self._percorrer(vistos)
        for lista in self.passagens.values():
            lista.sort()

    def _percorrer(self, registros):
        x, y = xy([r[1] for r in registros], [r[2] for r in registros])
        if self.transito['usar']:
            self._alimentar_grade(registros, x, y)
        i, trecho, proprias = 0, None, []
        while i < len(registros):
            j, shape = i, registros[i][3]
            while j < len(registros) and registros[j][3] == shape:
                j += 1
            trecho = self._percorrer_traçado(shape, registros[i:j], x[i:j], y[i:j], proprias)
            i = j
        return {'ultimo': registros[-1], 'registros': registros, 'trecho': trecho, 'proprias': proprias}

    def _alimentar_grade(self, registros, x, y):
        ultimo_rumo = None
        for k in range(1, len(registros)):
            if registros[k][0] < self.T - JANELA_GRADE:
                continue
            dt = registros[k][0] - registros[k - 1][0]
            if not 0 < dt <= 90:
                ultimo_rumo = None
                continue
            dx, dy = float(x[k] - x[k - 1]), float(y[k] - y[k - 1])
            metros = math.hypot(dx, dy)
            if metros > 1500:
                continue
            if metros >= 15:
                ultimo_rumo = rumo(dx, dy)
            if ultimo_rumo is None:
                continue
            celula = self.grade[(int((x[k] + x[k - 1]) / 2 // LADO), int((y[k] + y[k - 1]) / 2 // LADO), ultimo_rumo)]
            celula[0] += metros
            celula[1] += dt

    def _percorrer_traçado(self, shape, registros, x, y, proprias):
        pontos = self.rede.pontos(shape) if shape else None
        if pontos is None:
            return None
        distancias, ids = pontos
        geometria = self.rede.shapes[shape]
        anterior = tempo = distancia = None
        no_trajeto = []          # (t, metros no traçado)
        passou = {}              # índice do ponto -> instante da passagem
        fora_seguidos, afastamento = 0, 0.0
        for k, r in enumerate(registros):
            ao_longo, afastamento = self._projetar(shape, geometria, float(x[k]), float(y[k]), anterior)
            if afastamento > FORA_DO_TRAJETO:
                fora_seguidos += 1
                tempo = None
                continue
            fora_seguidos = 0
            if anterior is not None and ao_longo < anterior - 400:  # nova volta
                passou, tempo, no_trajeto = {}, None, []
            if tempo is not None and 0 < r[0] - tempo <= 90 and 0 < ao_longo - distancia <= 1500:
                for q in range(bisect.bisect_right(distancias, distancia), bisect.bisect_right(distancias, ao_longo)):
                    if q in passou:
                        continue
                    passou[q] = tempo + (distancias[q] - distancia) / (ao_longo - distancia) * (r[0] - tempo)
                    if q - 1 in passou:
                        duracao = passou[q] - passou[q - 1]
                        if 0 < duracao <= 600:
                            par = (ids[q - 1], ids[q])
                            self.passagens[par].append((passou[q], duracao))
                            proprias.append((passou[q], duracao, par))
            anterior = ao_longo
            tempo, distancia = r[0], ao_longo
            no_trajeto.append((r[0], ao_longo))
        if not no_trajeto:
            return None
        return {'shape': shape, 'no_trajeto': no_trajeto, 'fora_seguidos': fora_seguidos, 'afastamento': afastamento}

    def _projetar(self, shape, geometria, x, y, anterior):
        if self._projecoes is None:
            ao_longo, afastamento = projeta(x, y, geometria, anterior)
            return float(ao_longo), float(afastamento)
        chave = (shape, x, y, anterior)
        feito = self._projecoes.get(chave)
        if feito is None:
            ao_longo, afastamento = projeta(x, y, geometria, anterior)
            feito = self._projecoes[chave] = (float(ao_longo), float(afastamento))
        return feito

    def perfil(self, shape):
        """Tempos acumulados ao longo dos pontos do traçado neste instante."""
        if shape in self._perfis:
            return self._perfis[shape]
        distancias, ids = self.rede.pontos(shape)
        n = len(ids) - 1
        hist, linha, misto, cob_hist, cob, recente, historico_coberto = (np.zeros(n) for _ in range(7))
        ultima, cob10 = np.zeros(n), np.zeros(n)
        for i in range(n):
            a, b = ids[i], ids[i + 1]
            do_traçado = self.historico.traçado.get((shape, a, b))
            do_par = self.historico.par.get((a, b))
            base = do_par if do_par is not None else float(distancias[i + 1] - distancias[i]) / RITMO_PADRAO
            cob_hist[i] = do_par is not None
            hist[i] = base
            if do_traçado:
                peso = do_traçado[1] / (do_traçado[1] + 3)
                linha[i] = peso * do_traçado[0] + (1 - peso) * base
            else:
                linha[i] = base
            lista = self.passagens.get((a, b)) if self.transito['usar'] else None
            valores = ([d for fim, d in lista if fim >= self.T - self.transito['janela']][-self.transito['ultimas']:]
                       if lista else [])
            if valores:
                agora = statistics.median(valores)
                peso = len(valores) / (len(valores) + self.transito['k'])
                misto[i] = peso * agora + (1 - peso) * linha[i]
                cob[i], recente[i], historico_coberto[i] = 1, agora, linha[i]
                ultima[i] = valores[-1]
                cob10[i] = lista[-1][0] >= self.T - 600
            else:
                misto[i] = ultima[i] = linha[i]
        bordas, chaves = self.rede.amostras(shape)
        comprimento = np.diff(bordas)
        tempo_hist = np.interp(bordas, distancias, acumulado(linha))
        grade, cob_grade = np.zeros(len(chaves)), np.zeros(len(chaves))
        for i, chave in enumerate(chaves):
            celula = self.grade.get(chave)
            if celula and celula[1] >= 60:
                grade[i] = comprimento[i] / max(celula[0] / celula[1], 0.8)
                cob_grade[i] = comprimento[i]
            else:
                historico_pedaço = tempo_hist[i + 1] - tempo_hist[i]
                grade[i] = historico_pedaço if historico_pedaço > 0 else comprimento[i] / RITMO_PADRAO
        if self.transito['usar'] and self.transito['corredor']:
            no_ponto = np.interp(distancias, bordas, acumulado(grade))
            sem_passagem = cob == 0
            misto[sem_passagem] = (linha + self.transito['corredor'] * (np.diff(no_ponto) - linha))[sem_passagem]
        perfil = {
            'd': distancias, 'ids': ids,
            'hist': acumulado(hist), 'linha': acumulado(linha), 'misto': acumulado(misto),
            'ultima': acumulado(ultima), 'cob_hist': acumulado(cob_hist), 'cob': acumulado(cob),
            'cob10': acumulado(cob10), 'recente': acumulado(recente), 'hist_cob': acumulado(historico_coberto),
            'bordas': bordas, 'grade': acumulado(grade), 'cob_grade': acumulado(cob_grade),
        }
        self._perfis[shape] = perfil
        return perfil


ATRIBUTOS = [
    'idade', 'reta', 'vel_inst', 'vel_media_180', 'lat', 'lon', 'lat_ponto', 'lon_ponto', 'minuto',
    'traçado', 'atual', 'fração', 'falta_m', 'falta_pontos', 'destino_m', 'afastamento', 'fora_seguidos',
    'desde_no_trajeto', 'parado', 'v60', 'v180', 'v300', 'v600', 'ritmo_proprio', 'n_proprias',
    'eta_hist', 'eta_linha', 'eta_misto', 'eta_ultima', 'eta_grade', 'cob_hist', 'cob_recente',
    'cob_recente_10', 'razao_recente', 'cob_grade', 'seg_destino', 'passou_destino', 'base',
]
CATEGORICOS = ['traçado']


def atributos(instante, veiculo, ponto):
    """Vetor de atributos de um pedido. `base` é a previsão heurística em segundos a partir de T."""
    rede, T = instante.rede, instante.T
    f = dict.fromkeys(ATRIBUTOS, NAN)
    f['minuto'] = (T % 86400) / 60
    estado = instante.veiculos.get(veiculo)
    parada = rede.stops.get(ponto)
    if parada:
        f['lat_ponto'], f['lon_ponto'] = parada[1], parada[2]
    if estado is None or T - estado['ultimo'][0] > 900 or not parada:
        f['base'] = 600.0
        return [f[nome] for nome in ATRIBUTOS]
    t, lat, lon, _, velocidade, _ = estado['ultimo']
    registros = estado['registros']
    recentes = [r[4] for r in registros[-12:] if r[0] >= t - 180]
    reta = dist_m(lat, lon, parada[1], parada[2])
    f.update(idade=T - t, reta=reta, vel_inst=velocidade, vel_media_180=sum(recentes) / len(recentes), lat=lat, lon=lon)

    # Reserva sem traçado: distância em linha reta e velocidade recente.
    primeiro = next(r for r in registros if r[0] >= t - 300)
    v = dist_m(primeiro[1], primeiro[2], lat, lon) / (t - primeiro[0]) if t > primeiro[0] else 0
    reserva = 1.3 * reta / min(max(v, 8 / 3.6), 40 / 3.6)
    f['base'] = max(0.0, reserva - (T - t))

    trecho = estado['trecho']
    if trecho is None:
        return [f[nome] for nome in ATRIBUTOS]
    perfil = instante.perfil(trecho['shape'])
    distancias = perfil['d']
    historia = trecho['no_trajeto']
    t_atual, atual = historia[-1]
    f.update(traçado=rede.indice[trecho['shape']], atual=atual,
             fração=atual / float(rede.shapes[trecho['shape']][2][-1] or 1),
             afastamento=trecho['afastamento'], fora_seguidos=trecho['fora_seguidos'],
             desde_no_trajeto=T - t_atual)
    parado_desde = t_atual
    for quando, metros in reversed(historia):
        if abs(atual - metros) > 40:
            break
        parado_desde = quando
    f['parado'] = t_atual - parado_desde
    for janela in (60, 180, 300, 600):
        antigo = next(h for h in historia if h[0] >= t_atual - janela)
        if t_atual > antigo[0]:
            f[f'v{janela}'] = (atual - antigo[1]) / (t_atual - antigo[0])
    feito = esperado = n = 0
    for fim, duracao, par in estado['proprias']:
        tipico = instante.historico.par.get(par)
        if tipico and fim >= T - 900:
            feito, esperado, n = feito + duracao, esperado + tipico, n + 1
    f['n_proprias'] = n
    if esperado:
        f['ritmo_proprio'] = feito / esperado

    candidatos = [i for i, s in enumerate(perfil['ids']) if s == ponto]
    adiante = [i for i in candidatos if distancias[i] > atual + 1]
    if not adiante:
        if candidatos:
            f['passou_destino'] = atual - float(distancias[candidatos[-1]])
        return [f[nome] for nome in ATRIBUTOS]
    alvo = adiante[0]
    destino = float(distancias[alvo])
    antes_do_primeiro = max(0.0, float(distancias[0]) - atual) / RITMO_PADRAO

    def entre(chave, eixo='d'):
        return float(perfil[chave][alvo] - np.interp(atual, perfil[eixo], perfil[chave]))

    pontos_restantes = alvo - float(np.interp(atual, distancias, np.arange(len(distancias))))
    f.update(falta_m=destino - atual, destino_m=destino, falta_pontos=pontos_restantes,
             eta_hist=entre('hist') + antes_do_primeiro, eta_linha=entre('linha') + antes_do_primeiro,
             eta_misto=entre('misto') + antes_do_primeiro, eta_ultima=entre('ultima') + antes_do_primeiro,
             seg_destino=float(perfil['linha'][alvo] - perfil['linha'][alvo - 1]) if alvo else NAN)
    pedaços = max(pontos_restantes, 1e-6)
    f.update(cob_hist=entre('cob_hist') / pedaços, cob_recente=entre('cob') / pedaços,
             cob_recente_10=entre('cob10') / pedaços)
    coberto = entre('hist_cob')
    if coberto > 1:
        f['razao_recente'] = entre('recente') / coberto
    grade_destino = float(np.interp(destino, perfil['bordas'], perfil['grade']))
    f['eta_grade'] = grade_destino - float(np.interp(atual, perfil['bordas'], perfil['grade']))
    coberto_m = (float(np.interp(destino, perfil['bordas'], perfil['cob_grade']))
                 - float(np.interp(atual, perfil['bordas'], perfil['cob_grade'])))
    f['cob_grade'] = coberto_m / max(destino - atual, 1.0)
    # Com o veículo fora do trajeto há mais de um registro, a posição projetada envelheceu:
    # a heurística volta para a reserva.
    if trecho['fora_seguidos'] < 2:
        f['base'] = max(0.0, f['eta_misto'] - (T - t_atual))
    return [f[nome] for nome in ATRIBUTOS]
