# WhatsApp via WAHA: setup só com o celular

Guia para ligar o bot de WhatsApp do app (`https://hackathon-builders-day-delta.vercel.app`) usando só o navegador do celular e o WhatsApp. O WAHA recebe as mensagens, chama `POST /api/channels/whatsapp/webhook` no Vercel, e o app responde via `POST /api/sendText` do WAHA com o header `X-Api-Key`.

## Como o app responde

O webhook chama `handleChatMessage` (o mesmo do `POST /api/chat`, contrato `ChatRequest`/`ChatResponse` em `apps/web/src/domain/types.ts`) com `channel: "whatsapp"` e o chat id do remetente (ex.: `5521999999999@c.us`) como `userId`. A conversa em andamento (origem ou destino que faltava) fica no Upstash pela chave `whatsapp:<chatId>`, então funciona em qualquer instância da Vercel.

- **Texto:** vai como `text` (cortado em 500 caracteres).
- **Pin de localização:** vira `location` e serve de origem ("Sua localização"). Pode mandar antes ou depois do destino.
- **Áudio (nota de voz ou arquivo):** baixado do WAHA (`/api/files/`, limite de 5 MB), transcrito pelo Gemini (requer `GOOGLE_GENERATIVE_AI_API_KEY`) e encaminhado ao mesmo fluxo de texto (inclusive `avisar`/`parar`). A resposta ecoa o que foi entendido com aviso de transcrição por serviço externo; se a transcrição falhar ou não estiver configurada, o bot pede para escrever. A transcrição não é gravada em logs.
- **Foto, vídeo, figurinha:** resposta educada dizendo que entende texto, áudio e localização.
- **Grupos, status, canais e mensagens do próprio bot:** ignorados.
- **Resposta:** cada `status` vira texto de WhatsApp. Em `routes`, as 3 rotas ranqueadas (a mesma rota que ganha duas categorias aparece uma vez) com tempo, tarifa e motivos, os bloqueios desviados, o aviso `Simulado` quando os sinais são de exemplo (`sources.signals === "stub"`), o link do mapa interativo (`/?from=...&to=...&fromName=...&toName=...`) e uma linha oferecendo os alertas (`avisar`/`parar`). Em `need_origin`, uma dica de como mandar o pin; em `not_found`, um exemplo de pedido.
- **Reentrega do WAHA:** o id da mensagem é gravado no Upstash com `SET whatsapp:msg:<id> 1 EX 86400 NX`; a mesma mensagem não é respondida duas vezes, nem por instâncias diferentes. Sem `KV_REST_API_URL`/`KV_REST_API_TOKEN`, ou se o Redis falhar, a checagem cai para a memória da instância (no pior caso responde duas vezes; nunca deixa de responder).
- **Alertas proativos só com opt-in:** pedir rota não inscreve ninguém. O passageiro manda `avisar` (sozinho na mensagem; aceita maiúsculas, `/avisar` e `avisar!`) e o `chatId` entra no conjunto `whatsapp:subscribers` no Upstash Redis (com fallback em memória); `parar` tira. Uma frase que só contém a palavra ("pode me avisar quando...") segue para o roteamento. No `?dryRun=1` o bot responde a confirmação mas não grava nada. Se o Redis falhar no `parar`, o bot pede para tentar de novo em vez de confirmar. Quando o gestor aprova/ajusta um evento em `POST /api/events/[id]/decision` (ou chama `POST /api/channels/whatsapp/alerts` sem `chatIds`), o alerta vai para a união de `WAHA_ALERT_CHAT_IDS` + `whatsapp:subscribers`, em background (`after()`), sem bloquear a decisão se o WAHA falhar. Evento detectado no replay do GPS chega com o título prefixado por `[Replay AAAA-MM-DD]`.
- **Limite:** 10 mensagens por minuto por passageiro (o mesmo `allowRequest` do `/api/chat`). Acima disso o bot não responde, para não entrar em loop com outro robô. No dry run, que é público, também vale 10 por minuto por IP e a resposta é `429`.
- **Dry run (`?dryRun=1`):** não chama o WAHA nem confere HMAC; devolve no corpo `replies` (o texto que iria para o WhatsApp) e `chat` (`status` e `sources`). Repetir o mesmo evento responde de novo.

