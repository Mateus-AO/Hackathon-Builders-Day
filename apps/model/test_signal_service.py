import time
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

import signal_service
from external_risk import RiskSources


def test_health(monkeypatch):
    sources = RiskSources()
    sources.index = {'generated_at': '2026-11-28T12:00:00Z'}
    sources.stats = {'period': 'novembro de 2026'}
    sources.rain = (('estação',), ('outra estação',))
    monkeypatch.setattr(signal_service, 'sources', sources)
    response = TestClient(signal_service.app).get('/health')
    assert response.status_code == 200
    assert response.json() == {'ok': True, 'rain_stations': 2,
                               'index_generated_at': '2026-11-28T12:00:00Z',
                               'stats_period': 'novembro de 2026'}


def test_contract_and_sources(monkeypatch):
    sources = RiskSources()
    sources.index = {'generated_at': '2026-11-28T12:00:00Z', 'latest_month': '2026-10',
                     'stops': {'a': {'crime': {'dp': 1, 'count': 20, 'score': .4}, 'flood': 'Alta'}}}
    now = datetime.now(timezone.utc)
    sources.rain = ((-22.9, -43.2, 20, 'Centro', now),)
    sources.rain_received = time.monotonic()
    monkeypatch.setattr(signal_service, 'sources', sources)
    segment = {'id': 's', 'from': {'stopId': 'a'}, 'to': {}, 'geometry': [{'lat': -22.9, 'lng': -43.2}]}
    response = TestClient(signal_service.app).post('/signals', json={'at': now.isoformat(), 'segments': [segment]})
    signal = response.json()['signals']['s']
    assert response.status_code == 200
    assert signal['blocked'] is False and signal['delaySeconds'] >= 0
    assert 0 <= signal['riskScore'] <= 1
    assert all(any(name in reason for reason in signal['reasons']) for name in ('ISP-RJ', 'CPRM', 'Alerta Rio'))
    assert all(any(date in reason for date in ('2026-', '14/07/2025')) for reason in signal['reasons'])


def test_stale_rain_and_unknown_stops():
    sources = RiskSources()
    sources.index = {'stops': {}}
    sources.rain = ((-22.9, -43.2, 20, 'Centro', datetime.now(timezone.utc) - timedelta(minutes=25)),)
    signal = sources.signal({'geometry': [{'lat': -22.9, 'lng': -43.2}]})
    assert signal == {'blocked': False, 'delaySeconds': 0, 'reasons': []}


def test_dry_reading_adds_nothing():
    sources = RiskSources()
    sources.index = {'stops': {}}
    sources.rain = ((-22.9, -43.2, 0, 'Centro', datetime.now(timezone.utc)),)
    signal = sources.signal({'geometry': [{'lat': -22.9, 'lng': -43.2}]})
    assert signal == {'blocked': False, 'delaySeconds': 0, 'reasons': []}


def test_rain_failure_does_not_block(monkeypatch):
    def fail(*args, **kwargs):
        raise TimeoutError()
    monkeypatch.setattr('external_risk.urlopen', fail)
    sources = RiskSources()
    sources.refresh_rain()
    assert not sources.rain


def test_historical_delay_with_and_without_rain():
    sources = RiskSources()
    sources.index = {'stops': {'a': {'flood': 'Alta'}}}
    sources.stats = {'source': 'SMTR/Prefeitura', 'period': 'sábados 07, 14 e 21/11/2026, 10h00-11h30',
                     'segments': {'a|b': {'median': 100}}}
    segment = {'mode': 'bus', 'from': {'stopId': 'a'}, 'to': {'stopId': 'b'},
               'durationSeconds': 80, 'geometry': [{'lat': -22.9, 'lng': -43.2}]}
    assert sources.signal(segment)['delaySeconds'] == 20
    sources.rain = ((-22.9, -43.2, 20, 'Centro', datetime.now(timezone.utc) - timedelta(minutes=16)),)
    result = sources.signal(segment)
    assert result['delaySeconds'] == 85
    assert any('SMTR/Prefeitura (histórico)' in r and '21/11/2026' in r for r in result['reasons'])
    assert any('Alerta Rio' in r for r in result['reasons'])
    segment['to']['stopId'] = 'missing'
    assert sources.signal(segment)['delaySeconds'] == 0


def test_flood_only_high():
    sources = RiskSources()
    sources.stats = {'segments': {}}
    sources.index = {'stops': {x: {'flood': x} for x in ('Alta', 'Média', 'Baixa')}}
    for label in ('Média', 'Baixa'):
        result = sources.signal({'from': {'stopId': label}})
        assert not result['reasons'] and 'riskScore' not in result
    result = sources.signal({'from': {'stopId': 'Alta'}})
    assert 'alta' in result['reasons'][0] and 'riskScore' not in result


def test_malformed_segments_are_ignored(monkeypatch):
    sources = RiskSources()
    monkeypatch.setattr(signal_service, 'sources', sources)
    segments = [{}, None, {'id': 'x', 'from': None, 'geometry': [{}]}, {'id': [], 'to': None}]
    response = TestClient(signal_service.app).post('/signals', json={'at': '2026-11-28', 'segments': segments})
    assert response.status_code == 200
    assert response.json()['signals'] == {'x': {'blocked': False, 'delaySeconds': 0, 'reasons': []}}
