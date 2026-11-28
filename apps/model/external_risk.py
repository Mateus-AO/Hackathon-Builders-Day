"""Sinais heurísticos; não são probabilidades nem previsões de crime ou inundação."""
import json
import math
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen

RAIN_URL = 'https://websempre.rio.rj.gov.br/json/chuvas'
TTL_SECONDS = 300
MAX_READING_AGE_SECONDS = 1200
TIMEOUT_SECONDS = 3
INDEX = Path(__file__).parent / 'data/stop_risk_index.json'
STATS = Path(__file__).parent / 'data/segment_stats.json'


class RiskSources:
    def __init__(self, path=INDEX, stats_path=STATS):
        try:
            self.index = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.index = {'stops': {}}
        try:
            self.stats = json.loads(stats_path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            self.stats = {'segments': {}}
        self.rain = ()
        self.rain_received = 0.0
        self._stop = threading.Event()
        self._thread = None

    def refresh_rain(self):
        try:
            with urlopen(RAIN_URL, timeout=TIMEOUT_SECONDS) as response:
                data = json.load(response)
            stations = []
            for item in data['objects']:
                lat, lng = item['location']
                value = float(item['data']['h01'])
                read_at = datetime.fromisoformat(item['read_at'].replace('Z', '+00:00'))
                if read_at.tzinfo and math.isfinite(value) and value >= 0:
                    stations.append((float(lat), float(lng), value, item['name'], read_at))
            if stations:
                self.rain = tuple(stations)
                self.rain_received = time.monotonic()
        except (OSError, ValueError, TypeError, KeyError):
            pass

    def start(self):
        def run():
            while not self._stop.is_set():
                self.refresh_rain()
                self._stop.wait(TTL_SECONDS)
        self._thread = threading.Thread(target=run, daemon=True)
        self._thread.start()

    def close(self):
        self._stop.set()

    def signal(self, segment):
        reasons = []
        scores = []
        stops = self.index.get('stops', {})
        endpoints = [segment.get(name) if isinstance(segment.get(name), dict) else {} for name in ('from', 'to')]
        stop_ids = [p.get('stopId') if isinstance(p.get('stopId'), str) else '' for p in endpoints]
        high_flood = False
        for stop_id in stop_ids:
            stop = stops.get(stop_id)
            if not stop:
                continue
            crime = stop.get('crime')
            if crime:
                scores.append(crime['score'])
                reason = (f"ISP-RJ: {crime['count']} roubos em coletivo registrados na área da "
                          f"{crime['dp']}ª DP nos 12 meses até {self.index['latest_month']}; "
                          f"índice gerado em {self.index['generated_at']}.")
                if reason not in reasons:
                    reasons.append(reason)
            if stop.get('flood') == 'Alta':
                high_flood = True
                reason = "SGB/CPRM, camada editada em 14/07/2025: suscetibilidade alta a inundação."
                if reason not in reasons:
                    reasons.append(reason)
        geometry = segment.get('geometry')
        coords = [p for p in geometry if isinstance(p, dict) and all(isinstance(p.get(k), (int, float)) and not isinstance(p[k], bool) and math.isfinite(p[k]) for k in ('lat', 'lng'))] if isinstance(geometry, list) else []
        rain_value = None
        if coords and self.rain:
            point = coords[len(coords) // 2]
            station = min(self.rain, key=lambda s: (s[0]-point['lat'])**2 + ((s[1]-point['lng'])*0.92)**2)
            lat, lng, value, name, observed = station
            # Sem chuva, não há o que avisar: "0 mm" em todo trecho só polui a rota.
            if value > 0 and 0 <= (datetime.now(timezone.utc) - observed).total_seconds() <= MAX_READING_AGE_SECONDS:
                rain_value = value
                rain_score = min(value / 50, 1.0)
                scores.append(rain_score)
                reasons.append(f'Alerta Rio: {value:g} mm em 1h na estação {name}, leitura {observed.isoformat()}.')
                if high_flood:
                    scores.append(min(rain_score * 1.5, 1.0))
        result = {'blocked': False, 'delaySeconds': 0, 'reasons': reasons}
        duration = segment.get('durationSeconds')
        stat = self.stats.get('segments', {}).get('|'.join(stop_ids), {}) if all(stop_ids) and segment.get('mode') in ('bus', 'metro', 'vlt') else {}
        median = stat.get('median') if isinstance(stat, dict) else None
        if all(isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x >= 0 for x in (median, duration)):
            factor = 1 + (min(rain_value / 50, .5) + (.25 if high_flood else 0) if rain_value is not None else 0)
            delay = max(0, round(median * factor - duration))
            if delay:
                result['delaySeconds'] = delay
                reasons.append(f"{self.stats['source']} (histórico): mediana de {median:g} s neste trecho nos {self.stats['period']}; horário programado {duration:g} s.")
        if scores:
            result['riskScore'] = max(scores)
        return result
