# 0003 — WhatsApp MVP Channel via WAHA

**Status:** accepted

WhatsApp is promoted into the MVP as a first-class passenger `Channel` alongside the Next.js Web App, using **WAHA** (WhatsApp HTTP API) as the WhatsApp gateway.

## Decision

- **Gateway:** Self-hosted WAHA container forwarding incoming WhatsApp messages via webhook to the Next.js API (`/api/channels/whatsapp/webhook`) and sending replies via WAHA's REST API.
- **Hosting & Reliability:** Target cloud-hosted WAHA (Railway / Fly.io / Render / team VPS) pointing to the deployed Next.js app (`https://hackathon-builders-day-delta.vercel.app`), with local Docker + public tunnel as fallback if cloud provisioning takes too long. Always expose the webhook endpoint and a web-side test trigger/fallback so judges can verify the exact flow even if the WhatsApp session disconnects.
- **MVP Scope (P0):** Text-in → same AI Agent & Routing orchestrator as the web app (including missing-origin follow-up) → reply with the 3 ranked routes (fastest, cheapest, safest) + deep link to the interactive web map.
- **P1 Bridge:** Push `Proactive Alert` messages via WAHA when a human operator approves a high-impact event in `Gestor Público` mode (Track 1 Level 3).
- **Done (#60):** Audio voice-note transcription (`apps/web/src/lib/channels/whatsapp/transcribe.ts`, called from `webhook.ts`).
- **Deferred (Stretch):** Rendered static map images inside WhatsApp.

## Consequences

- Both Web and WhatsApp share a single channel-agnostic backend orchestrator, avoiding duplicated routing or agent logic.
- Requires one dedicated WhatsApp session linked to WAHA via QR code and environment variables (`WAHA_BASE_URL`, `WAHA_API_KEY`, `WAHA_SESSION`) configured in the web deploy.
- Ownership of the WAHA setup/webhook adapter is to be confirmed with `@Mateus-AO` (lead) on the board so it does not block `#13` or `#14`.
