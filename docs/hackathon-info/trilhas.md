# Trilhas do hackathon

Fontes: [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md), [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md), [mobilidade/CHEGADAS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/CHEGADAS.md) e [mobilidade/referencias/anexo-i-desafio-rio-2025.pdf](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/anexo-i-desafio-rio-2025.pdf) (páginas 32 a 40).

As duas trilhas disputam o mesmo pódio (1º, 2º e 3º lugar), com os mesmos 6 critérios e os mesmos jurados.

## Trilha 1: Prefeitura do Rio (Monitor Inteligente da Mobilidade)

### Contexto

- Origem: Desafio 10 do Desafio Rio (programa de inovação aberta da Prefeitura), com órgão demandante Secretaria Municipal de Transportes (SMTR). Ainda não existe edital de contratação, apenas consulta pública sinalizando intenção de contratar.
- Problema: cerca de 3 milhões de passageiros por dia usam o transporte municipal do Rio sem informação em tempo real de quando o próximo ônibus chega. A SMTR tem o planejado (GTFS estático) e o realizado (GPS), mas não cruza as duas bases em tempo real; atrasos, viagens não realizadas e desvios só são apurados horas depois ou no dia seguinte.
- Desafio (repo oficial atualizado em 28/11, commit `9dddd6a`): até as 18h, construir um produto com agentes de IA que use os dados da Prefeitura para resolver um problema de mobilidade no Rio. **O time escolhe o problema, o usuário e o formato da solução.**
- O monitor da Prefeitura (responder quando o próximo ônibus chega, o que saiu do planejado e o que vale avisar ao passageiro) virou uma referência opcional: cada time pode explorar qualquer um dos níveis abaixo ou seguir outro caminho.

### Os três níveis do monitor (opcionais) e o bônus

Para quem quiser explorar o monitor proposto pela Prefeitura:

| Nível | O que construir | Meta de referência da Prefeitura |
| --- | --- | --- |
| 1. Previsão de chegada | Para um veículo e um ponto, o instante em que ele chega | Erro de até 2 minutos em 90% dos casos |
| 2. Detector de eventos | Atraso, viagem que não saiu, mudança de itinerário, comboio e buraco de intervalo, gravados com hora, linha, veículo e evidência | Alerta disponível em até 2 minutos |
| 3. Agente de triagem | Um segundo modelo avalia cada alerta, dá grau de confiança e sugere se vale avisar o público e com qual texto. Um operador humano aceita, rejeita ou ajusta, e a decisão fica registrada | 85% de concordância entre a IA e o operador |

- **Opção para quem desenvolver o monitor:** publicar o resultado como feed GTFS-realtime, com Trip Updates, Vehicle Positions e Service Alerts.
- **Sobre focar só no Nível 1:** é permitido (disponibilizando a previsão no deploy; os CSVs são opcionais), mas Fluxo Agêntico vale 20 pontos na rubrica geral e uma entrega sem agente pontua pouco nesse critério.
- **Operador do Nível 3:** uma pessoa do time.
- **Modelo diferente na triagem (Nível 3):** a Prefeitura pede que quem avalia o alerta não seja o mesmo modelo que gerou o evento. Vale outro modelo, outro fornecedor ou um detector por regras combinado com um modelo de linguagem na triagem. Cada linha deve registrar qual modelo foi usado. Usar o mesmo modelo com outro prompt não atende ao pedido, e o time deve declarar isso no README caso faça assim.
- **Eventos como candidatos:** os dados não trazem viagens canceladas nem desvios confirmados pela SMTR. Todo evento detectado é um candidato e deve vir com evidência e grau de confiança.

### Entregáveis da Trilha 1

Até a mudança de 28/11 às 15h39, os dois CSVs de previsão eram obrigatórios. Agora só o produto publicado e o código com README são. Quem trabalhar com previsão de chegada pode usar os CSVs para demonstrar a precisão.

| Item | Obrigatório | Arquivo ou referência | Como é avaliado |
| --- | --- | --- | --- |
| Produto publicado | Sim | Link do deploy e exemplo de uso no README | Jurado testa o fluxo no próprio computador e aplica a rubrica de Produto. Se usar replay dos dados fornecidos, o horário simulado deve ficar visível. Exemplos do repo oficial: um passageiro escolhe linha e ponto e consulta a previsão no horário simulado; ou, com foco na operação, o jurado examina um alerta e decide se ele merece aviso |
| Previsões do caso adicional | Opcional | `previsoes-caso-adicional.csv` | Nota calculada por [avaliar_previsao.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/avaliar_previsao.py) contra as chegadas que ficam com os jurados |
| Previsões do caso principal | Opcional | `previsoes-caso-principal.csv` | Idem |
| Eventos detectados (Nível 2) | Opcional | `eventos.csv` (formato de [modelo-eventos.csv](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/modelo-eventos.csv)) | Jurados leem a evidência de cada evento (não existe gabarito) |
| Decisões de triagem (Nível 3) | Opcional | `decisoes.csv` (formato de [modelo-decisoes.csv](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/modelo-decisoes.csv)) | Jurados conferem que houve decisão humana registrada |
| Código e README do time | Sim | Repositório público no GitHub | Regras do [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) |

