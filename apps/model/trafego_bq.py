"""Converte agregados GPS do BigQuery em índices por tipo de dia.

Conversão local: python trafego_bq.py --csv CAMINHO.csv.gz
Consulta opcional: instale google-cloud-bigquery, configure credenciais padrão
do Google e execute python trafego_bq.py --consultar --projeto PROJETO.
Isso executa uma consulta faturável no projeto informado; o SQL está abaixo.
Teste local: python trafego_bq.py --teste
"""
import argparse
import csv
import gzip
import json
import math
import tempfile
from pathlib import Path

SQL = '''
WITH raw AS (
  SELECT 'gps_onibus_conecta' AS fonte, data, datetime_gps, id_veiculo, latitude, longitude FROM `rj-smtr.monitoramento.gps_onibus_conecta` WHERE data BETWEEN '2025-05-27' AND '2026-11-20'
    AND NOT (EXTRACT(YEAR FROM data) = 2026 AND EXTRACT(DAYOFWEEK FROM data) = 7)
  UNION ALL
  SELECT 'gps_onibus_zirix' AS fonte, data, datetime_gps, id_veiculo, latitude, longitude FROM `rj-smtr.monitoramento.gps_onibus_zirix` WHERE data BETWEEN '2025-05-27' AND '2026-11-20'
    AND NOT (EXTRACT(YEAR FROM data) = 2026 AND EXTRACT(DAYOFWEEK FROM data) = 7)
  UNION ALL
  SELECT 'gps_onibus_cittati' AS fonte, data, datetime_gps, id_veiculo, latitude, longitude FROM `rj-smtr.monitoramento.gps_onibus_cittati` WHERE data BETWEEN '2025-05-27' AND '2026-11-20'
    AND NOT (EXTRACT(YEAR FROM data) = 2026 AND EXTRACT(DAYOFWEEK FROM data) = 7)
  UNION ALL
  SELECT 'gps_v2_onibus_maxtrack' AS fonte, data, datetime_gps, id_veiculo, latitude, longitude FROM `rj-smtr.monitoramento.gps_v2_onibus_maxtrack` WHERE data BETWEEN '2025-05-27' AND '2026-11-20'
    AND NOT (EXTRACT(YEAR FROM data) = 2026 AND EXTRACT(DAYOFWEEK FROM data) = 7)
  UNION ALL
  SELECT 'gps_v2_onibus_conecta_sistema_rio' AS fonte, data, datetime_gps, id_veiculo, latitude, longitude FROM `rj-smtr.monitoramento.gps_v2_onibus_conecta_sistema_rio` WHERE data BETWEEN '2025-05-27' AND '2026-11-20'
    AND NOT (EXTRACT(YEAR FROM data) = 2026 AND EXTRACT(DAYOFWEEK FROM data) = 7)
),
pares AS (
  SELECT data, datetime_gps AS t1, latitude AS lat1, longitude AS lon1,
         LEAD(datetime_gps) OVER w AS t2, LEAD(latitude) OVER w AS lat2, LEAD(longitude) OVER w AS lon2
  FROM raw
  WINDOW w AS (PARTITION BY fonte, id_veiculo, data ORDER BY datetime_gps)
),
vel AS (
  SELECT data,
         DATETIME_ADD(t1, INTERVAL CAST(DATETIME_DIFF(t2, t1, SECOND) / 2 AS INT64) SECOND) AS tm,
         (lat1 + lat2) / 2 AS lat, (lon1 + lon2) / 2 AS lon,
         ST_DISTANCE(ST_GEOGPOINT(lon1, lat1), ST_GEOGPOINT(lon2, lat2)) AS d,
         DATETIME_DIFF(t2, t1, SECOND) AS dt
  FROM pares
  WHERE t2 IS NOT NULL
),
ok AS (
  SELECT CASE EXTRACT(DAYOFWEEK FROM data) WHEN 7 THEN 'sabado' WHEN 1 THEN 'domingo' ELSE 'dia_util' END AS tipo_dia,
         CAST(FLOOR((lon - (-43.2)) * 111320 * COS(-22.9 * ACOS(-1) / 180) / 250) AS INT64) AS ix,
         CAST(FLOOR((lat - (-22.9)) * 110540 / 250) AS INT64) AS iy,
         DIV(EXTRACT(HOUR FROM tm) * 60 + EXTRACT(MINUTE FROM tm), 10) * 10 AS faixa_min,
         d / dt * 3.6 AS kmh, data
  FROM vel
  WHERE dt > 0 AND dt <= 120 AND d >= 1 AND d / dt * 3.6 <= 120
)
SELECT tipo_dia, ix, iy, faixa_min,
       APPROX_QUANTILES(kmh, 4)[OFFSET(1)] AS p25,
       APPROX_QUANTILES(kmh, 4)[OFFSET(2)] AS mediana,
       APPROX_QUANTILES(kmh, 4)[OFFSET(3)] AS p75,
       COUNT(*) AS n, COUNT(DISTINCT data) AS dias
FROM ok
GROUP BY tipo_dia, ix, iy, faixa_min
HAVING n >= 20
'''

