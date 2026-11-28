"""Previsão de chegada de ônibus: heurística no traçado mais um LightGBM que corrige o resíduo.

Treina nos sábados de `--historico` (cada chegadas-observadas-AAAA-MM-DD.csv.gz ao lado do
gps-AAAA-MM-DD.jsonl.xz) e preenche os `--pedidos` usando só o GPS anterior a cada `feita_em`.
Não usa rede, relógio nem dado externo.
"""
import argparse
import bisect
import collections
import concurrent.futures as futures
import csv
import hashlib
from pathlib import Path

import numpy as np

import trajeto
from trajeto import ATRIBUTOS, CATEGORICOS, OFFICIAL, Historico, Instante, Rede, carregar_gps, epoch, iso  # noqa: F401

AQUI = Path(__file__).resolve().parent
HORIZONTE = 20 * 60
# Instantes de treino, em segundos depois de 00:00 UTC: 13:30 a 14:12, de 3 em 3 minutos.
INSTANTES = range(13 * 3600 + 30 * 60, 14 * 3600 + 13 * 60, 180)
PROXIMOS = 15
BASE = ATRIBUTOS.index('base')
FALTA = ATRIBUTOS.index('falta_pontos')


def caminho_do_gps(chegadas):
    nome = chegadas.name.replace('chegadas-observadas-', 'gps-').replace('.csv.gz', '.jsonl.xz')
    return chegadas.with_name(nome)


def pedidos_de_treino(instante):
    """Próximos pontos à frente de cada veículo ativo e no trajeto, como nos pedidos oficiais."""
    for veiculo, estado in instante.veiculos.items():
        percurso = estado['trecho']
        if percurso is None or percurso['fora_seguidos'] or instante.T - estado['ultimo'][0] > 300:
            continue
        distancias, ids = instante.rede.pontos(percurso['shape'])
        inicio = bisect.bisect_right(distancias, percurso['no_trajeto'][-1][1] + 30)
        for ponto in dict.fromkeys(ids[inicio:inicio + PROXIMOS]):
            yield veiculo, ponto


def exemplos_do_dia(gtfs, chegadas, outros, transito=None):
    """Matriz de atributos e tempo real até a chegada para um sábado de treino.

    Os tempos históricos vêm dos `outros` sábados, para o alvo não entrar na própria mediana.
    """
    rede = Rede(gtfs)
    historico = Historico(outros)
    gps = carregar_gps([caminho_do_gps(chegadas)])
    reais = collections.defaultdict(list)
    for veiculo, _, _, ponto, quando in trajeto.ler_chegadas(chegadas):
        reais[(veiculo, ponto)].append(quando)
    for lista in reais.values():
        lista.sort()
    meia_noite = min(q for lista in reais.values() for q in lista) // 86400 * 86400
    X, y, projecoes = [], [], {}
    for deslocamento in INSTANTES:
        instante = Instante(rede, gps, historico, meia_noite + deslocamento, projecoes, transito)
        for veiculo, ponto in pedidos_de_treino(instante):
            lista = reais.get((veiculo, ponto))
            i = bisect.bisect_right(lista, instante.T) if lista else 0
            if not lista or i == len(lista) or lista[i] - instante.T > HORIZONTE:
                continue
            X.append(trajeto.atributos(instante, veiculo, ponto))
            y.append(lista[i] - instante.T)
    return np.array(X, np.float32), np.array(y, np.float32)


def conjunto_de_treino(gtfs, historicos, processos, transito=None):
    cache = AQUI / 'saida' / 'cache'
    cache.mkdir(parents=True, exist_ok=True)
    codigo = (AQUI / 'trajeto.py').read_bytes() + repr((list(INSTANTES), PROXIMOS, transito)).encode()
    tarefas = {}
    for dia in historicos:
        outros = [h for h in historicos if h != dia] or [dia]
        marca = hashlib.sha1(codigo + repr([h.name for h in [dia, *outros]]).encode()).hexdigest()[:12]
        tarefas[dia] = (cache / f'treino-{marca}.npz', outros)
    faltam = [d for d, (arquivo, _) in tarefas.items() if not arquivo.exists()]
    if faltam:
        with futures.ProcessPoolExecutor(max_workers=min(processos, len(faltam))) as pool:
            pendentes = {pool.submit(exemplos_do_dia, gtfs, d, tarefas[d][1], transito): d for d in faltam}
            for pronto in futures.as_completed(pendentes):
                dia = pendentes[pronto]
                X, y = pronto.result()
                np.savez(tarefas[dia][0], X=X, y=y)
                print(f'{len(y):,} exemplos de {dia.name}', flush=True)
    partes = [np.load(tarefas[d][0]) for d in historicos]
    return np.concatenate([p['X'] for p in partes]), np.concatenate([p['y'] for p in partes])


