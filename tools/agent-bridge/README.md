# Ponte do agente

Servidor local que deixa o `/api/chat` usar o CLI do Claude (Haiku) no PC do Mateus. Se a ponte cair, o chat segue pelo AI Gateway e, se ele também cair, pelo modo demo. O deploy não depende dela.

## Rodar

```sh
openssl rand -hex 32 > ~/.agent-bridge-secret && chmod 600 ~/.agent-bridge-secret
AGENT_BRIDGE_SECRET="$(cat ~/.agent-bridge-secret)" node tools/agent-bridge/server.mjs
ngrok http --url=<seu-domínio-ngrok> 8787
```

Na Vercel (Production), defina `AGENT_BRIDGE_URL=https://<seu-domínio-ngrok>` e `AGENT_BRIDGE_SECRET` com o mesmo valor, depois faça um redeploy. Para testar local sem túnel, use `AGENT_BRIDGE_URL=http://127.0.0.1:8787` no `apps/web/.env.local`.

| Variável | Padrão | |
|---|---|---|
| `AGENT_BRIDGE_SECRET` | obrigatória | 32+ caracteres; o `/api/chat` manda no header `x-bridge-secret`. |
| `AGENT_BRIDGE_PORT` | `8787` | |
| `AGENT_BRIDGE_MODEL` | `claude-haiku-5-5` | |
| `AGENT_BRIDGE_CLI` | `claude` | Só CLIs com configuração segura em `CLIS`, no `server.mjs`. |

Tempos medidos em 28/11 com Haiku: extrair de 3,7 a 4,1 s, explicar de 5,7 a 6,5 s. O `/api/chat` espera 20 s por passo (`AGENT_BRIDGE_TIMEOUT_MS`).

## Segurança

- Escuta só em `127.0.0.1`. O túnel é o único caminho de fora.
- Recusa pedido sem o segredo certo (comparação em tempo constante), body acima de 16 KB, `step` fora de `extract`/`explain` e mais de 2 chamadas ao mesmo tempo.
- O CLI roda sem ferramentas (`--tools ""`), sem MCP (`--strict-mcp-config`), sem as configurações e hooks do usuário (`--setting-sources project`), numa pasta temporária vazia e nunca em modo bypass. Testado em 28/11: pedido para ler `/etc/hostname` e `~/.ssh` respondeu que a única ferramenta disponível é a de saída estruturada.
- O texto do passageiro vai pelo stdin, com `spawn` sem shell.
- O log mostra só o passo e o tempo, nunca o texto nem o segredo.
- Quem tem o segredo escolhe o prompt de sistema: o segredo dá acesso a gerar texto com a sua conta do Claude, nada além disso.

## Remover depois da hackathon

1. Apague `tools/agent-bridge/`, `apps/web/src/lib/chat/agent/bridge.ts`, `apps/web/src/lib/chat/agent/bridge-health.ts`, `apps/web/src/lib/chat/agent/bridge-health.test.ts`, `apps/web/src/app/api/bridge/health/`, `apps/web/src/app/api/bridge/hello/`, `apps/web/src/app/bridge-check.tsx`, tire o `<BridgeCheckButton />` de `apps/web/src/app/page.tsx` e tire o ramo `bridge` de `createAgentLinks` em `apps/web/src/lib/chat/agent/chain.ts`.
2. Apague `AGENT_BRIDGE_URL` e `AGENT_BRIDGE_SECRET` na Vercel e faça um redeploy.
3. Desligue o túnel e libere o domínio no painel do ngrok.