### Formatos dos CSVs da Trilha 1

- **Previsões ([modelo-previsoes.csv](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/modelo-previsoes.csv)):** 4 colunas: `feita_em,id_veiculo,stop_id,chegada_prevista`. Copiar `feita_em`, `id_veiculo` e `stop_id` do arquivo de pedidos e preencher `chegada_prevista` em UTC. Tratar todos os identificadores como texto (linhas como `006` perdem zeros à esquerda se lidas como número). O script [avaliar_previsao.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/avaliar_previsao.py) aceita horários em ISO 8601 com fuso ou epoch em segundos.
- **Eventos ([modelo-eventos.csv](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/modelo-eventos.csv)):** 10 colunas: `id_evento,detectado_em,tipo,servico,id_veiculo,stop_id,descricao,evidencia,confianca,modelo_detector`.
- **Decisões de triagem ([modelo-decisoes.csv](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/modelo-decisoes.csv)):** 11 colunas: `id_evento,avaliado_em,modelo_triagem,confianca_triagem,recomendacao,texto_sugerido,justificativa,decisao_humana,operador,decidido_em,texto_final`.

### Métrica de previsão e regra de corte temporal

Conforme [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md) e [avaliar_previsao.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/avaliar_previsao.py):

1. Cada pedido pergunta quando um veículo chega a um dos próximos 15 pontos do seu trajeto a partir de `feita_em`.
2. Entram na conta apenas os pedidos com **resposta conhecida**, nos quais o veículo de fato chegou ao ponto em até **20 minutos** após `feita_em`. Como o time não sabe quais têm resposta conhecida, deve responder todos.
3. Pedido com resposta conhecida e sem previsão (em branco ou linha ausente no CSV) conta como erro.
4. A chave única de cada pedido é `(feita_em, id_veiculo, stop_id)`. Se houver chave repetida, vale a primeira linha. Linhas que não estão nos pedidos oficiais são ignoradas.
5. **Nota principal:** percentual dos pedidos com resposta conhecida cujo erro absoluto foi de **até 2 minutos**.
6. O script também reporta erro mediano, erro médio, percentil 90 e taxa de acerto em 3 faixas de horizonte: até 5 min, de 5 a 10 min e de 10 a 20 min.
7. **Referências no caso principal:** o script [baseline_previsao.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/baseline_previsao.py) faz **41,4%**; uma regra de bolso sem GPS (1,3 minuto por ponto à frente) faz **46,0%**. No caso adicional, a linha de base faz **29,0%**.
8. **Regra de disponibilidade temporal:** em `feita_em`, um registro de GPS só pode ser usado se o seu `datetime` for anterior a `feita_em` **e** o seu `minuto_utc` (minuto de recebimento no servidor) também for anterior a `feita_em`. Nos casos principal e adicional, os arquivos já terminam antes de `feita_em`; nos exemplos e no histórico, o código de simulação precisa aplicar o corte. O histórico de outros dias pode ser usado livremente.

## Trilha 2: Aberta

Conforme [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md):

- **Escopo:** qualquer setor e qualquer problema real, desde que seja um projeto novo com um agente de IA no centro e um usuário real nomeado no README.
- **Regras específicas:** detalhadas em [regras.md](regras.md) (ideia pode ser antiga, mas código, prompts, dados tratados e protótipos feitos antes ficam de fora; nenhum repositório anterior às 10h de 28/11).
- **Como demonstrar no deploy:** o jurado assume o papel do usuário, dá uma tarefa ao agente e confere o resultado (por exemplo, enviar um chamado de teste a um agente de atendimento e acompanhar o encaminhamento).
- **Entregáveis obrigatórios:** produto publicado com deploy funcional, repositório público no GitHub com código e README completo (incluindo o que veio pronto e quem é o usuário real com custo atual do problema).

## Pontos ambíguos na fonte

- **Pasta dos CSVs no repositório do time:** [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md) exige `previsoes-caso-adicional.csv` e `previsoes-caso-principal.csv` (e sugere `eventos.csv` e `decisoes.csv`), mas não define se eles devem ficar na raiz do repositório ou em alguma subpasta.
- **Nota de pedido em branco no caso adicional:** na tabela de entregas de [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md), o aviso "Pedido em branco conta como erro" aparece apenas na linha do caso principal, mas o texto de cálculo da nota e o código de [avaliar_previsao.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/avaliar_previsao.py) aplicam essa regra igualmente a qualquer avaliação, incluindo o caso adicional.
