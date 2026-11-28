# koé

Aplicação web e canal de WhatsApp para rotas multimodais no Rio de Janeiro (ônibus, metrô e VLT) integrados ao monitoramento de frota da Prefeitura do Rio.

**Deploy no ar:** [https://hackathon-builders-day.vercel.app](https://hackathon-builders-day.vercel.app) (sem login para o passageiro, funciona no celular e no computador).

## Identificação

- **Nome do time:** _a definir_
- **Trilha:** Prefeitura do Rio (Trilha 1, Monitor Inteligente da Mobilidade)
- **Integrantes:**
  - Mateus (`@Mateus-AO`): setup Next.js e TypeScript, agente de IA, API, webhook WAHA e deploy (`apps/web/src/app/api`, `apps/web/src/lib/chat`, `apps/web/src/domain`)
  - Theo (`@TheoAmbrosio`): modelo de previsão de chegada dos ônibus, serviço de sinais e CSVs da Trilha 1 (`apps/model`)
  - Fraga (Lucas, `@fragadmsc`): grafo GTFS em memória, motor de rotas, interdições e canal WhatsApp (`apps/web/src/lib/routing`, `apps/web/src/signals`, `apps/web/src/lib/channels/whatsapp`)
  - Ryan (`@ry4n-felinto`): interface web do koé, design, pitch e documentação (`apps/web/src/app/koe`)

## Problema

Cerca de 3 milhões de passageiros usam o transporte municipal do Rio de Janeiro todos os dias sem informação confiável em tempo real sobre quando o próximo ônibus chega ou quais trechos têm risco, atraso ou interdição. Do lado público, a Secretaria Municipal de Transportes (SMTR) possui o planejado (GTFS estático) e o realizado (GPS da frota), mas não cruza essas duas bases enquanto o serviço roda.

Hoje o passageiro depende de aplicativos genéricos de mapa que não removem interdições operacionais locais nem ponderam risco por trecho, e só descobre o problema no ponto. A operação pública, por sua vez, apura atrasos, desvios e viagens não realizadas horas depois ou no dia seguinte. Isso custa tempo diário a milhões de pessoas, quebra baldeações e retira da Prefeitura a janela de ação para avisar e redirecionar passageiros durante o incidente.

## Resumo da solução

O koé conecta duas frentes no mesmo repositório:

1. **Passageiro (Web e WhatsApp via WAHA):** o usuário escreve o trajeto em português livre. Um agente extrai origem, destino e preferências, consulta um grafo multimodal em memória (ônibus do GTFS da SMTR, MetrôRio e VLT Carioca) ponderado por sinais de atraso, risco e interdições aprovadas, e devolve até três rotas ranqueadas (**Mais rápida**, **Mais barata** e **Mais segura**) com explicação em texto.
2. **Operação e previsão (Trilha 1, Níveis 1 a 3):** `apps/model` gera as previsões de chegada obrigatórias (`previsoes-caso-principal.csv` e `previsoes-caso-adicional.csv`) e serve sinais de atraso e risco ao roteamento via HTTP. Na camada de eventos, um detector determinístico por regras gera candidatos a partir do GPS da SMTR, um modelo de linguagem faz a triagem e um operador humano aprova, ajusta ou rejeita antes de publicar avisos e interdições que desviam as rotas imediatamente.

## Arquitetura e abordagem

O projeto usa um monorepo com duas partes em `apps/` e uma ponte local opcional em `tools/`:

- `apps/web`: aplicação Next.js (App Router, TypeScript) hospedada na Vercel, com a interface do passageiro, o motor de rotas em memória, o agente de chat, o webhook de WhatsApp (WAHA) e a API de eventos, triagem e interdições.
- `apps/model`: scripts Python de previsão de chegada (Nível 1), detecção offline de eventos (Nível 2), triagem interativa (Nível 3) e o serviço FastAPI de sinais (`signal_service.py`), empacotado em `apps/model/Dockerfile` e conectado ao `apps/web` pela variável `TRANSIT_SIGNAL_URL`.
- `tools/agent-bridge`: servidor HTTP local em Node.js que expõe a CLI do Claude sem ferramentas para o `/api/chat` por túnel. O deploy não depende dela.

### Como os agentes atuam no app

1. **Agente do passageiro (`POST /api/chat` e `POST /api/channels/whatsapp/webhook`):** ambos chamam `handleChatMessage` em [`apps/web/src/lib/chat/handle-chat.ts`](apps/web/src/lib/chat/handle-chat.ts). O fluxo tem quatro passos:
   - Extrai origem, destino e preferências do texto livre com esquema validado em Zod (`extractionSchema`).
   - Resolve lugares pelo dicionário do Rio (`apps/web/src/lib/chat/places.ts`, com fallback de coordenada apenas dentro do município). Quando falta origem ou destino, salva o rascunho no Upstash Redis por 30 minutos e pergunta o dado faltante.
   - Chama o motor de rotas (`apps/web/src/lib/routing/engine.ts`) sobre o grafo GTFS em memória (7.485 paradas e 935 padrões de ônibus da SMTR somados a MetrôRio L1, L2 e L4 e VLT L1, L2 e L3). O motor consulta `TransitSignalProvider` em até 4 rodadas para remover trechos bloqueados por interdições e recalcular rotas considerando atraso e risco.
   - Redige uma explicação curta em português a partir das rotas calculadas e das interdições evitadas.
2. **Fontes de resposta do `/api/chat` (`AgentChain` em [`apps/web/src/lib/chat/agent/chain.ts`](apps/web/src/lib/chat/agent/chain.ts)):** a cadeia segue a ordem de `AGENT_PROVIDERS` (padrão `bridge,gateway,demo`) e informa no campo `sources.agent` qual camada respondeu:
   - `bridge`: chama a ponte CLI local (`tools/agent-bridge/server.mjs`) rodando `claude-haiku-5-5` sem ferramentas (`--tools ""`, `--strict-mcp-config`), com timeout de 20 s (`AGENT_BRIDGE_TIMEOUT_MS`), configurada por `AGENT_BRIDGE_URL` e `AGENT_BRIDGE_SECRET`.
   - `gateway`: plano B na nuvem via Vercel AI SDK, com timeout de 10 s e teto de 300 chamadas por hora. Com `GOOGLE_GENERATIVE_AI_API_KEY`, chama direto o Google AI Studio com `gemini-4-neon` (`thinkingLevel: "low"`, ajustável por `GOOGLE_MODEL`). Sem essa chave, usa o AI Gateway da Vercel com `anthropic/claude-haiku-5.5` (ajustável por `AI_GATEWAY_MODEL`).
   - `demo`: regras de expressão regular e template de explicação em [`apps/web/src/lib/chat/agent/demo.ts`](apps/web/src/lib/chat/agent/demo.ts), sem chamada a modelo externo. Garante resposta mesmo sem IA disponível.
3. **Detector de eventos e agente de triagem (Níveis 2 e 3):** na API web ([`apps/web/src/lib/events/`](apps/web/src/lib/events/)), o detector `regras-gps-v1` analisa o replay de GPS da SMTR e gera candidatos (`comboio`, `buraco`, `atraso` e `desvio`), além de aceitar relatos manuais em `POST /api/events` (incluindo `viagem_nao_saiu` e `interdicao`). Um modelo de linguagem separado (`claude-haiku-5-5` pela ponte ou o provedor em nuvem `gemini-4-neon` ou AI Gateway) avalia cada lote em [`apps/web/src/lib/events/triage.ts`](apps/web/src/lib/events/triage.ts), devolvendo confiança própria, recomendação (`avisar` ou `nao_avisar`), texto sugerido e justificativa. Se nenhum modelo responder, entra `regra-triagem-v1` e esse nome fica registrado em `triage.model`. No fluxo offline de `apps/model`, `detector_eventos.py` (`regras-gps-gtfs-v1`) e `triagem_eventos.py` (`claude-sonnet-5-5`) também separam detecção por regras e triagem por modelo de linguagem.

### Onde entra a decisão humana (Gestor Público)

Nenhum candidato detectado ou triado pela IA vira aviso ao passageiro ou interdição automaticamente:

- Na API web, um operador autenticado (`Authorization: Bearer $GESTOR_TOKEN`) registra a decisão em `POST /api/events/{id}/decision` com `verdict` (`aceitou`, `ajustou` ou `rejeitou`), `operator`, `text` opcional e `closure` opcional.
- A decisão fica gravada e sai nos CSVs em `GET /api/events/eventos.csv` e `GET /api/events/decisoes.csv`.
- Quando a decisão gera texto final, o aviso passa a aparecer em `GET /api/alerts` (consumido pela aba **Riscos** do koé), dispara alerta proativo no WhatsApp via WAHA em segundo plano (`after()`) e, se trouxer `closure`, bloqueia os trechos afetados no roteamento em até 1 segundo (via Upstash Redis). O operador também pode gerenciar interdições diretas em `POST /api/closures` e `DELETE /api/closures/{id}`.
- No fluxo offline em `apps/model/triagem_eventos.py`, o comando `revisar --operador "<nome>"` exige um terminal interativo humano para gravar `decisoes.csv`.
- **Estado atual na `main`:** toda a API do Gestor Público está publicada no deploy e a aba **Riscos** exibe avisos e interdições reais, mas ainda não há uma tela web dedicada para o painel do Gestor nesta versão (a operação do Gestor acontece via API autenticada ou via CLI em `apps/model`).

### Como a IA foi usada para construir

O time trabalhou em paralelo com agentes de codificação (Claude Code, Codex e Antigravity) guiados pelo contrato de trabalho em [`AGENTS.md`](AGENTS.md), skills versionadas em `.claude/skills/`, `.agents/skills/` e `.grok/skills/`, e coordenação assíncrona na issue `#1` pelo utilitário [`tools/board`](tools/board). Cada integrante revisou contratos, testes e PRs da própria frente antes do merge na `main`.

## O que veio pronto

### Bibliotecas, infraestrutura e modelos

- **Web (`apps/web/package.json`):** Next.js 16, React 19, TypeScript 5.9, Zod 4, Vercel AI SDK (`ai` e `@ai-sdk/google`), Vitest 5 e Google Fonts (`Inter` e `Inter Tight`).
- **Modelo e sinais (`apps/model`):** Python 3.11+, NumPy, FastAPI, Uvicorn, Shapely e suporte opcional a LightGBM (`modelo_eta.py`).
- **Serviços externos e modelos de IA:** Vercel (hospedagem web), Railway (serviço de sinais e WAHA), Upstash Redis (estado do chat, interdições, eventos e deduplicação do webhook), WAHA (`devlikeapro/waha`), ngrok (túnel da ponte local), Claude Haiku 5.5 e Sonnet 5.5 (Anthropic) e Gemini 4 Neon (Google).

### Scripts de referência e skills de terceiros

- **Scripts oficiais do hackathon** em [`jucmaluco/builders-day-rio/mobilidade`](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade): `chegadas_observadas.py`, `baseline_previsao.py` e `avaliar_previsao.py`, usados como referência de geometria, leitura e avaliação local em `apps/model`.
- **Skills de agentes** versionadas para o time: `mattpocock-skills` 1.3.1 (MIT) e `pstack-claude` 0.9.146 (port do `pstack`, MIT), descritas em [`.agents/skills/THIRD_PARTY-mattpocock.md`](.agents/skills/THIRD_PARTY-mattpocock.md) e [`.agents/skills/THIRD_PARTY-pstack.md`](.agents/skills/THIRD_PARTY-pstack.md).

### Dados que não foram feitos no dia

- **Dados oficiais de transporte, fonte: SMTR, Prefeitura do Rio de Janeiro** (obtidos em [`jucmaluco/builders-day-rio/mobilidade`](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade)): `gtfs_schedule.zip` (base do grafo em [`apps/web/src/lib/routing/data/rio-gtfs-graph.json`](apps/web/src/lib/routing/data/rio-gtfs-graph.json)), histórico de chegadas observadas de 07, 14 e 21/11/2026 (usado no modelo de ETA e em [`apps/model/data/segment_stats.json`](apps/model/data/segment_stats.json)) e arquivos de GPS dos casos principal, adicional e linhas de exemplo (`483` e `557`, usados nos replays em `apps/web/src/lib/events/data/`).
- **MetrôRio e VLT Carioca:** estações, linhas e tarifas de referência cadastradas estaticamente em [`apps/web/src/lib/routing/metro-vlt.ts`](apps/web/src/lib/routing/metro-vlt.ts), porque o GTFS da SMTR cobre ônibus SPPO e BRT.
- **Camadas públicas de risco no serviço de sinais** ([`apps/model/build_risk_layers.py`](apps/model/build_risk_layers.py) e [`apps/model/external_risk.py`](apps/model/external_risk.py)): roubos em coletivo por delegacia do ISP-RJ (12 meses até 10/2026), polígonos de delegacias (Data.Rio e Siurb), suscetibilidade a inundação SGB/CPRM (camada de 14/07/2025) e chuva em tempo real do Alerta Rio (`websempre.rio.rj.gov.br/json/chuvas`).

## Deploy e como testar

**URL pública:** [https://hackathon-builders-day.vercel.app](https://hackathon-builders-day.vercel.app)

### Passo a passo no navegador (fluxo do passageiro)

1. Abra [https://hackathon-builders-day.vercel.app](https://hackathon-builders-day.vercel.app). Não há login.
2. Clique no campo **Para onde você vai?** (`Ex.: quero ir pra Lapa`).
3. Digite `Quero ir pra Lapa saindo de Botafogo` (ou clique no botão de sugestão com esse texto) e envie.
4. Confira o resultado na tela:
   - O koé responde confirmando origem e destino (`De Botafogo para Lapa.`) e compara as opções encontradas.
   - Os cards abaixo exibem as rotas ranqueadas com tempo, tarifa, linhas e motivos (por exemplo, **Mais rápida · Mais segura** via **Metrô L2**, cerca de 21 min e R$ 7,50, e **Mais barata** via ônibus **LECD139**, cerca de 27 min e R$ 5,00), incluindo alertas reais do serviço de sinais (ISP-RJ e mediana histórica da SMTR).
5. Clique em um card para ver o passo a passo por parada e a seção **Por que esta rota**.
6. Abra a aba **Riscos** na barra de navegação para consultar interdições ativas (`GET /api/closures`) e avisos aprovados pelo Gestor (`GET /api/alerts`).

### Passo a passo por API (`curl` contra o deploy público)

1. **Pedir rotas em linguagem natural (`POST /api/chat`):**

```sh
curl -sS -X POST https://hackathon-builders-day.vercel.app/api/chat \
  -H 'content-type: application/json' \
  -d '{"channel":"web","userId":"jurado-1","text":"Quero ir pra Lapa saindo de Botafogo"}'
```

Onde conferir o resultado: o JSON devolve `"status":"routes"`, `message` iniciando com `De Botafogo para Lapa.`, o array `routes` com as categorias `fastest`, `cheapest` e `safest` (com segmentos, tempos, tarifas e `reasons`), e `"sources":{"agent":"bridge","signals":"remote"}`. Caso a ponte CLI local esteja desligada no momento do teste, `sources.agent` muda automaticamente para `"gateway"` ou `"demo"` sem quebrar a resposta.

2. **Testar pedido incompleto com memória de conversa (`need_origin`):**

```sh
curl -sS -X POST https://hackathon-builders-day.vercel.app/api/chat \
  -H 'content-type: application/json' \
  -d '{"channel":"web","userId":"jurado-2","text":"quero ir pra Lapa"}'
```

Onde conferir o resultado: o JSON devolve `"status":"need_origin"` e a mensagem pedindo o bairro, estação ou localização de partida.

3. **Testar o canal WhatsApp sem enviar mensagem real (`dryRun=1`):**

```sh
curl -sS -X POST 'https://hackathon-builders-day.vercel.app/api/channels/whatsapp/webhook?dryRun=1' \
  -H 'content-type: application/json' \
  -d '{"event":"message","session":"default","payload":{"id":"jurado-wa-1","from":"5521999999999@c.us","fromMe":false,"body":"Quero ir pra Lapa saindo de Botafogo"}}'
```

Onde conferir o resultado: o JSON devolve `"handled":true`, `"sent":false`, o texto formatado para WhatsApp em `replies[0]` e `chat.sources`. O diagnóstico de configuração do webhook fica em `GET https://hackathon-builders-day.vercel.app/api/channels/whatsapp/webhook`.

4. **Consultar leitura do fluxo do Gestor Público e CSVs:**

```sh
curl -sS https://hackathon-builders-day.vercel.app/api/events
curl -sS https://hackathon-builders-day.vercel.app/api/alerts
curl -sS https://hackathon-builders-day.vercel.app/api/closures
curl -sS https://hackathon-builders-day.vercel.app/api/events/eventos.csv
curl -sS https://hackathon-builders-day.vercel.app/api/events/decisoes.csv
```

Onde conferir o resultado: `/api/events` retorna os eventos registrados e a janela de replay (`lines: ["483", "557"]`, `2026-11-21T10:20:00-03:00` a `11:30:00-03:00`); `/api/alerts` e `/api/closures` retornam avisos e interdições ativos; os dois endpoints `.csv` retornam os cabeçalhos no formato oficial da Trilha 1. Rotas de escrita do Gestor (`POST /api/events/detect`, `POST /api/events`, `POST /api/events/{id}/decision`, `POST /api/closures`) exigem `Authorization: Bearer $GESTOR_TOKEN` no deploy (documentadas em [`apps/web/README.md`](apps/web/README.md)).

### Declaração sobre dados ao vivo, histórico, replay e simulados

Para atender às regras do evento com transparência, cada parte do deploy usa o seguinte tipo de dado:

- **Ao vivo no deploy:** busca de rotas em `/api/chat` e no webhook WAHA, chuva em tempo real do Alerta Rio no serviço de sinais (`signals: "remote"`), interdições ativas (`GET /api/closures`) e avisos aprovados pelo Gestor na aba **Riscos** (`GET /api/alerts`).
- **Histórico e replay (não é GPS ao vivo da frota):**
  - Detecção de eventos (`POST /api/events/detect`): roda sobre **replay de GPS gravado pela SMTR, Prefeitura do Rio de Janeiro, no sábado 21/11/2026 (10h20 às 11h30 BRT)** para as linhas `483` e `557`. A API retorna `"replay": true` e `simulatedAt`, e qualquer interdição criada a partir de replay recebe o prefixo `[Replay AAAA-MM-DD]`.
  - Atrasos por trecho no serviço de sinais (`apps/model/data/segment_stats.json`): medianas históricas de chegadas observadas da SMTR nos sábados 07, 14 e 21/11/2026 (10h00 às 11h30 BRT).
  - Risco de segurança e alagamento (`apps/model/data/stop_risk_index.json`): índice estático por parada gerado em 28/11/2026 com dados históricos do ISP-RJ (até 10/2026) e SGB/CPRM (14/07/2025).
- **Simulado na interface (marcado com o selo `Simulado` na tela):**
  - Bloco **Perto de você** na tela inicial (`apps/web/src/app/koe/examples.ts`): paradas, linhas e minutos de chegada de exemplo.
  - Rotas iniciais em **Minhas rotas** (incluindo o alerta de alagamento na Praça da Bandeira): exemplos iniciais salvos no navegador; clicar em uma rota dispara uma busca real no `/api/chat`.
  - Tela **Começar viagem** (`apps/web/src/app/koe/viagem.tsx`): simulação acelerada pelas paradas da rota calculada, sem GPS ao vivo.
  - Tela **Ajustes** (`apps/web/src/app/koe/ajustes.tsx`): preferências locais no navegador, ainda não ligadas aos alertas do WhatsApp.
  - Modo de reserva de sinais sem `TRANSIT_SIGNAL_URL` (`sources.signals === "stub"`): 5 zonas fictícias em `apps/web/src/signals/samples.ts` com prefixo `Simulado:` (desativado no deploy atual, que responde com `signals: "remote"`).

## Entregáveis da Trilha 1 no repositório

| Artefato | Arquivo | Observação |
| --- | --- | --- |
| Previsões do caso principal (Nível 1) | [`apps/model/previsoes-caso-principal.csv`](apps/model/previsoes-caso-principal.csv) | 42.480 previsões, modelo v2 heurística no traçado (`--sem-gbm`). Validação local no holdout de 21/11/2026: 79,74% com erro de até 2 min (10.703 pedidos). |
| Previsões do caso adicional (Nível 1) | [`apps/model/previsoes-caso-adicional.csv`](apps/model/previsoes-caso-adicional.csv) | 226 previsões, mesmo modelo v2. |
| Eventos candidatos (Nível 2) | [`apps/model/eventos.csv`](apps/model/eventos.csv) | 29 eventos gerados por `apps/model/detector_eventos.py` (`regras-gps-gtfs-v1`). Também exportável via `GET /api/events/eventos.csv`. |
| Decisões de triagem (Nível 3) | `GET /api/events/decisoes.csv` e [`apps/model/triagem_eventos.py`](apps/model/triagem_eventos.py) | Exportação dinâmica na API web e CLI de revisão humana em `apps/model`. Arquivo estático `apps/model/decisoes.csv` ainda pendente na `main`. |

## Documentação técnica

- [`apps/web/README.md`](apps/web/README.md): execução local do Next.js, contratos de API, interdições, chat e eventos.
- [`apps/model/README.md`](apps/model/README.md): reprodução dos CSVs da Trilha 1 e validação local.
- [`docs/whatsapp-waha.md`](docs/whatsapp-waha.md): configuração do canal WhatsApp via WAHA e testes.
- [`tools/agent-bridge/README.md`](tools/agent-bridge/README.md): configuração e segurança da ponte CLI local.
- [`GLOSSARY.md`](GLOSSARY.md) e [`docs/adr/`](docs/adr/): vocabulário do domínio e decisões de arquitetura.
- [`docs/hackathon-info/README.md`](docs/hackathon-info/README.md): compilação local das regras, trilhas e checklist do Builders Day 2026.