Fatos conferidos nas docs oficiais em 28/11/2026. Itens marcados com **(não verificado)** não foram confirmados em fonte primária.

## 0. Antes de começar

- Use um **número dedicado**, nunca o pessoal. O WAHA é um cliente não oficial e o número pode ser banido. Opções: WhatsApp Business no mesmo celular com um segundo chip/eSIM, ou o celular reserva de alguém do time.
- Gere 2 segredos longos (ex.: num gerenciador de senhas): `API_KEY` e `HMAC_KEY`. Anote também um usuário/senha para o painel.
- Desde a versão 2026.6.1 o WAHA Plus foi incorporado ao Core: a imagem gratuita `devlikeapro/waha` tem todos os recursos, sem limite de sessões.

## 1. Escolha onde hospedar

| Host | Grátis em 2026 | Dorme? | Disco persistente | Pelo celular |
|---|---|---|---|---|
| **Railway (trial)** | US$ 5 por 30 dias, sem cartão | Não, no trial | Sim (volume) | Sim: imagem Docker, variáveis e domínio no painel web |
| Render (free) | 750 h/mês, 512 MB | Sim, após 15 min sem tráfego de entrada; ~1 min para acordar | Não | Sim: "Existing Image" |
| Koyeb (free) | 1 instância, 512 MB | Sim, após 1 h sem tráfego | Não (sem volumes no free) | Sim |
| Fly.io | US$ 1 sem cartão; US$ 5/mês com cartão | Configurável | Sim | Ruim: deploy é pela CLI `flyctl` |

**Recomendado: Railway (trial).** Não dorme, tem 1 GB de RAM e volume para guardar a sessão do WhatsApp. **Fallback: Render free** com um ping a cada 10 min.

Por que dormir é grave: a conexão com o WhatsApp é de saída e não conta como tráfego. Se o host dormir, as mensagens não chegam ao webhook. Se o container reiniciar sem sessão persistida, o WhatsApp desloga e você precisa parear de novo.

## 2. Suba o WAHA no Railway

1. Entre em railway.com pelo celular e faça login **com o GitHub**. Sem conta GitHub verificada o trial fica "Limited", com saída de rede restrita, e o WAHA pode não alcançar o WhatsApp.
2. Toque em **New Project** e escolha a opção de imagem Docker. Digite `devlikeapro/waha`.
3. Abra o serviço, vá em **Variables** e adicione as variáveis da seção 3.
4. Vá em **Settings → Networking → Public Networking → Generate Domain**. Se pedir porta, use `3000`. Copie a URL (ex.: `https://waha-production-xxxx.up.railway.app`).
5. Crie um **Volume** no projeto (botão **New** ou segure o dedo no canvas), ligue ao serviço do WAHA e use mount path `/app/.sessions`.
6. Aplique as mudanças em staging (**Deploy**) e espere o status ficar ativo.
7. Abra `https://<sua-url>/dashboard` e entre com o usuário/senha do painel.

Dica: se algum botão sumir na tela pequena, ative "Versão para computador" no navegador.

### Fallback: Render free

1. Em render.com: **New → Web Service → Existing Image**, imagem `docker.io/devlikeapro/waha:latest`, plano **Free**.
2. Adicione as variáveis da seção 3. Não existe volume no free: troque `WAHA_LOCAL_STORE_BASE_DIR` por `WHATSAPP_SESSIONS_POSTGRESQL_URL` apontando para um Postgres grátis (Render Postgres expira em 30 dias; Neon também serve). O usuário do banco precisa poder criar databases, porque o WAHA cria um por sessão. **(não verificado se o plano grátis do Neon/Render permite)**
3. Crie um ping em cron-job.org a cada 10 min para `https://<sua-url>/ping`, para o serviço não dormir. **(endpoint `/ping` não verificado; qualquer URL pública do WAHA serve)**
4. Saiba que o Render pode reiniciar instâncias free a qualquer hora. Sem Postgres, isso exige parear de novo.

## 3. Variáveis do WAHA

