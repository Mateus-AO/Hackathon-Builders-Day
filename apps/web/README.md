# apps/web

App Next.js (App Router, TypeScript): interface do passageiro e API.

## No ar

https://hackathon-builders-day-delta.vercel.app. O endereço antigo, `hackathon-builders-day.vercel.app`, ficou no projeto da conta antiga e mostra uma versão congelada: não use.

O projeto Vercel `hackathon-builders-day` (Root Directory `apps/web`) fica na conta do Fraga (`fraga5`) desde que a conta antiga bateu o limite de deploys do dia. A integração com o GitHub ainda não está ligada, então merge na `main` não publica sozinho: o dono da conta publica pela CLI a partir da raiz do repo, num checkout do `main` atualizado:

```sh
vercel link --project hackathon-builders-day --scope fraga5
vercel deploy --prod --scope fraga5
```

Variáveis de ambiente (`TRANSIT_SIGNAL_URL`, WAHA, `GESTOR_TOKEN` etc.) se configuram em Settings → Environment Variables do projeto e valem a partir do deploy seguinte. O Upstash da integração do Marketplace é o banco `hbd-redis`, criado vazio na troca de conta.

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

`status` diz o que a tela faz: `need_origin` (mostre o botão de GPS), `need_destination`, `not_found`, `routes`, `arrivals`, `unavailable` (tente de novo). `message` é texto puro.

## Previsão de chegada

`src/lib/arrivals/data/arrivals-snapshot.json` guarda as previsões do modelo do Theo (`apps/model`) por parada e linha, em segundos depois de sábado 03/01 às 11h10. O deploy não tem GPS ao vivo, então toda resposta que usa o snapshot diz `Simulado`. Para regenerar, rode `scripts/build-arrivals-snapshot.py` com o `pedidos-de-previsao.csv` oficial e `apps/model/previsoes-caso-principal.csv`.

- Chat: "quando chega o 006 no ponto Joaquim Murtinho?" ou "quando passa ônibus aqui?" com localização responde `status: "arrivals"` sem chamar o agente.
- Roteamento: a espera em cada embarque é a próxima chegada prevista depois do instante em que o passageiro chega à parada. Sem previsão, vale meia frequência do GTFS, sem o teto antigo de 8 min. A rota mostra `Próximo <linha> passa em N min` nos `reasons`. Erros: 400 (fora do formato), 413 (texto acima de 500 caracteres ou body acima de 4 KB), 429 (mais de 10 mensagens por minuto por IP ou por `userId`).

A conversa em andamento fica no Upstash (`KV_REST_API_URL`/`KV_REST_API_TOKEN`) por 30 min. Sem Redis, fica na memória da instância, e o chat segue sem memória quando o Redis falha.

Quem responde, em ordem (`AGENT_PROVIDERS`, padrão `bridge,gateway,demo`):

1. `bridge`: CLI no PC do Mateus por túnel (`AGENT_BRIDGE_URL`, `AGENT_BRIDGE_SECRET`); veja [tools/agent-bridge](../../tools/agent-bridge/README.md).
2. `gateway`: fallback em nuvem pelo AI SDK. Com `GOOGLE_GENERATIVE_AI_API_KEY`, chama direto o Google AI Studio com `gemini-4-neon` (`thinkingLevel: "low"`, troque com `GOOGLE_MODEL`), sem passar pelo AI Gateway da Vercel. Sem a chave do Google, usa `anthropic/claude-haiku-5.5` pelo AI Gateway (`AI_GATEWAY_MODEL`, autenticando por OIDC na Vercel ou `AI_GATEWAY_API_KEY` local). Acima de 300 chamadas por hora, pula para o demo.
3. `demo`: regras e o dicionário de lugares, sem modelo. Nunca falha.

Lugares: primeiro o dicionário (`src/lib/chat/places.ts`, pontos do GTFS mais bairros e lugares conhecidos); se não achar, a coordenada do modelo, só dentro do município do Rio. A resposta sempre começa dizendo de onde para onde entendeu.

## Eventos e triagem (Gestor Público)

