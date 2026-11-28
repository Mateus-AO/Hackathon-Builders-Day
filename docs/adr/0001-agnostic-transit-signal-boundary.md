# 0001 — Model-Agnostic Transit Signal Boundary

**Status:** accepted (updated after MVP scope alignment)

`@TheoAmbrosio`'s model (`apps/model`) is specifically responsible for **predicting bus arrival times** from SMTR GPS + GTFS data (producing the mandatory Track 1 `previsoes-caso-principal.csv` and `previsoes-caso-adicional.csv` deliverables and deriving live/replay stop ETAs and segment `delaySeconds`).

Because the arrival-time model architecture is evolving under `@TheoAmbrosio` while closures, risk signals, and operator-approved Track 1 Level 2–3 events are managed separately, the Routing Engine and Backend must not couple directly to model internals. Instead, they consume a generic `TransitSignalProvider` contract (`apps/web/src/domain/types.ts` and `apps/web/src/signals`) that composes:
1. Bus arrival-time / `delaySeconds` predictions from `@TheoAmbrosio`'s `Arrival Time Model`, and
2. Operator-approved closures/events (from `Gestor Público` triage) and curated/stub risk signals (`blocked`, `riskScore`, `reasons[]`).

*(Regional transit demand forecasting is explicitly out of MVP scope for now.)*

## Consequences

- Backend and Routing (`@Mateus-AO` and `@fragadmsc`) ship immediately against a deterministic in-memory stub provider without blocking on model training or CSV generation.
- `@TheoAmbrosio` has full freedom to choose the bus arrival-time model architecture and runtime, plugging into `TransitSignalProvider` via `TRANSIT_SIGNAL_URL` or an adapter module.
- Operator-approved events from `Gestor Público` (Track 1 Level 3) can immediately inject `Closure` or risk modifiers into `TransitSignalProvider` without changing the Routing Engine.

## Deployed Reality (2026-11-28)

The boundary held as designed when `@TheoAmbrosio`'s `apps/model` service went live on Railway (`TRANSIT_SIGNAL_URL`):

- The remote `POST /signals` service supplies **both** `delaySeconds` (SMTR historical segment medians) and `riskScore` (ISP-RJ transit crime, Alerta Rio live rain when reachable, and SGB/CPRM flood susceptibility) plus cited `reasons[]`, while always leaving `blocked: false`.
- `TransitSignalProvider` in `apps/web/src/signals` overlays operator-approved `Closure`s from Upstash Redis (`blocked: true`) on top of the remote (or stub) signals and fails open to closures-only if the remote service times out (1.3 s per batch), with zero changes required in the Routing Engine.
