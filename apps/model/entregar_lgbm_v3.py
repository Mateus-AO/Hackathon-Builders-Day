"""Retreina em 07/14/21 e gera a entrega offline a partir da heurística v3."""
import argparse
import bisect
import collections
import concurrent.futures
from contextlib import contextmanager
import csv
import functools
import json
from pathlib import Path
import shutil

import integrar_v3_reserva as core
import numpy as np

AQUI = Path(__file__).resolve().parent
DADOS = core.aval.D
DESTINO = AQUI / 'saida' / 'entrega-lgbm'
CACHE = AQUI / 'saida' / 'cache-entrega-lgbm'
PERDA = 'log-todos'
CASOS = {
    'principal': ('gps-sabado-a.jsonl.xz', 'gps-sabado-b.jsonl.xz'),
    'adicional': ('gps.jsonl.gz',),
}


@contextmanager
def cache_projecoes():
    original = core.oficial.projeta
    geometrias = {}

    @functools.lru_cache(maxsize=400_000)
    def cache(x, y, chave, prev, janela):
        return original(x, y, geometrias[chave], prev, janela=janela)

    def projetar(x, y, shp, prev=None, janela=(-150, 2500)):
        chave = id(shp)
        geometrias[chave] = shp
        return cache(x, y, chave, prev, janela)

    core.oficial.projeta = projetar
    try:
        yield
    finally:
        core.oficial.projeta = original


def matriz(rede, gps, T, historicos, pedidos, tabela, projecoes):
    hist = core.trajeto.Historico(historicos, core.trajeto.chegadas_ate(rede, gps, T))
    inst = core.InstanteExtra(rede, gps, hist, T, projecoes)
    inst.numerar()
    return matriz_do_instante(inst, pedidos, tabela)


def matriz_do_instante(inst, pedidos, tabela):
    linhas = []
    for veiculo, ponto in pedidos:
        x = core.trajeto.atributos(inst, veiculo, ponto)
        linhas.append(x + core.extras(inst, veiculo, ponto, x[core.BASE], tabela))
    return np.asarray(linhas, dtype=np.float32)


def preparar_21():
    arquivo = CACHE / 'treino-21.npz'
    if arquivo.is_file():
        return arquivo
    gtfs = core.trajeto.Rede(core.GTFS)
    corte = int(core.trajeto.epoch('2026-11-21T14:10:00Z'))
    meia_noite = corte // 86400 * 86400
    chegadas = core.aval.historico('21')
    gps = core.carregar_gps(core.modelo.caminho_do_gps(chegadas), corte)
    reais = core.aval.carrega_chegadas(str(chegadas))
    historicos = [core.aval.historico(d) for d in ('07', '14')]
    tabela = core.tabela_de(['07', '14'])
    X, y, projecoes = [], [], {}
    with cache_projecoes():
        for deslocamento in core.HORAS_TREINO:
            T = meia_noite + deslocamento
            hist = core.trajeto.Historico(historicos, core.trajeto.chegadas_ate(gtfs, gps, T))
            inst = core.InstanteExtra(gtfs, gps, hist, T, projecoes)
            inst.numerar()
            pedidos = []
            for chave in core.modelo.pedidos_de_treino(inst):
                lista = reais.get(chave, ())
                i = bisect.bisect_right(lista, T)
                if i < len(lista) and lista[i] - T <= core.modelo.HORIZONTE:
                    pedidos.append(chave)
                    y.append(lista[i] - T)
            X.append(matriz_do_instante(inst, pedidos, tabela))
            print(f'Retreino 21 | {len(X)}/{len(core.HORAS_TREINO)} lotes', flush=True)
    core.salvar(arquivo, X=np.concatenate(X), y=np.asarray(y))
    return arquivo


def preparar_21_um_instante():
    arquivo = CACHE / 'treino-21-1410.npz'
    if arquivo.is_file():
        return arquivo
    with core.PEDIDOS.open(encoding='utf-8-sig', newline='') as f:
        pedidos = list(csv.DictReader(f))
    chegadas = core.aval.carrega_chegadas(str(core.aval.historico('21')))
    indices, y = [], []
    for j, pedido in enumerate(pedidos):
        T = core.trajeto.epoch(pedido['feita_em'])
        lista = chegadas.get((pedido['id_veiculo'], pedido['stop_id']), ())
        i = bisect.bisect_right(lista, T)
        if i < len(lista) and lista[i] - T <= core.modelo.HORIZONTE:
            indices.append(j)
            y.append(lista[i] - T)
    with np.load(core.SAIDA / 'teste-21.npz') as dados:
        X = dados['X'][indices]
    core.salvar(arquivo, X=X, y=np.asarray(y))
    print(f'Retreino final: 21/11 às 14h10, {len(y)} exemplos', flush=True)
    return arquivo