Fluxo: uma regra detecta (ou o operador cadastra), a IA tria, um humano decide, e o aviso aprovado aparece em `/api/alerts`. Tipos `TransitEvent`, `EventTriage`, `EventDecision` e `EventRecord` (os três juntos; `decision` só depois da decisão) em [`src/domain/types.ts`](src/domain/types.ts).

```
GET  /api/events                 200 { "events": EventRecord[], "replay": { "lines", "from", "to", "defaultAt" } }
POST /api/events                 201 { "record": EventRecord }                       400   401
POST /api/events/detect          200 { "replay": true, "simulatedAt", "source", "events": EventRecord[] }   400   401
POST /api/events/{id}/decision   200 { "record": EventRecord }                       400   401   404   409
GET  /api/events/eventos.csv     200 text/csv
GET  /api/events/decisoes.csv    200 text/csv
GET  /api/alerts                 200 { "alerts": [...] }
```

Os `POST` exigem `Authorization: Bearer $GESTOR_TOKEN`, com a mesma regra das interdições (sem a variável, liberado só fora do deploy). Os `GET` são abertos. Erros vêm como `{ "error": "..." }`; falha ao ler ou gravar dá 503. Eventos ficam no mesmo Upstash das interdições; sem ele, na memória da instância (no `npm run dev`, a primeira chamada a uma rota pode recompilar e zerar essa memória: se der 404 num evento recém-criado, crie de novo).

```sh
BASE=http://localhost:3000   # ou https://hackathon-builders-day-delta.vercel.app
AUTH="Authorization: Bearer $GESTOR_TOKEN"

# 1. detectar no replay (corpo opcional; padrão: linha 483 às 11:10)
curl -X POST $BASE/api/events/detect -H "$AUTH" -H 'content-type: application/json' \
  -d '{"line":"483","at":"2026-11-21T11:10:00-03:00"}'

# 2. cadastrar à mão
curl -X POST $BASE/api/events -H "$AUTH" -H 'content-type: application/json' \
  -d '{"kind":"interdicao","line":"483","description":"Rua do Riachuelo interditada","location":{"lat":-22.9139,"lng":-43.185}}'

# 3. listar e decidir (EVENT_ID é um event.id da lista)
curl $BASE/api/events
curl -X POST $BASE/api/events/$EVENT_ID/decision -H "$AUTH" -H 'content-type: application/json' \
  -d '{"verdict":"ajustou","operator":"Ana","text":"Linha 483 com desvio no Centro","closure":{"radiusMeters":150,"modes":["bus"],"location":{"lat":-22.9139,"lng":-43.185}}}'

# 4. avisos publicados e CSVs
curl $BASE/api/alerts
curl -OJ $BASE/api/events/eventos.csv
curl -OJ $BASE/api/events/decisoes.csv
```

### Corpos e respostas

- `GET /api/events`: mais novos primeiro (`detectedAt`).
- `POST /api/events`: `kind` (`atraso`, `viagem_nao_saiu`, `desvio`, `comboio`, `buraco`, `interdicao`) e `description` (até 300 caracteres) obrigatórios. Opcionais: `line` (até 20), `evidence` (até 300; padrão `Relato do operador`), `vehicleId` (até 20), `stopId` (até 40), `location` `{lat,lng}`. Entra já triado, com `detector: "manual"`, `confidence: 1` e `detectedAt` na hora real.
- `POST /api/events/detect`: `line` (`"483"` ou `"557"`) e `at` (ISO 8601 com fuso) entre `2026-11-21T10:20:00-03:00` e `11:30:00-03:00`; fora disso, 400. Devolve até 6 eventos, o mais confiante primeiro. Repetir a mesma linha e instante devolve os registros já salvos, sem triar de novo; outro instante gera ids novos.
- `POST /api/events/{id}/decision`: `verdict` (`aceitou`, `ajustou`, `rejeitou`) e `operator` (até 60) obrigatórios; `text` (até 240). `closure` opcional cria uma interdição: `radiusMeters` (até 5000) e `modes` (`bus`, `metro`, `vlt`, `walk`) obrigatórios, `location` (padrão: a do evento) e `endsAt`. O `reason` da interdição é o aviso (cortado em 200) e o id volta em `decision.closureId`. 400 também quando `ajustou` vem sem `text`, quando há `closure` sem aviso publicado ou sem local; 404 evento inexistente; 409 já decidido.

