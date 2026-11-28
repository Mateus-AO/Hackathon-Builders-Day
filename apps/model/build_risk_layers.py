"""Gera índice por parada: uv run --with shapely python build_risk_layers.py --gtfs CAMINHO.zip.

Fontes: ISP-RJ (PDDL), limites de DP do Data.Rio e suscetibilidade SGB/CPRM.
As licenças das duas camadas geográficas não foram identificadas.
"""
import argparse
import csv
import io
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZipFile

from shapely.geometry import Point, shape
from shapely.strtree import STRtree

ISP = "https://www.ispdados.rj.gov.br/Arquivos/BaseDPEvolucaoMensalCisp.csv"
DP = "https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Hosted/MyMapService/FeatureServer/0"
FLOOD = "https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Hosted/Suscetibilidade_%C3%A0_Inunda%C3%A7%C3%A3o___CPRM/FeatureServer/0"


def fetch(url):
    with urlopen(url, timeout=90) as response:
        return response.read()


def features(url):
    result = []
    offset = 0
    while True:
        query = urlencode({'where': '1=1', 'outFields': '*', 'outSR': 4326,
                           'f': 'geojson', 'resultOffset': offset, 'resultRecordCount': 1000})
        batch = json.loads(fetch(url + '/query?' + query))
        if 'features' not in batch:
            raise ValueError(f'Falha na camada {url}: {batch}')
        items = batch['features']
        result.extend(items)
        if len(items) < 1000:
            return result
        offset += len(items)


def build(gtfs, output):
    rows = list(csv.DictReader(io.StringIO(fetch(ISP).decode('latin-1')), delimiter=';'))
    rows = [r for r in rows if r['mcirc'] == '3304557' and r['roubo_em_coletivo'].isdigit()]
    latest = max(int(r['ano']) * 12 + int(r['mes']) for r in rows)
    totals = defaultdict(int)
    months = defaultdict(set)
    for r in rows:
        month = int(r['ano']) * 12 + int(r['mes'])
        if latest - 11 <= month <= latest:
            dp = int(r['cisp'])
            totals[dp] += int(r['roubo_em_coletivo'])
            months[dp].add(month)
    dps = features(DP)
    if len(dps) != 47:
        raise ValueError(f'Esperadas 47 DPs; recebidas {len(dps)}')
    polygons = [shape(f['geometry']) for f in dps]
    dp_tree = STRtree(polygons)
    flood_features = features(FLOOD)
    floods = [shape(f['geometry']) for f in flood_features]
    flood_tree = STRtree(floods)
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    maximum = max(totals.values())
    stops = {}
    with ZipFile(gtfs) as archive:
        with archive.open('stops.txt') as raw:
            for row in csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig')):
                point = Point(float(row['stop_lon']), float(row['stop_lat']))
                matches = [int(i) for i in dp_tree.query(point, predicate='intersects')]
                dp = int(dps[matches[0]]['properties']['dp']) if matches else None
                if dp is not None and dp in totals and len(months[dp]) == 12:
                    crime = {'dp': dp, 'count': totals[dp], 'score': totals[dp] / maximum}
                else:
                    crime = None
                classes = {flood_features[int(i)]['properties'].get('classe', '').strip().lower()
                           for i in flood_tree.query(point, predicate='intersects')}
                stops[row['stop_id']] = {'lat': point.y, 'lng': point.x, 'crime': crime,
                                         'flood': 'Alta' if 'alta' in classes else None}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({'generated_at': now, 'latest_month': f'{(latest-1)//12:04d}-{(latest-1)%12+1:02d}',
                                  'stops': stops}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{len(stops)} paradas; {len(dps)} DPs; {len(floods)} polígonos CPRM')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gtfs', required=True)
    parser.add_argument('--output', type=Path, default=Path(__file__).parent / 'data/stop_risk_index.json')
    args = parser.parse_args()
    build(args.gtfs, args.output)
