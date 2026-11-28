# Plano de Implementação v2 — `apps/model` (1h30 em Blocos de ~20 min + `/herdr`)

> **Consolidado em 28/11/2026** contra `apps/model/dados-externos.md`, `apps/web/src/signals/http.ts`, `origin/20-risk-closures` (Fraga), `AGENTS.md` e `docs/hackathon-info/trilhas.md`.
> **Branch:** `11-previsoes-chegada` | **Pasta exclusiva:** `apps/model/` | **Prazo final de commits:** **17h30 BRT**.

## Objetivo (1h30 em 3 frentes paralelas via `/herdr`)

1. **Nível 1 (CSVs oficiais — 100% GPS/GTFS, zero dados externos por data):** evoluir `modelo_eta.py` (base atual **74,3%** em ≤ 2 min no holdout de 21/11) com projeção ortogonal em `shapes.txt`, fallback *cross-route*, proxy de trânsito pela velocidade da frota inteira no corredor e tratamento seguro de desvios > 60 m.
2. **Integração ao vivo (`TRANSIT_SIGNAL_URL` + parceria `#20` do Fraga):** serviço FastAPI `< 100 ms` devolvendo `delaySeconds >= 0` (histórico SMTR + fator de chuva/inundação) e `riskScore ∈ [0, 1]` com dados oficiais reais (**Alerta Rio**, **ISP-RJ + 47 DPs**, **SGB/CPRM inundação**), somando-se sem conflito ao `combineSignals` e ao `ClosureStore` da `#20`.
3. **Níveis 2 e 3 (interrupções/alterações de rota):** detector determinístico de eventos (`eventos.csv`, 10 colunas) + triagem por LLM distinto (`decisoes.csv`, 11 colunas com aprovação humana).

---

## Regras de Conformidade, Licenças e Antifraude

- **Barreira física antifraude nos CSVs:** `modelo_eta.py` nunca importa módulos de rede nem cruza clima/ocorrências por data nos sábados anonimizados (`previsoes-caso-principal.csv` e `previsoes-caso-adicional.csv`). Dados externos entram **somente** no serviço ao vivo (`external_risk.py` / `signal_service.py`).
- **Licenças:**
  - `prefeitura-rio/smtr_previsao_tempo_chegada`: arquivado sem licença na raiz → **inspirar ideias apenas** (velocidades em 1/3/5 min, filtro de distância), **PROIBIDO copiar código**.
  - `Mapa_de_Obras_SMI_CGO_Siurb`: uso interno da Prefeitura → **PROIBIDO usar** sem autorização.
  - `Pontos_de_Drenagem_Supervisionados`: `lat`/`lon` invertidas → fora da v1.
  - Bibliotecas permissivas: `shapely` (BSD-3), `numpy` (BSD), `FastAPI` (MIT), `uvicorn` (BSD), `lightgbm` (MIT) / `xgboost` (Apache-2.0).
- **Trava de contrato (`apps/web/src/signals/http.ts`):** `0 <= riskScore <= 1`, `delaySeconds >= 0` (ou omitido/`null`), timeout **1,5 s** (sem fallback para stub). Todo `reason` inclui **fonte + período/horário**.
- **Zero conflito Git:** `origin/20-risk-closures` (Fraga) altera apenas `apps/web/src/signals/*`, `domain/types.ts` e `apps/web/README.md`.

---

## Divisão Paralela via `/herdr` (posse exclusiva de arquivos em `apps/model/`)

| Pane (`herdr`) | Agente | Arquivos exclusivos (`apps/model/...`) | Cronograma (90 min) |
| :--- | :--- | :--- | :--- |
| **Pane 1 — Core ETA** | **AGY (Neon High)** | `PLAN.md`, `avaliar_local.py`, `modelo_eta.py`, `data/segment_stats.json`, `previsoes-caso-principal.csv`, `previsoes-caso-adicional.csv` | **B1 (15m):** `avaliar_local.py` (74,3%) + `segment_stats.json`<br>**B2 (20m):** projeção `shapely` em `shapes.txt` + sentido + filtro 60 m + fix `steps==0`/loops<br>**B3 (20m):** cross-route `(a, b)` + proxy frota inteira + fallback desvio > 60 m<br>**B4 (20m):** ajuste janelas 1/3/5 min no holdout 21/11 + 5 exemplos *(LightGBM residual = bônus pós-v1)*<br>**B5 (15m):** CSVs finais (3 sábados), validação 42.480 / 226 linhas, commit + push |
| **Pane 2 — Signals & Risco** | **Codex (`cx`)** | `build_risk_layers.py`, `external_risk.py`, `signal_service.py`, `test_signal_service.py`, `data/stop_risk_index.json` | **B1–B2 (35m):** `build_risk_layers.py` (ISP-RJ PDDL + 47 DPs + 3.756 CPRM) → `stop_risk_index.json` + Alerta Rio (TTL 5m, timeout 500ms)<br>**B3–B4 (40m):** FastAPI `POST /signals` (`< 100 ms`, `delaySeconds >= 0`, `riskScore ∈ [0,1]`, `blocked: false`)<br>**B5 (15m):** testes contra `http.ts`, `test-segments.ts` e `rio-gtfs-graph.json` |
| **Pane 3 — Níveis 2 & 3** | **Claude (`cl`)** | `detector_eventos.py`, `triagem_eventos.py`, `eventos.csv`, `decisoes.csv` | **B1–B2 (35m):** `detector_eventos.py` (`regras-gps-gtfs-v1`: desvio > 60 m, atraso, comboio, buraco) → `eventos.csv` (10 cols)<br>**B3–B4 (40m):** `triagem_eventos.py` (LLM distinto + CLI aprovação humana) → `decisoes.csv` (11 cols)<br>**B5 (15m):** revisão humana com Theo + validação de schema |
