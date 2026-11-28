# Fluxo: do pedido à rota segura

Uma mensagem em linguagem livre vira uma rota que desvia de interdições e de trechos de risco.

Este documento usa dois diagramas:

- **Arquitetura atual:** as camadas do sistema e quem cuida de cada uma. É a referência quando os dois diagramas discordam.
- **Fluxo do passageiro:** o caminho de um pedido, do canal até a resposta.

Cada etapa abaixo aponta para o código e para os termos do [GLOSSARY.md](../GLOSSARY.md).

## Arquitetura atual

![Arquitetura atual](img/arquitetura-atual.png)

| Camada | O que faz | Dono | Onde fica |
|---|---|---|---|
| **1. Passageiro** | Web app e WhatsApp (WAHA). Recebe pedidos como "Quero ir da Tijuca pro Centro". | Ryan (web), Mateus (WAHA) | `apps/web/src/app`, webhook `/api/channels/whatsapp/webhook` |
| **2. Gestor Público** | Painel do gestor. Mostra as chegadas previstas e registra eventos. | Ryan | `apps/web/src/app` |
| **API Orchestrator (Next.js)** | **Agente de IA:** extrai origem e destino do texto livre. **Triagem de eventos (IA):** sugere alertas, e o gestor aprova. | Mateus | `apps/web/src/app/api`, `apps/web/src/lib/agent` |
| **Motor de rotas** | Grafo GTFS do Rio em memória (ônibus, metrô e VLT), com pesos ajustados por sinais em tempo real. | Fraga | `apps/web/src/lib/routing` |
| ↳ Previsões de chegada (ETA) | Modelo do Theo. Também gera os CSVs obrigatórios da Trilha 1. | Theo | `apps/model` |
| ↳ Interdições e risco | Eventos aprovados pelo gestor. | Mateus (triagem), Fraga (uso no grafo) | `apps/web/src/signals` |
| **Resposta** | Mais rápida, mais barata e mais segura, cada uma com justificativa e mapa, na web ou no WhatsApp. Alertas aprovados avisam os passageiros afetados. | Ryan | `apps/web/src/components` |

O passageiro e o gestor entram pelo mesmo orquestrador. O gestor não muda o motor de rotas diretamente: um evento aprovado vira sinal (`blocked`, `riskScore`, `reasons`) no `TransitSignalProvider`, e o motor desvia dele no próximo pedido.

## Fluxo do passageiro

![Fluxo: do pedido à rota segura](img/fluxo-pedido-rota-segura.png)

## Visão geral

1. O passageiro escreve no WhatsApp ou no site/app, por exemplo "quero ir pra Lapa".
2. O agente de IA extrai origem, destino e preferências e monta um `RouteRequest`.
3. O motor de rotas busca caminhos de ônibus, metrô e VLT no grafo GTFS em memória.
4. O provedor de sinais tira do grafo os trechos interditados e pesa o risco e o atraso de cada trecho.
5. O sistema devolve até 3 rotas ranqueadas, cada uma com o motivo da escolha.
6. A resposta volta pelo mesmo canal, como texto e mapa.
7. Quando uma interdição afeta uma linha, um alerta proativo avisa quem usa essa linha.

## Etapas

### 1. Frontends (canais)

| Canal | O que recebe | Onde fica |
|---|---|---|
| **WhatsApp** | Texto livre e localização compartilhada. O diagrama cita áudio, mas a transcrição ficou fora do MVP ([ADR 0003](adr/0003-waha-whatsapp-channel.md)). | Gateway WAHA, que chama o webhook `/api/channels/whatsapp/webhook` |
| **Site/app** | GPS do celular e busca no mapa. | App Next.js em `apps/web` |

Os dois canais usam o mesmo orquestrador no backend. Nenhuma lógica de agente ou de roteamento fica duplicada por canal. No glossário, cada canal é um **Channel**.

### 2. Agente de IA

