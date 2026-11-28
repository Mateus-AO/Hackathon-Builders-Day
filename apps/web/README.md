# apps/web

App Next.js (App Router, TypeScript): interface do passageiro e API.

## No ar

https://hackathon-builders-day.vercel.app (hoje só uma página provisória).

Cada merge na `main` publica sozinho pela integração Vercel + GitHub (projeto `hackathon-builders-day`, Root Directory `apps/web`). PRs ganham um preview, que exige login na Vercel. `TRANSIT_SIGNAL_URL` se configura nas variáveis de ambiente do projeto e vale a partir do deploy seguinte.

## Rodar

```sh
cd apps/web
npm install
npm run dev        # http://localhost:3000
npm test
npm run typecheck
npm run build
```

## Contratos

- Tipos compartilhados: [`src/domain/types.ts`](src/domain/types.ts), importados com `@/domain/types`.
- Sinais de bloqueio e risco: `createTransitSignalProvider()` de `@/signals`, só no servidor.

```ts
const provider = createTransitSignalProvider();
const signals = await provider.getSignals(segments, departAt);
if (signals.get(segment.id)?.blocked) {
  // não use este trecho
}
```

`getSignals` aceita um lote de trechos; não chame uma vez por aresta. O stub aguenta o grafo inteiro, mas um serviço remoto tem 1,3 s para responder (o `getSignals` inteiro fica abaixo de 1,5 s): mande só os trechos candidatos (calcule as rotas, consulte, descarte os bloqueados e recalcule).

## Stub e serviço remoto

Sem `TRANSIT_SIGNAL_URL`, o provider usa as zonas de [`src/signals/samples.ts`](src/signals/samples.ts). Os bloqueios são **inventados** e todo motivo começa com `Simulado:`. Quando `provider.source` for `"stub"`, a interface precisa dizer ao passageiro que os sinais são simulados.

Para testar o roteamento, `createStubTransitSignalProvider(zonas)` aceita as suas próprias zonas.

Com `TRANSIT_SIGNAL_URL`, o servidor faz:

```
POST $TRANSIT_SIGNAL_URL
{ "at": "2026-11-28T14:00:00-03:00", "segments": [RouteSegment, ...] }

200
{ "signals": { "<segment.id>": { "blocked": false, "riskScore": 0.4, "delaySeconds": 120, "reasons": ["..."] } } }
```

`riskScore` (0 a 1) e `delaySeconds` são opcionais (ausentes ou `null`). Trecho omitido está livre. Se o serviço falhar (erro HTTP, resposta fora do formato ou mais de 1,3 s), `getSignals` **não** rejeita e não cai para o stub: segue só com as interdições, sem atrasos, e os trechos de ônibus ganham o motivo `MODEL_UNAVAILABLE_REASON`.

## Interdições (Gestor Público)

Interdições aprovadas (`Closure` em [`src/domain/types.ts`](src/domain/types.ts)) entram em todo `getSignals`, por cima das amostras ou do serviço remoto: o trecho do modo listado que cruza a `zone` ou toca uma parada de `stopIds` vem `blocked: true` com o `reason` da interdição. `startsAt`/`endsAt` limitam a janela. O roteamento desvia e escreve `Desvia de interdição: <reason>` nos `reasons[]` da rota.

```
GET    /api/closures        200 { "closures": Closure[] }
POST   /api/closures        201 { "closure": Closure }   400 { "error": "..." }   401
DELETE /api/closures/{id}   204                          404 { "error": "..." }   401
```

Corpo do `POST` (`NewClosure`):

```json
{
  "kind": "operator",
  "reason": "Rua do Riachuelo interditada para obra",
  "modes": ["bus"],
  "zone": { "center": { "lat": -22.9139, "lng": -43.185 }, "radiusMeters": 150 },
  "stopIds": ["4128O00012P0"],
  "startsAt": "2026-11-28T16:00:00-03:00",
  "endsAt": "2026-11-28T19:00:00-03:00",
  "eventId": "EVT-001",
  "approvedBy": "operador@prefeitura"
}
```