def pedidos_do_caso(caso):
    with (DADOS / f'caso-{caso}' / 'pedidos-de-previsao.csv').open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def preparar_caso(caso):
    arquivo = CACHE / f'caso-{caso}.npz'
    if arquivo.is_file():
        return arquivo
    pasta = DADOS / f'caso-{caso}'
    pedidos = pedidos_do_caso(caso)
    grupos = collections.defaultdict(list)
    for i, pedido in enumerate(pedidos):
        grupos[core.trajeto.epoch(pedido['feita_em'])].append(i)
    corte = max(grupos)
    gps = collections.defaultdict(list)
    for nome in CASOS[caso]:
        for vid, registros in core.carregar_gps(pasta / nome, corte).items():
            gps[vid].extend(registros)
    for registros in gps.values():
        registros.sort()
    rede = core.trajeto.Rede(core.GTFS)
    hist = [core.aval.historico(d) for d in ('07', '14', '21')]
    tabela = AQUI / 'data' / 'trafego_tipico.json'
    X = np.empty((len(pedidos), len(core.trajeto.ATRIBUTOS) + len(core.EXTRAS)), dtype=np.float32)
    with cache_projecoes():
        anterior = None
        for n, (T, indices) in enumerate(sorted(grupos.items()), 1):
            dia = int(T) // 86400
            if dia != anterior:
                projecoes = {}
            anterior = dia
            consultas = [(pedidos[i]['id_veiculo'], pedidos[i]['stop_id']) for i in indices]
            X[indices] = matriz(rede, gps, T, hist, consultas, tabela, projecoes)
            print(f'Caso {caso} | {n}/{len(grupos)} lotes', flush=True)
    core.salvar(arquivo, X=X)
    return arquivo


def escrever(caso, prever, calibracao, fonte):
    with np.load(fonte) as dados:
        X = dados['X']
    peso = calibracao['peso']
    p = np.clip((X[:, core.BASE] + 30) * np.exp(peso * prever(X)) - 30, 0, 3600)
    q = p.copy()
    for lo, hi, fator, soma in calibracao['faixas']:
        grupo = (p >= lo) & (p < hi)
        q[grupo] = p[grupo] * fator + soma
    pedidos = pedidos_do_caso(caso)
    assert len(pedidos) == len(q) and np.isfinite(q).all()
    saida = DESTINO / f'previsoes-caso-{caso}.csv'
    temporario = saida.with_suffix('.tmp.csv')
    with temporario.open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f)
        w.writerow(('feita_em', 'id_veiculo', 'stop_id', 'chegada_prevista'))
        for pedido, segundos in zip(pedidos, np.clip(q, 0, 3600)):
            t = pedido['feita_em']
            chegada = core.trajeto.iso(core.trajeto.epoch(t) + float(segundos))
            w.writerow((t, pedido['id_veiculo'], pedido['stop_id'], chegada))
    temporario.replace(saida)
    print(f'{saida.name}: {len(pedidos)} previsões', flush=True)


def treino_final(caminhos, destino=None):
    dados = []
    for caminho in caminhos:
        with np.load(caminho) as f:
            dados.append((f['X'], f['y']))
    X, y = map(np.concatenate, zip(*dados))
    print(f'Retreino final em 07+14+21 | {len(y)} exemplos', flush=True)
    return core.treinar(X, y, PERDA, salvar_modelo=destino)


def copiar_eventos():
    for nome in ('eventos.csv', 'decisoes.csv'):
        shutil.copyfile(AQUI / nome, DESTINO / nome)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--preparar', choices=['21', 'principal', 'adicional', 'casos'])
    parser.add_argument('--um-instante-21', action='store_true')
    parser.add_argument('--calibracao-v2', action='store_true')
    parser.add_argument('--ajustar', action='store_true')
    parser.add_argument('--finalizar', action='store_true')
    args = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    DESTINO.mkdir(parents=True, exist_ok=True)
    preparar_treino = preparar_21_um_instante if args.um_instante_21 else preparar_21
    if args.preparar == '21':
        preparar_treino()
        return
    if args.preparar:
        for caso in CASOS if args.preparar == 'casos' else (args.preparar,):
            preparar_caso(caso)
        return
    caminhos = [core.SAIDA / f'treino-{d}.npz' for d in ('07', '14')]
    modelo = CACHE / 'modelo-entrega.txt'
    if args.ajustar:
        caminhos.append(preparar_treino())
        treino_final(caminhos, modelo)
        return
    sufixo = '-cal-v2' if args.calibracao_v2 else ''
    arq = core.SAIDA / f'calibracao-residual-{PERDA}{sufixo}.json'
    calibracao = json.loads(arq.read_text(encoding='utf-8'))
    if args.finalizar:
        booster = core.lgb.Booster(model_file=str(modelo))
        cols = core.colunas(PERDA)
        def prever(entrada):
            return booster.predict(entrada[:, cols], num_threads=3)
        for caso in CASOS:
            escrever(caso, prever, calibracao, CACHE / f'caso-{caso}.npz')
        copiar_eventos()
        return
    with concurrent.futures.ProcessPoolExecutor(max_workers=2) as pool:
        treino_21 = pool.submit(preparar_treino)
        casos = {caso: pool.submit(preparar_caso, caso) for caso in CASOS}
        caminhos.append(treino_21.result())
        prever = treino_final(caminhos)
        for caso, futuro in casos.items():
            escrever(caso, prever, calibracao, futuro.result())
    copiar_eventos()


if __name__ == '__main__':
    main()