| Variável | Valor |
|---|---|
| `WAHA_API_KEY` | `API_KEY` em texto puro (o WAHA também aceita `sha512:<hash>`, mas o Vercel precisa do texto puro) |
| `WAHA_DASHBOARD_USERNAME` / `WAHA_DASHBOARD_PASSWORD` | usuário/senha do painel (padrão inseguro: `waha`/`waha`) |
| `WHATSAPP_SWAGGER_USERNAME` / `WHATSAPP_SWAGGER_PASSWORD` | mesmo usuário/senha, protege o Swagger |
| `WHATSAPP_DEFAULT_ENGINE` | `GOWS` |
| `WHATSAPP_HOOK_URL` | `https://hackathon-builders-day-delta.vercel.app/api/channels/whatsapp/webhook` |
| `WHATSAPP_HOOK_EVENTS` | `message` |
| `WHATSAPP_HOOK_HMAC_KEY` | `HMAC_KEY` |
| `WHATSAPP_START_SESSION` | `default` |
| `WHATSAPP_RESTART_ALL_SESSIONS` | `True` |
| `WAHA_LOCAL_STORE_BASE_DIR` | `/app/.sessions` (só com volume) |
| `PORT` e `WHATSAPP_API_PORT` | `3000` |

**Por que GOWS:** GOWS e NOWEB não rodam navegador e gastam bem menos memória que o WEBJS (Chromium), o que importa em instâncias de 512 MB a 1 GB. A doc do WAHA chama o GOWS (Go) de substituto futuro do NOWEB. Se o GOWS falhar, troque para `NOWEB` sem mudar mais nada.

## 4. Pareie o WhatsApp pelo número (sem QR)

O celular não consegue escanear um QR mostrado na própria tela. Use o **código de pareamento**: `POST /api/{session}/auth/request-code`, body `{"phoneNumber": "5521999999999"}`, resposta `{"code": "ABCD-ABCD"}`. Funciona em GOWS, NOWEB, WEBJS e WPP.

1. No painel (`/dashboard`), confirme que a sessão `default` está em `SCAN_QR_CODE`. Se estiver `STOPPED`, toque em Start.
2. Abra o Swagger em `https://<sua-url>/` (raiz). Toque em **Authorize** e cole a `API_KEY` no campo `X-Api-Key`.
3. Ache `POST /api/{session}/auth/request-code`, toque em **Try it out**, preencha `session` = `default` e o body com o número do bot só com dígitos, com DDI e DDD.
4. Toque em **Execute** e copie o `code` da resposta.
5. No WhatsApp do número do bot: **Configurações → Dispositivos conectados → Conectar dispositivo → Conectar com número de telefone**. Digite o código.
6. Volte ao painel e espere a sessão ficar `WORKING`.

O painel pode ter um botão próprio para o código **(não verificado)**. A doc avisa que o código de pareamento nem sempre funciona; não defina nome de dispositivo customizado, que faz o pareamento por código falhar.

**Fallback por QR:** abra `/dashboard` (ou `GET /api/default/auth/qr`) num **segundo aparelho** (celular, tablet ou notebook de alguém) e escaneie com o celular do bot. O primeiro QR vale 60 s, os seguintes 20 s, até 6 tentativas; depois a sessão vai para `FAILED` e você precisa dar Restart.

## 5. Variáveis no Vercel

No vercel.com pelo celular: **Project → Settings → Environment Variables**, ambiente Production.

| Variável | Valor |
|---|---|
| `WAHA_BASE_URL` | URL pública do WAHA, **sem barra no final** |
| `WAHA_API_KEY` | mesma `API_KEY` em texto puro |
| `WAHA_SESSION` | `default` |
| `WAHA_WEBHOOK_HMAC_KEY` | mesma `HMAC_KEY` do `WHATSAPP_HOOK_HMAC_KEY` |
| `WAHA_ALERT_CHAT_IDS` | chats que recebem alertas, separados por vírgula (ex.: `5521999999999@c.us`) |
| `ALERTS_TOKEN` | segredo exigido para enviar alertas reais e limpar inscritos (o `GESTOR_TOKEN` também vale) |
| `PUBLIC_APP_URL` | opcional; padrão `https://hackathon-builders-day-delta.vercel.app` |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | já criadas pela integração Upstash; o webhook usa para a conversa, o limite e o dedupe |

Depois vá em **Deployments**, abra o último deploy e toque em **Redeploy**. Variável nova só vale depois do redeploy.

## 6. Verifique

