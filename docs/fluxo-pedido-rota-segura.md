# Fluxo: do pedido à rota segura

Uma mensagem em linguagem livre vira uma rota que desvia de interdições e de trechos de risco.

![Fluxo: do pedido à rota segura](img/fluxo-pedido-rota-segura.png)

Este documento descreve o diagrama acima e liga cada caixa ao código e aos termos do [GLOSSARY.md](../GLOSSARY.md). O diagrama mostra o **modo Passageiro**. O **modo Gestor Público** (Trilha 1, Níveis 2 e 3) entra no fluxo pelas interdições e pelos alertas proativos.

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

## Diferenças entre o diagrama e o repositório

| Ponto | Diagrama | Repositório |
|---|---|---|
| Áudio no WhatsApp | Aceita áudio | Transcrição de áudio está fora do MVP ([ADR 0003](adr/0003-waha-whatsapp-channel.md)) |
| Modelo do Theo | "Modelo: Theo", ao lado do modelo de risco | O modelo do Theo prevê a **chegada dos ônibus** (ETA e atraso) e gera os CSVs obrigatórios da Trilha 1. Risco e interdições vêm de outras fontes, juntadas pelo `TransitSignalProvider` |
| Dados de risco e interdição | Dados da prefeitura | Hoje são zonas simuladas (`Simulado:`) até o serviço remoto entrar |
| Modo Gestor Público | Não aparece | Faz parte da Trilha 1 (Níveis 2 e 3): acompanha chegadas, registra eventos e aprova os alertas |
| Time do backend | "Lucas e Zueverton" | O `AGENTS.md` lista Fraga (Lucas) no motor de rotas e Mateus no agente, API, WAHA e deploy. Zueverton não aparece no repositório |

## Quem faz o quê

| Pessoa | Frente | Caixas do diagrama |
|---|---|---|
| Mateus (lead) | Agente de IA, API, webhook WAHA, deploy | Agente de IA, resposta no canal, alertas proativos |
| Fraga (Lucas) | Grafo GTFS e motor de rotas | Motor de rotas, GTFS |
| Theo | Previsão de chegada dos ônibus e CSVs da Trilha 1 | Sinais de atraso no modelo de risco e interdições |
| Ryan | Frontend (Passageiro e Gestor Público), design, pitch e pesquisa | Site/app, resposta no app, mapa |