O que vira aviso (`decision.finalText`; vazio = nada publicado):

| `verdict` | IA disse `avisar` | IA disse `nao_avisar` |
|---|---|---|
| `aceitou` | `suggestedText` (ou a descrição) | nada |
| `ajustou` | `text` | `text` |
| `rejeitou` | nada | `text` (ou a descrição) |

- `GET /api/alerts`: só decisões com aviso, mais novas primeiro: `{ eventId, line, kind, text, publishedAt, replayAt?, location? }`. `replayAt` vem nos eventos do detector.
- CSVs, nos formatos `modelo-eventos.csv` e `modelo-decisoes.csv` da Trilha 1. `eventos.csv`: `id_evento,detectado_em,tipo,servico,id_veiculo,stop_id,descricao,evidencia,confianca,modelo_detector`. `decisoes.csv` (só eventos decididos): `id_evento,avaliado_em,modelo_triagem,confianca_triagem,recomendacao,texto_sugerido,justificativa,decisao_humana,operador,decidido_em,texto_final`.

### É replay, a tela precisa dizer

A detecção roda sobre GPS gravado de sábado, 21/11/2026, não sobre dados ao vivo. A interface **tem de mostrar o horário simulado** (`simulatedAt`, `replayAt` e `event.detectedAt` quando `detector` não é `manual`) e a fonte: **SMTR, Prefeitura do Rio de Janeiro**. `publishedAt`, `evaluatedAt` e `decidedAt` são hora real. Os horários em `evidence` e `detectedAt` estão em UTC (`Z`); converta para o Rio ao exibir.

### Detector (`regras-gps-v1`)

Só usa registros com GPS e recebimento anteriores a `at`, dos últimos 90 min. No máximo um candidato por tipo e sentido.

| Tipo | Regra | Confiança |
|---|---|---|
| `comboio` | dois veículos passam no mesmo ponto com menos de 120 s, nos últimos 10 min | 0,55 a 0,95 |
| `buraco` | há 10 min ou mais, e mais que o dobro da mediana, sem passagem no ponto (mínimo 3 intervalos anteriores) | até 0,9 |
| `atraso` | veículo parado (raio de 100 m) por 5 min ou mais, no traçado, a mais de 500 m das pontas | até 0,85 |
| `desvio` | veículo a mais de 300 m do traçado por 5 min ou mais | 0,55 |

Limites: são candidatos, não fatos confirmados. Passagens são interpoladas do GPS (ignoram os dois pontos de cada ponta, leituras a mais de 60 m do traçado e lacunas acima de 90 s). `atraso` e `desvio` pedem ao menos 8 registros nos últimos 7 min e o último há no máximo 2 min. **Não detecta `viagem_nao_saiu`**, porque o GTFS da maioria das linhas é por frequência; esse tipo, como `interdicao`, entra por cadastro manual.

### Triagem

Um lote por chamada, 20 s por tentativa: primeiro a ponte (`AGENT_BRIDGE_URL`/`AGENT_BRIDGE_SECRET`, gravado como `claude-haiku-5-5`), depois o provedor em nuvem (`GOOGLE_GENERATIVE_AI_API_KEY` com `gemini-4-neon` thinking `low`, ou o AI Gateway via `AI_GATEWAY_MODEL`). `AGENT_PROVIDERS` não vale aqui. Se nenhum responder, ou o modelo omitir um evento, entra a regra, e `triage.model` fica `regra-triagem-v1`: `avisar` para `interdicao`, ou para confiança de 0,7 ou mais que não seja `comboio`; `confidence` é a do detector. A tela deve mostrar esse nome e não chamar a regra de IA.

### Regenerar o replay

Precisa da pasta [`mobilidade/`](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade) do repositório do evento (usa `exemplos/linha-N/gps.jsonl.gz` e `referencias/gtfs_schedule.zip`). Só biblioteca padrão do Python.

```sh
cd apps/web
for linha in 483 557; do
  python3 scripts/build-replay.py <caminho>/mobilidade $linha src/lib/events/data/replay-$linha.json
done
```

Linha nova ou outra janela: ajuste também [`src/lib/events/replay.ts`](src/lib/events/replay.ts) e a mensagem de erro de `detect/route.ts`.