1. Abra `https://hackathon-builders-day-delta.vercel.app/api/channels/whatsapp/webhook` no navegador. A resposta mostra se o WAHA está configurado, se o HMAC é exigido e se o dedupe usa `redis` ou `memory`.
2. De outro número, mande para o bot: `de Copacabana para o Maracanã`. A resposta deve chegar em segundos.
3. Teste sem WhatsApp (dry-run, não envia nada):

```bash
curl -X POST 'https://hackathon-builders-day-delta.vercel.app/api/channels/whatsapp/webhook?dryRun=1' \
  -H 'Content-Type: application/json' \
  -d '{"event":"message","session":"default","payload":{"id":"test","from":"5521999999999@c.us","fromMe":false,"body":"de Copacabana para o Maracanã"}}'
```

4. Alerta proativo (tire o `?dryRun=1` para enviar de verdade; aí o token é obrigatório):

```bash
curl -X POST 'https://hackathon-builders-day-delta.vercel.app/api/channels/whatsapp/alerts?dryRun=1' \
  -H 'Authorization: Bearer <ALERTS_TOKEN>' -H 'Content-Type: application/json' \
  -d '{"title":"Interdição","message":"Av. Brasil fechada sentido Centro"}'
```

5. Limpar todos os inscritos (ex.: os gravados antes do opt-in; não tem dry run):

```bash
curl -X DELETE 'https://hackathon-builders-day-delta.vercel.app/api/channels/whatsapp/alerts' \
  -H 'Authorization: Bearer <ALERTS_TOKEN ou GESTOR_TOKEN>'
# {"cleared":true}
```

Sem terminal no celular, cole esses requests num cliente HTTP web como hoppscotch.io **(não testado no celular; se der erro de CORS, ative o proxy do Hoppscotch)**, ou peça a alguém do time com notebook.

## 7. Problemas comuns

- **Sessão em `SCAN_QR_CODE` ou `FAILED` depois de reiniciar:** a sessão não foi persistida. Confira o volume em `/app/.sessions` (ou o Postgres) e `WHATSAPP_RESTART_ALL_SESSIONS=True`. Tente Restart; se não resolver, Logout, Start e pareie de novo (seção 4).
- **Webhook responde 401:** HMAC diferente. `WHATSAPP_HOOK_HMAC_KEY` (WAHA) e `WAHA_WEBHOOK_HMAC_KEY` (Vercel) precisam ser idênticos, sem espaço sobrando. O WAHA assina o body cru com SHA-512 no header `X-Webhook-Hmac`. Depois de corrigir, faça Redeploy no Vercel.
- **Bot não responde:** veja os logs do WAHA (Railway: aba Deployments → View logs) para saber se o webhook saiu; depois veja Vercel → Logs para saber se chegou. Confira `WAHA_BASE_URL` sem barra final e se a `API_KEY` bate dos dois lados (erro 401 no `sendText`).
- **Alerta não chega / nono dígito:** números antigos do Brasil às vezes aparecem sem o 9 no chat id. Não monte o id à mão: copie o `from` que aparece no log de uma mensagem recebida (pode vir como `@c.us` ou `@lid` **(não verificado com GOWS)**) e use esse valor em `WAHA_ALERT_CHAT_IDS`.
- **Host dormiu:** no Render/Koyeb, mensagens enviadas enquanto o serviço dorme não viram webhook. Mantenha o ping ou use o Railway.

## Fontes

- WAHA: [sessões e pairing code](https://waha.devlike.pro/docs/how-to/sessions/), [engines](https://waha.devlike.pro/docs/how-to/engines/), [configuração](https://waha.devlike.pro/docs/how-to/config/), [storages](https://waha.devlike.pro/docs/how-to/storages/), [eventos e HMAC](https://waha.devlike.pro/docs/how-to/events/), [Plus no Core](https://waha.devlike.pro/docs/how-to/waha-plus/)
- Hosts: [Railway trial/free](https://docs.railway.com/reference/pricing/free-trial), [Railway serviços](https://docs.railway.com/guides/services), [Railway domínio](https://docs.railway.com/guides/public-networking), [Render free](https://render.com/docs/free), [Render imagem pronta](https://render.com/docs/deploying-an-image), [Koyeb instâncias](https://www.koyeb.com/docs/reference/instances), [Fly preços](https://docs.fly.io/about/pricing)