O agente entende o pedido livre e extrai origem, destino e preferências. O resultado é um `RouteRequest` ([`apps/web/src/domain/types.ts`](../apps/web/src/domain/types.ts)):

```ts
type RouteRequest = {
  origin: Place;
  destination: Place;
  departAt: string;                // ISO 8601 com fuso
  preferences?: RankCategory[];    // "fastest" | "cheapest" | "safest"
};
```

**Sem origem:** o agente pede a localização no WhatsApp. No app, ele usa o GPS do celular. Só depois disso o pedido segue para o motor de rotas.

Dono: Mateus (`apps/web/src/lib/agent`, `apps/web/src/app/api`).

### 3. Motor de rotas

O motor monta um grafo multimodal em memória (ônibus, metrô e VLT) a partir do GTFS da Prefeitura ([ADR 0002](adr/0002-in-memory-gtfs-routing-graph.md)). Ele pesa tempo, custo e segurança dentro da própria busca de caminho. Por isso ele consegue desviar de um trecho bloqueado, em vez de só reordenar as rotas de uma API externa.

No código ([`apps/web/src/lib/routing/engine.ts`](../apps/web/src/lib/routing/engine.ts)), `planRoutesDetailed`:

1. busca um caminho para cada perfil (`fastest`, `cheapest`, `safest`) e uma alternativa por outro corredor;
2. consulta os sinais só dos trechos candidatos, em lote;
3. descarta os trechos bloqueados e busca de novo, até 4 rodadas;
4. devolve as rotas ranqueadas e as interdições evitadas (`avoidedClosures`), que o mapa pode mostrar.

Dono: Fraga (`apps/web/src/lib/routing`).

### 4. Modelo de risco e interdições

No código, esta caixa é o **Transit Signal Provider** ([ADR 0001](adr/0001-agnostic-transit-signal-boundary.md), [`apps/web/src/signals`](../apps/web/src/signals)). Para cada trecho, ele devolve um `TransitSignal`:

| Campo | Efeito no roteamento |
|---|---|
| `blocked` | `true` tira o trecho do grafo. |
| `riskScore` | Risco de 0 a 1. Pesa na rota mais segura. |
| `delaySeconds` | Atraso extra esperado. Pesa no tempo total. |
| `reasons` | Frases em português que viram o motivo mostrado ao passageiro. |

O provedor junta três fontes:

- **Interdições:** planejadas (jogos, obras) e em tempo real, incluindo eventos aprovados pelo operador no modo Gestor Público.
- **Mapa de risco:** ocorrências por trecho e por horário, por exemplo o histórico de desvios de linhas por violência.
- **Previsão de chegada:** o modelo do Theo prevê a chegada dos ônibus a partir do GPS da SMTR e do GTFS e gera o `delaySeconds` de cada trecho.

Sem `TRANSIT_SIGNAL_URL`, o provedor usa zonas **simuladas** em [`samples.ts`](../apps/web/src/signals/samples.ts), como a "Rua do Riachuelo interditada na Lapa". Todo motivo simulado começa com `Simulado:`, e a interface precisa avisar o passageiro. O contrato do serviço remoto está em [`apps/web/README.md`](../apps/web/README.md).

### 5. Dados da Prefeitura e modelos

| Dado | Conteúdo | Uso |
|---|---|---|
| **GTFS** | Linhas, paradas e horários | Monta o grafo (`apps/web/scripts/build-gtfs-graph.py` gera `rio-gtfs-graph.json`) |
| **Interdições** | Planejadas (jogos, obras) e em tempo real | `blocked` nos trechos afetados |
| **Mapa de risco** | Ocorrências por trecho e por horário | `riskScore` nos trechos |

Os dados da trilha estão em [jucmaluco/builders-day-rio/mobilidade](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade). Veja também [docs/hackathon-info/dados-e-recursos.md](hackathon-info/dados-e-recursos.md).

### 6. Rotas ranqueadas

O sistema devolve até 3 `RankedRoute`, uma por categoria:

