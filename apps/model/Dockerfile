FROM python:3.12-slim

WORKDIR /app
COPY requirements-service.txt .
RUN pip install --no-cache-dir -r requirements-service.txt
COPY signal_service.py external_risk.py ./
COPY data/ ./data/

CMD uvicorn signal_service:app --host 0.0.0.0 --port ${PORT:-8000}
