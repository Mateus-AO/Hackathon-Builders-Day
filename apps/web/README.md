# apps/web

App Next.js (App Router, TypeScript): interface do passageiro e API.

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

`getSignals` aceita um lote de trechos; chame uma vez por consulta, não uma vez por aresta.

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

`riskScore` (0 a 1) e `delaySeconds` são opcionais. Trecho omitido está livre. Erro HTTP, resposta fora do formato ou mais de 1,5 s fazem `getSignals` rejeitar; não há queda para o stub.
