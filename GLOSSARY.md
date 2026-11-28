# Rio Transit Super App

A two-mode Rio de Janeiro transit Super App:
1. **Passenger mode (`Passageiro` — Web + WhatsApp via WAHA):** turns a passenger's free-text trip request into ranked multi-modal transit routes (bus, metro, VLT) weighted by live bus arrival-time predictions, active closures, and risk signals.
2. **Policymaker / Operator mode (`Gestor Público` — Track 1 Levels 1–3):** monitors predicted bus arrivals, adds/detects transit events, and lets a human operator approve/edit/reject AI-triaged alerts that immediately update routing and passenger notifications, while also producing the mandatory Prefeitura Trilha 1 arrival prediction CSVs.

*(Regional demand forecasting, Jaé payments, bus camera CV, and physical totems are explicitly deferred out of the MVP.)*

## Language

### Trip & Routing

**Route Request**:
A passenger's structured trip intent extracted from free text (Web or WhatsApp via WAHA) or map input, containing origin (or a flag that origin is missing), destination, timestamp, and optional preferences.
_Avoid_: Query, prompt, search

**Transit Graph**:
The in-memory directed graph built from Prefeitura GTFS data (bus, metro, and VLT lines, stops, and scheduled travel times) used to compute candidate paths.
_Avoid_: Network, map data, GTFS dump

**Route Segment**:
A single edge in the Transit Graph connecting two consecutive stops on a transit line (or a walking transfer between stops).
_Avoid_: Hop, leg, link, edge

**Candidate Route**:
A valid multi-modal path through the Transit Graph from origin to destination before final ranking.
_Avoid_: Path, trip, option

**Ranked Route**:
A Candidate Route scored by travel time, fare cost, and risk/reliability, tagged with a category (`fastest`, `cheapest`, or `safest`) and a human-readable reason.
_Avoid_: Recommendation, suggestion, itinerary

### Signals, Arrival Model & Operator Triage

**Arrival Time Model**:
The model owned by `@TheoAmbrosio` in `apps/model` that predicts **bus arrival times** at stops from SMTR GPS + GTFS data, producing the mandatory Track 1 `Arrival Prediction CSV`s and feeding ETA/delay signals (`delaySeconds`) into the `Transit Signal Provider`.
_Avoid_: Demand model, risk model, generic ML service

**Closure**:
A planned (games, roadworks) or real-time blockage—or an operator-approved Track 1 event—that makes a Route Segment or stop unusable and removes it from the Transit Graph.
_Avoid_: Interdiction, outage, block

**Transit Signal**:
A normalized modifier attached to a Route Segment or stop—such as `blocked`, `riskScore`, `delaySeconds`, and human-readable `reasons`—consumed by the Routing Engine.
_Avoid_: Prediction, alert, score, hazard

**Transit Signal Provider**:
The model-agnostic boundary that composes bus arrival-time/delay predictions (from the `Arrival Time Model`) together with operator-approved `Closure`/event alerts and risk signals for segments or stops at a given time.
_Avoid_: Risk API, ML service, Theo's model

**Operator Triage**:
The `Gestor Público` workflow (Track 1 Levels 2 & 3) where events (delays, bunching, headway gaps, closures) are detected or added (`eventos.csv`), evaluated by a triage model, and approved/edited/rejected by a human operator (`decisoes.csv`), propagating approved impacts to passenger routing and alerts.
_Avoid_: Admin panel, moderation queue

### Channels & Track 1 Deliverables

**Channel**:
A passenger-facing surface—both `web` and `whatsapp` (via **WAHA**) are MVP channels—that sends raw user input to the AI Agent and renders `Ranked Route`s as text and/or interactive map output.
_Avoid_: Client, frontend, bot

**Proactive Alert**:
An outbound notification sent to passengers (Web and WhatsApp via WAHA) when an operator-approved event or severe `Closure` impacts a line they use.
_Avoid_: Push, warning, broadcast

**Arrival Prediction CSV**:
The mandatory Trilha 1 Prefeitura deliverable (`previsoes-caso-principal.csv` and `previsoes-caso-adicional.csv`) predicting vehicle arrival timestamps (`feita_em,id_veiculo,stop_id,chegada_prevista`).
_Avoid_: Forecast file, ETA export