| Categoria | Critério no motor |
|---|---|
| **Mais rápida** (`fastest`) | Menor tempo total, incluindo espera, baldeação e atraso previsto |
| **Mais barata** (`cheapest`) | Menor tarifa (`fareCents`) |
| **Mais segura** (`safest`) | Menor risco máximo no caminho, depois menor exposição a risco, depois preferência por trilho |

Cada rota traz `reasons`, o motivo em português. Se a mesma rota ganha duas categorias, ela aparece uma vez por categoria, com o mesmo `id`.

### 7. Resposta no mesmo canal

A resposta volta por onde o pedido chegou:

- **WhatsApp:** texto com as 3 rotas e um link para o mapa interativo na web. Imagem do mapa dentro do WhatsApp ficou fora do MVP.
- **App:** rotas desenhadas no mapa, com as interdições evitadas.

### 8. Alertas proativos

Quando uma interdição grave ou um evento aprovado pelo operador afeta uma linha, o sistema avisa quem usa essa linha pela web e pelo WhatsApp (WAHA). No glossário, isso é um **Proactive Alert**. No [ADR 0003](adr/0003-waha-whatsapp-channel.md), esse envio pelo WhatsApp é prioridade P1, depois do fluxo de pedido e resposta.

A seta tracejada no diagrama sai dos dados. No produto, um alerta só sai depois da **triagem do operador** no modo Gestor Público: o evento é detectado ou registrado (`eventos.csv`), a IA classifica e o operador aprova, edita ou rejeita (`decisoes.csv`). O evento aprovado também passa a bloquear o trecho no roteamento.

## Diferenças entre os diagramas e o repositório

A arquitetura atual já resolve três pontos do fluxo do passageiro: o modo Gestor Público aparece, o modelo do Theo é de previsão de chegada, e "Zueverton" saiu da lista de pessoas. Ainda falta alinhar:

| Ponto | Diagramas | Repositório hoje (`main`) |
|---|---|---|
| Origem do risco | O fluxo do passageiro tem um **mapa de risco** próprio (ocorrências por trecho e horário). A arquitetura atual diz só "eventos aprovados pelo gestor". | O `TransitSignalProvider` aceita qualquer fonte de `riskScore`. Falta decidir se o histórico de desvios por violência entra como mapa de risco ou como evento do gestor. |
| Dados de interdição e risco | Dados reais e eventos aprovados | Ainda são zonas simuladas em `signals/samples.ts` (todo motivo começa com `Simulado:`). O painel do gestor e a triagem ainda não estão na `main`. |
| ETA no motor | ETA do Theo dentro do motor de rotas | O motor já soma `delaySeconds` dos sinais, mas `apps/model` ainda não existe na `main`. |
| Agente de IA e API | Camada do orquestrador | `apps/web/src/lib/agent` e as rotas de `apps/web/src/app/api` ainda não existem na `main`. Hoje só o motor de rotas e os sinais estão prontos. |
| Áudio no WhatsApp | O fluxo do passageiro aceita áudio | Transcrição de áudio está fora do MVP ([ADR 0003](adr/0003-waha-whatsapp-channel.md)). |
| Dono do WAHA | Não aparece | O [ADR 0003](adr/0003-waha-whatsapp-channel.md) ainda pede para confirmar com o Mateus quem cuida do WAHA. |

## Quem faz o quê

| Pessoa | Frente | Caixas do diagrama |
|---|---|---|
| Mateus (lead) | Agente de IA, triagem de eventos, API, webhook WAHA, deploy | API Orchestrator, alertas proativos |
| Fraga (Lucas) | Grafo GTFS e motor de rotas | Motor de rotas, grafo GTFS |
| Theo | Previsão de chegada dos ônibus e CSVs da Trilha 1 | Previsões de chegada (ETA) |
| Ryan | Frontend (Passageiro e Gestor Público), design, pitch e pesquisa | Passageiro, painel do gestor, resposta (rotas e mapa) |