`kind`, `reason` (até 200 caracteres), `modes` e ao menos um entre `zone` e `stopIds` são obrigatórios.

`POST` e `DELETE` exigem `Authorization: Bearer $GESTOR_TOKEN` (senão 401); `GET` é aberto. Sem `GESTOR_TOKEN`, a escrita fica liberada só fora do deploy (`npm run dev`, testes); na Vercel ela recusa tudo até a variável existir.

Para a aprovação valer em todas as instâncias da Vercel, as interdições ficam no Upstash Redis (integração do Marketplace da Vercel, que cria `KV_REST_API_URL` e `KV_REST_API_TOKEN`; `UPSTASH_REDIS_REST_URL`/`_TOKEN` também servem). Sem essas variáveis, ficam em memória e só valem na instância que recebeu o `POST` (bom para `npm run dev`). A lista do Redis é reaproveitada por 1 s, porque uma consulta de rota chama `getSignals` várias vezes: aprovação feita em outra instância aparece em até 1 s. Se o Redis falhar, `getSignals` rejeita: perder uma interdição em silêncio mandaria passageiro para via fechada.

## Chat (`POST /api/chat`)

Canal web do agente. O WhatsApp chama `handleChatMessage` de `@/lib/chat/handle-chat` direto no webhook, com o telefone como `userId`; por HTTP, só `channel: "web"` é aceito. Tipos `ChatRequest` e `ChatResponse` em `src/domain/types.ts`.

```
POST /api/chat
{ "channel": "web", "userId": "<id anônimo do navegador>", "text": "quero ir pra Lapa", "location": { "lat": -22.92, "lng": -43.23 } }

200
{ "status": "need_origin", "message": "Indo para Lapa. De onde você sai? ...", "routes": [], "avoidedClosures": [],
  "sources": { "agent": "gateway", "signals": "stub" } }
```

`status` diz o que a tela faz: `need_origin` (mostre o botão de GPS), `need_destination`, `not_found`, `routes`, `unavailable` (tente de novo). `message` é texto puro. Erros: 400 (fora do formato), 413 (texto acima de 500 caracteres ou body acima de 4 KB), 429 (mais de 10 mensagens por minuto por IP ou por `userId`).

A conversa em andamento fica no Upstash (`KV_REST_API_URL`/`KV_REST_API_TOKEN`) por 30 min. Sem Redis, fica na memória da instância, e o chat segue sem memória quando o Redis falha.

Quem responde, em ordem (`AGENT_PROVIDERS`, padrão `bridge,gateway,demo`):

1. `bridge`: CLI no PC do Mateus por túnel (`AGENT_BRIDGE_URL`, `AGENT_BRIDGE_SECRET`); veja [tools/agent-bridge](../../tools/agent-bridge/README.md).
2. `gateway`: `anthropic/claude-haiku-5.5` pelo AI Gateway (troque com `AI_GATEWAY_MODEL`, um ID do catálogo em https://ai-gateway.vercel.sh/v1/models). Na Vercel autentica sozinho; local, com `AI_GATEWAY_API_KEY` ou o `VERCEL_OIDC_TOKEN` do `vercel env pull`. O Gateway exige cartão cadastrado no time da Vercel, mesmo para o crédito grátis; sem ele, toda chamada falha e o chat cai no demo. Acima de 300 chamadas por hora, pula para o demo.
3. `demo`: regras e o dicionário de lugares, sem modelo. Nunca falha.

Lugares: primeiro o dicionário (`src/lib/chat/places.ts`, pontos do GTFS mais bairros e lugares conhecidos); se não achar, a coordenada do modelo, só dentro do município do Rio. A resposta sempre começa dizendo de onde para onde entendeu.