AQUI = Path(__file__).resolve().parent
PADRAO_CSV = Path('C:/Users/theov/work/builders-day-rio-data/extra/trafego_tipico_bq.csv.gz')
CAMPOS = ('tipo_dia', 'ix', 'iy', 'faixa_min', 'p25', 'mediana', 'p75', 'n', 'dias')
TIPOS = ('sabado', 'dia_util', 'domingo')


def consultar(projeto, caminho):
    from google.cloud import bigquery

    resultados = bigquery.Client(project=projeto).query(SQL).result()
    caminho.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(caminho, 'wt', encoding='utf-8', newline='') as arquivo:
        escritor = csv.DictWriter(arquivo, fieldnames=CAMPOS)
        escritor.writeheader()
        for linha in resultados:
            escritor.writerow({campo: linha[campo] for campo in CAMPOS})


def converter(caminho, destino):
    tabelas = {tipo: {'source': 'SMTR/Prefeitura do Rio: GPS da frota (BigQuery rj-smtr.monitoramento)',
                      'period': {'start': '2025-05-27', 'end': '2026-11-20',
                                 'exclusion': 'sábados de 2026', 'window': 'dia inteiro'},
                      'unit': 'km/h', 'grid_m': 250, 'slot_min': 10, 'min_n': 20,
                      'origin': {'lat0': -22.9, 'lon0': -43.2}, 'published_cells': 0, 'cells': {}}
               for tipo in TIPOS}
    abrir = gzip.open if str(caminho).lower().endswith('.gz') else open
    with abrir(caminho, 'rt', encoding='utf-8-sig', newline='') as arquivo:
        for linha in csv.DictReader(arquivo):
            tipo = linha['tipo_dia']
            if tipo not in tabelas:
                raise ValueError(f'Tipo de dia desconhecido: {tipo}')
            ix, iy, faixa, n = (int(linha[c]) for c in ('ix', 'iy', 'faixa_min', 'n'))
            valores = {c: float(linha[c]) for c in ('mediana', 'p25', 'p75')}
            if n < 20 or not 0 <= faixa < 1440 or faixa % 10 or not all(math.isfinite(v) for v in valores.values()):
                raise ValueError(f'Agregado inválido: {linha}')
            celulas = tabelas[tipo]['cells']
            faixas = celulas.setdefault(f'{ix},{iy}', {})
            if str(faixa) in faixas:
                raise ValueError(f'Agregado duplicado: {tipo}, {ix}, {iy}, {faixa}')
            faixas[str(faixa)] = {**valores, 'n': n}
            tabelas[tipo]['published_cells'] += 1
    destino.mkdir(parents=True, exist_ok=True)
    caminhos = {}
    for tipo, tabela in tabelas.items():
        saida = destino / f'trafego_tipico_bq_{tipo}.json'
        saida.write_text(json.dumps(tabela, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        caminhos[tipo] = saida
    return caminhos


def teste():
    from trafego_tipico import centro_quadricula, velocidade_tipica

    linhas = [('sabado', 0, 0, 600, 10, 20, 30, 20, 2),
              ('sabado', 0, 0, 610, 11, 21, 31, 21, 3),
              ('dia_util', 1, 0, 600, 12, 22, 32, 22, 4),
              ('domingo', -1, 1, 700, 13, 23, 33, 23, 5),
              ('domingo', -1, 1, 710, 14, 24, 34, 24, 6)]
    with tempfile.TemporaryDirectory() as pasta:
        base = Path(pasta)
        entrada = base / 'sintetico.csv.gz'
        with gzip.open(entrada, 'wt', encoding='utf-8', newline='') as arquivo:
            escritor = csv.writer(arquivo)
            escritor.writerow(CAMPOS)
            escritor.writerows(linhas)
        caminhos = converter(entrada, base)
        for tipo, ix, iy, minuto, _, mediana, _, _, _ in linhas:
            lat, lon = centro_quadricula(ix, iy)
            obtida = velocidade_tipica(lat, lon, minuto, caminho=caminhos[tipo])
            assert obtida == mediana, (tipo, ix, iy, minuto, obtida, mediana)
    print('OK: 5 linhas sintéticas, 5 medianas conferidas em 3 tipos de dia')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--csv', type=Path, default=PADRAO_CSV)
    parser.add_argument('--destino', type=Path, default=AQUI / 'data')
    parser.add_argument('--consultar', action='store_true')
    parser.add_argument('--projeto', help='Projeto Google Cloud para faturar a consulta')
    parser.add_argument('--teste', action='store_true')
    args = parser.parse_args()
    if args.teste:
        teste()
        return
    if args.consultar:
        if not args.projeto:
            parser.error('--consultar exige --projeto')
        if args.csv.suffix.lower() != '.gz':
            parser.error('--consultar exige --csv com extensão .gz')
        consultar(args.projeto, args.csv)
    for tipo, caminho in converter(args.csv, args.destino).items():
        print(f'{tipo}: {caminho}')


if __name__ == '__main__':
    main()
