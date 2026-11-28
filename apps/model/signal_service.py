"""Instale requirements-signals.txt e rode: uvicorn signal_service:app --app-dir apps/model."""
from contextlib import asynccontextmanager

from fastapi import FastAPI

from external_risk import RiskSources

sources = RiskSources()


@asynccontextmanager
async def lifespan(app):
    sources.start()
    yield
    sources.close()


app = FastAPI(lifespan=lifespan)


@app.post('/signals')
def signals(request: dict):
    segments = request.get('segments')
    segments = segments if isinstance(segments, list) else []
    return {'signals': {segment['id']: sources.signal(segment) for segment in segments
                        if isinstance(segment, dict) and isinstance(segment.get('id'), str)}}
