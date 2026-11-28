# koé — Rio Transit Super App

**koé** (always lowercase `k`, even at the start of headings and sentences) is a two-mode Rio de Janeiro transit Super App:
1. **Passenger mode (`Passageiro` — Web + WhatsApp):** turns a passenger's free-text trip request into ranked multi-modal transit routes (bus, metro, VLT) weighted by predicted bus delays, external risk signals, and active closures.
2. **Policymaker / Operator mode (`Gestor Público` — Track 1 Levels 1–3):** monitors predicted bus arrivals, detects or registers transit events, and lets a human operator approve, adjust, or reject AI-triaged alerts that immediately update routing and passenger notifications, while also producing the mandatory Prefeitura Trilha 1 arrival prediction deliverables.

*(Regional demand forecasting, Jaé payments, bus camera CV, and physical totems are explicitly deferred out of the MVP.)*

## Language

### Trip & Routing

**Route Request**:
A passenger's structured trip intent extracted from free text (Web or WhatsApp) or location input, containing origin (or a flag that origin is missing), destination, timestamp, and optional preferences.
_Avoid_: Query, prompt, search

**Transit Graph**:
The directed multi-modal transit graph built from Prefeitura GTFS data (bus, metro, and VLT lines, stops, and scheduled travel times) used to compute candidate paths.
_Avoid_: Network, map data, GTFS dump

**Route Segment**:
A single edge in the Transit Graph connecting two consecutive stops on a transit line (or a walking transfer between stops).
_Avoid_: Hop, leg, link, edge

**Candidate Route**:
A valid multi-modal path through the Transit Graph from origin to destination before final ranking.
_Avoid_: Path, trip, option

**Ranked Route**:
A Candidate Route scored by travel time, fare cost, and risk/reliability, tagged with a category (`fastest`, `cheapest`, or `safest`) and human-readable reasons.
_Avoid_: Recommendation, suggestion, itinerary

### Signals, Arrival Model & Operator Triage

**Arrival Time Model**:
The transit prediction and risk-scoring domain model built from SMTR GPS + GTFS data and official public risk sources (crime, rain, flood susceptibility); it produces the Track 1 `Arrival Prediction CSV`s, feeds segment delay and risk `Transit Signal`s, and detects candidate operational events.
_Avoid_: Demand model, generic ML service

**Closure**:
A planned (games, roadworks) or real-time blockage—or an operator-approved Track 1 event—that makes a Route Segment or stop unusable and removes it from the Transit Graph.
_Avoid_: Interdiction, outage, block

**Transit Signal**:
A normalized modifier attached to a Route Segment or stop—such as blocked status, risk score, expected delay, and cited human-readable reasons—consumed by the Routing Engine.
_Avoid_: Prediction, alert, score, hazard

**Transit Signal Provider**:
The model-agnostic boundary that composes segment delay and risk signals from the `Arrival Time Model` together with active operator-approved `Closure`s at a given departure time.
_Avoid_: Risk API, ML service, Theo's model

**Operator Triage**:
The `Gestor Público` workflow (Track 1 Levels 2 & 3) where candidate events (delays, bunching, headway gaps, deviations, closures) from replay telemetry or manual entry are evaluated by a triage model and accepted, adjusted, or rejected by a human operator, propagating approved closures to routing and published alert text to passengers.
_Avoid_: Admin panel, moderation queue

### Channels & Track 1 Deliverables

**Channel**:
A passenger-facing surface—both Web and WhatsApp are MVP channels—that forwards raw user input to the same conversational router and renders `Ranked Route`s and alerts.
_Avoid_: Client, frontend, bot

**Proactive Alert**:
An outbound passenger notification sent automatically to subscribed WhatsApp passengers (and published to the passenger alerts feed) whenever an operator decision in `Operator Triage` publishes alert text—or sent directly by an operator—with replay-originated alerts explicitly labeled with their simulated date.
_Avoid_: Push, warning, broadcast

**Arrival Prediction CSV**:
The mandatory Trilha 1 Prefeitura deliverable predicting vehicle arrival timestamps at stops for the principal and additional evaluation cases.
_Avoid_: Forecast file, ETA export
