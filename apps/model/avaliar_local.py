"""Mede o modelo na rede inteira num sábado separado e exporta as estatísticas de trecho.

Holdout padrão: pedidos de 21/11 às 14:10 UTC, com histórico apenas de 07 e 14/11.
A conta usa o `avaliar_previsao.py` oficial.

    python avaliar_local.py --sem-gbm            # mede a heurística no traçado
    python avaliar_local.py                      # treina o LightGBM e mede
    python avaliar_local.py --estatisticas data/segment_stats.json
"""
import argparse
import collections
import csv
import datetime as dt
import gzip
import json
import statistics
import subprocess
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import modelo_eta  # noqa: E402  (define MOBILIDADE_DIR e o caminho dos scripts oficiais)
from avaliar_previsao import avalia, carrega_chegadas, resumo  # noqa: E402

D = modelo_eta.OFFICIAL
DIAS = ('07', '14', '21')


def historico(dia):
    return D / 'historico' / f'chegadas-observadas-2026-11-{dia}.csv.gz'


def pedidos_do_holdout(dia, instante, pasta):
    saida = pasta / f'pedidos-rede-{dia}-{instante.replace(":", "")}.csv'
    if not saida.exists():
        subprocess.run(
            [sys.executable, str(AQUI / 'preparar_validacao.py'),
             '--gps', str(D / 'historico' / f'gps-2026-11-{dia}.jsonl.xz'),
             '--gtfs', str(D / 'referencias' / 'gtfs_schedule.zip'),
             '--saida', str(saida), '--instante', f'2026-11-{dia}T{instante}:00Z'],
            check=True,
        )
    return saida


def medir(previsoes, pedidos, chegadas):
    resultados, _, _ = avalia(str(previsoes), carrega_chegadas(str(chegadas)), str(pedidos))
    geral = resumo(resultados)
    faixas = {}
    for nome, lo, hi in (('0-5', 0, 5), ('5-10', 5, 10), ('10-20', 10, 1e9)):
        faixa = [r for r in resultados if lo < r[0] <= hi]
        faixas[nome] = resumo(faixa)['nota'] if faixa else 0.0
    print(f"{geral['nota']:.2f}% em até 2 min ({geral['acertos']} de {geral['n']}) | "
          f"mediana {geral['mediana']:.2f} min | p90 {geral['p90']:.2f} min | "
          + ' | '.join(f'{k} min: {v:.1f}%' for k, v in faixas.items()))
    return geral['nota']


def estatisticas_de_trechos(caminhos):
    """Tempo entre pontos consecutivos, juntando todos os traçados que passam pelo par."""
    tempos = collections.defaultdict(list)
    for caminho in caminhos:
        with gzip.open(caminho, 'rt', encoding='utf-8-sig', newline='') as f:
            grupos = collections.defaultdict(list)
            for r in csv.DictReader(f):
                grupos[(r['id_veiculo'], r['shape_id'])].append(
                    (modelo_eta.epoch(r['chegada_observada']), int(r['stop_sequence']), r['stop_id']))
        for chegadas in grupos.values():
            chegadas.sort()
            for a, b in zip(chegadas, chegadas[1:]):
                decorrido = b[0] - a[0]
                if b[1] == a[1] + 1 and 0 < decorrido <= 600:
                    tempos[f'{a[2]}|{b[2]}'].append(decorrido)
    trechos = {}
    for chave, valores in sorted(tempos.items()):
        valores.sort()
        trechos[chave] = {
            'median': round(statistics.median(valores)),
            'p75': round(valores[int(0.75 * (len(valores) - 1))]),
            'n': len(valores),
        }
    return trechos


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--instante', default='14:10', help='Hora UTC do holdout, HH:MM.')
    parser.add_argument('--dia', default='21', choices=DIAS)
    parser.add_argument('--estatisticas', type=Path, help='Só exporta o JSON de trechos (3 sábados).')
    parser.add_argument('--sem-gbm', action='store_true', help='Mede só a heurística no traçado.')
    args, extras = parser.parse_known_args()  # opções não reconhecidas vão para modelo_eta.py

    if args.estatisticas:
        trechos = estatisticas_de_trechos([historico(d) for d in DIAS])
        args.estatisticas.parent.mkdir(parents=True, exist_ok=True)
        args.estatisticas.write_text(json.dumps({
            'generated_at': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'source': 'SMTR/Prefeitura do Rio: chegadas observadas',
            'period': 'sábados 07, 14 e 21/11/2026, 10h00-11h30 (BRT)',
            'unit': 'segundos entre pontos consecutivos; chave "<stop_id origem>|<stop_id destino>"',
            'segments': trechos,
        }, separators=(',', ':')), encoding='utf-8')
        print(f'{len(trechos)} trechos em {args.estatisticas}')
        return

    pasta = AQUI / 'saida'
    pasta.mkdir(exist_ok=True)
    pedidos = pedidos_do_holdout(args.dia, args.instante, pasta)
    previsoes = pasta / f'previsoes-rede-{args.dia}.csv'
    subprocess.run(
        [sys.executable, str(AQUI / 'modelo_eta.py'),
         '--gps', str(D / 'historico' / f'gps-2026-11-{args.dia}.jsonl.xz'),
         '--gtfs', str(D / 'referencias' / 'gtfs_schedule.zip'),
         '--historico', *[str(historico(d)) for d in DIAS if d != args.dia],
         '--pedidos', str(pedidos), '--saida', str(previsoes), *(['--sem-gbm'] if args.sem_gbm else []), *extras],
        check=True,
    )
    medir(previsoes, pedidos, historico(args.dia))


if __name__ == '__main__':
    main()
