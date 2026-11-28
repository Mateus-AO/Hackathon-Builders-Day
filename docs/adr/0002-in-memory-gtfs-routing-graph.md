# 0002 — In-Memory GTFS Routing Graph

**Status:** accepted

We build an in-memory multi-modal `Transit Graph` (bus, metro, VLT) from Prefeitura GTFS data rather than wrapping an external black-box routing API. External routing APIs cannot prune arbitrary real-time closures or apply custom per-segment risk/delay weights directly inside pathfinding, which is the core value proposition of the product.

## Considered Options

- **Wrap an external transit routing API (rejected):** Faster to stand up, but only allows post-hoc re-ranking of 2–3 fixed candidates; if all returned candidates cross a blocked or high-risk segment, the system cannot route around it.
- **In-memory GTFS graph (chosen):** Allows removing `blocked` segments directly from the graph and running multi-criteria shortest-path search (time, cost, risk) to genuinely route around closures and hazards.

## Consequences

- `@fragadmsc` owns loading/indexing the GTFS dataset into memory and exposing a fast query function for the backend orchestrator.
- To fit within the hackathon timeline (17:30 deadline), graph construction should start with a clean, verified Rio GTFS subset and expand coverage incrementally once end-to-end routing works.
