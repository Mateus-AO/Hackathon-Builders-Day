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

`getSignals` aceita um lote de trechos; não chame uma vez por aresta. O stub aguenta o grafo inteiro, mas um serviço remoto tem 1,5 s para responder: mande só os trechos candidatos (calcule as rotas, consulte, descarte os bloqueados e recalcule).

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

`riskScore` (0 a 1) e `delaySeconds` são opcionais (ausentes ou `null`). Trecho omitido está livre. Erro HTTP, resposta fora do formato ou mais de 1,5 s fazem `getSignals` rejeitar; não há queda para o stub.