def treinar(X, y, rodadas, sementes):
    import lightgbm as lgb

    modelos = []
    for semente in range(sementes):
        parametros = {
            'objective': 'huber', 'alpha': 45.0, 'learning_rate': 0.04, 'num_leaves': 255,
            'min_data_in_leaf': 200, 'feature_fraction': 0.75, 'bagging_fraction': 0.8, 'bagging_freq': 1,
            'lambda_l2': 5.0, 'cat_smooth': 50, 'verbosity': -1, 'seed': 2026 + semente,
            'deterministic': True, 'force_row_wise': True,
        }
        dados = lgb.Dataset(X, y - X[:, BASE], feature_name=[f'a{i}' for i in range(X.shape[1])],
                            categorical_feature=[ATRIBUTOS.index(c) for c in CATEGORICOS])
        modelos.append(lgb.train(parametros, dados, rodadas))
    return modelos


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--gps', nargs='+', required=True)
    parser.add_argument('--gtfs', required=True)
    parser.add_argument('--pedidos', required=True)
    parser.add_argument('--historico', nargs='+', required=True, type=Path)
    parser.add_argument('--saida', required=True)
    parser.add_argument('--rodadas', type=int, default=2500)
    parser.add_argument('--sementes', type=int, default=3)
    parser.add_argument('--processos', type=int, default=2, help='Sábados de treino preparados em paralelo.')
    parser.add_argument('--sem-gbm', action='store_true', help='Só a heurística no traçado.')
    parser.add_argument('--sem-transito', action='store_true', help='Desliga o trânsito recente da frota (ablação).')
    parser.add_argument('--janela-transito', type=int, help='Segundos de passagens recentes no mesmo par.')
    parser.add_argument('--peso-k', type=float, help='Peso do recente é n/(n+k).')
    parser.add_argument('--corredor', type=float, help='Peso da velocidade da frota na quadrícula sem passagem no par.')
    parser.add_argument('--peso-do-dia', type=int,
                        help='Soma às medianas as chegadas do próprio dia anteriores a feita_em, contadas N vezes. '
                             'Padrão: 1 com --sem-gbm; 0 com o LightGBM, que treina sem elas.')
    args = parser.parse_args()
    opcoes = {'usar': False if args.sem_transito else None, 'janela': args.janela_transito,
              'k': args.peso_k, 'corredor': args.corredor}
    transito = {nome: valor for nome, valor in opcoes.items() if valor is not None}
    if args.peso_do_dia is None:
        args.peso_do_dia = int(args.sem_gbm and not args.sem_transito)
    with open(args.pedidos, encoding='utf-8-sig', newline='') as f:
        pedidos = list(csv.DictReader(f))

    modelos = []
    if not args.sem_gbm:
        X, y = conjunto_de_treino(args.gtfs, args.historico, args.processos, transito or None)
        print(f'Treinando em {len(y):,} exemplos de {len(args.historico)} sábados.', flush=True)
        modelos = treinar(X, y, args.rodadas, args.sementes)

    rede = Rede(args.gtfs)
    historico = Historico(args.historico)
    gps = carregar_gps(args.gps)
    linhas = np.empty((len(pedidos), len(ATRIBUTOS)), np.float32)
    instantes = {}
    for i, pedido in enumerate(pedidos):
        quando = epoch(pedido['feita_em'])
        if quando not in instantes:
            com_o_dia = historico
            if args.peso_do_dia:
                com_o_dia = Historico(args.historico, trajeto.chegadas_ate(rede, gps, quando), args.peso_do_dia)
            instantes[quando] = Instante(rede, gps, com_o_dia, quando, transito=transito)
        linhas[i] = trajeto.atributos(instantes[quando], pedido['id_veiculo'], pedido['stop_id'])
    segundos = linhas[:, BASE].astype(float)
    if modelos:
        segundos = segundos + np.mean([m.predict(linhas) for m in modelos], axis=0)
    segundos = np.clip(segundos, 0, 3600)

    with open(args.saida, 'w', encoding='utf-8', newline='') as f:
        escritor = csv.writer(f)
        escritor.writerow(['feita_em', 'id_veiculo', 'stop_id', 'chegada_prevista'])
        for pedido, s in zip(pedidos, segundos):
            escritor.writerow([pedido['feita_em'], pedido['id_veiculo'], pedido['stop_id'],
                               iso(epoch(pedido['feita_em']) + float(s))])
    print(f'{len(pedidos)} previsões gravadas em {args.saida}.')


if __name__ == '__main__':
    main()
