# Dados externos para o Rio

Levantamento de 28/11/2026, por volta das 12h50 (BRT). **Testado** quer dizer que a URL respondeu com dados nesse horário. Nenhuma dessas fontes está ligada ao produto ou ao modelo. Busca de curta duração: não é um inventário completo.

## Antes de usar

- **Regra do evento** ([mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md)): "Tentar descobrir as datas reais ou buscar as chegadas na API desclassifica a equipe." A regra não proíbe dados externos em si.
- **Cautela do time, não regra do evento:** nos CSVs da Trilha 1, nenhum dado externo associado a uma data. As datas dos casos foram trocadas, então dado ao vivo ou de uma data específica não descreve aqueles sábados e ainda chama a atenção dos jurados, que leem o código. Dado sem data, como o trânsito típico de sábado de manhã, pode entrar. Dados externos ao vivo servem ao produto (risco, interdições, contexto).
- **Demo:** mostrar a fonte e o horário de cada dado. Histórico apresentado como ao vivo desclassifica.
- **Licença:** acesso público não é autorização de uso. A coluna "Licença" traz só o que foi lido.

## Prioridade sugerida

| Ordem | Dado | Uso | Por quê |
| --- | --- | --- | --- |
| 1 | Chuva do Alerta Rio | `riskScore` e `reasons` ao vivo, junto com a #20 | JSON pronto, 33 estações com coordenadas |
| 2 | Roubo em coletivo (ISP-RJ) + áreas de delegacia | `riskScore` da rota mais segura | Substitui risco `Simulado:` por dado oficial; as 41 delegacias com dado em 2026 têm polígono |
| 3 | Suscetibilidade a inundação (SGB/CPRM) | Pesar a chuva por local | Polígonos prontos |
| Depois | Bike Rio | Último trecho da viagem | Fora do MVP |

## Fontes testadas

### Clima

| Fonte | O que veio | Atualidade | Licença |
| --- | --- | --- | --- |
| [Alerta Rio, JSON](https://websempre.rio.rj.gov.br/json/chuvas) | 33 estações: `name`, `location` [lat, lng], chuva em `m05`, `m15`, `h01` a `h04`, `h24`, `h96`, `mes` | Leitura das 12h45 de 28/11; maior `h01` era 0 | Não conferida; endpoint sem documentação encontrada |
| [Open-Meteo](https://api.open-meteo.com/v1/forecast?latitude=-22.91&longitude=-43.18&current=precipitation,temperature_2m&timezone=America%2FSao_Paulo) | Chuva e temperatura por coordenada, sem chave | 12h45 de 28/11 | Não conferida |
| [Pluviosidade acumulada](https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Hosted/Pluviosidade_acumulada/FeatureServer) | 33 estações, totais trimestrais de 2020 a 2024 | Editado em 06/02/2026 | Não conferida |

### Segurança

| Fonte | O que veio | Atualidade | Licença |
| --- | --- | --- | --- |
| [ISP-RJ, ocorrências por delegacia](https://www.ispdados.rj.gov.br/Arquivos/BaseDPEvolucaoMensalCisp.csv) | CSV de 7,2 MB, separador `;`, latin-1, com `roubo_em_coletivo`, `roubo_transeunte`, `roubo_celular` | Até 10/2026. No município: 41 delegacias, 2.100 roubos em coletivo em 12 meses | O [catálogo estadual](https://dadosabertos.rj.gov.br/dataset/isp-estatisticas-de-seguranca-publica) lista o conjunto de estatísticas como PDDL |
| [Polígonos por delegacia](https://pgeo3.rio.rj.gov.br/arcgis/rest/services/Hosted/MyMapService/FeatureServer/0) | 47 polígonos com `dp` e `aisp`. Chave `dp` = `cisp` do ISP | Indicador do título é de 2023 | Item sem licença declarada |

Cuidados: o dado é mensal e por área de delegacia, não por ponto nem horário, e conta registros policiais. Na interface, dizer "ocorrências registradas na área", com o período.

Exemplo de consulta dos polígonos:

```
.../MyMapService/FeatureServer/0/query?where=1=1&outFields=dp,aisp&outSR=4326&f=geojson
```

### Transporte e vias (Siurb e Data.Rio)

Catálogo: [siurb.rio](https://siurb.rio/portal/home/index.html), com busca em `https://siurb.rio/portal/sharing/rest/search?q=<termo>&f=json`. Camadas em `https://pgeo3.rio.rj.gov.br/arcgis/rest/services/`.

| Camada (`Hosted/...`) | Registros | Última edição | Licença no item |
| --- | --- | --- | --- |
| `Rede_Ônibus_SPPO_2_visualização` (paradas) | 7.612, com `stop_id` | 16/11/2026 | Sem texto; crédito à SMTR |
| `Rede_Ônibus_SPPO_visualização` (itinerários) | 950 | 16/11/2026 | Sem texto; crédito à SMTR |
| `BRS_Serviço_Rápido_de_Ônibus` | 25 | 18/09/2023 | Sem licença |
| `Estações_BRT` | 156 | Item de 18/07/2024 | Sem licença |
| `Pontos_de_Drenagem_Supervisionados` | 558 | 21/10/2026 | Sem licença |
| `Suscetibilidade_à_Inundação___CPRM` | 3.756 polígonos | 14/07/2025 | Não localizada |
| `cet_rio_semaforo_geolocated_2021_2023` | 4.644 | Dados de 2021 a 2023 | Sem licença |
| `Rede_Cicloviária_do_Rio` | 576 | Item de 23/02/2026 | Não localizada |

- Na camada de drenagem, o exemplo lido tem latitude e longitude **trocadas**.
- Outras camadas de transporte (VLT, metrô, trem, barcas) ficam em `Transporte_Trafego/Transporte_publico`.

**Não usar sem autorização:** obras (`Mapa_de_Obras_SMI_CGO_Siurb` e variantes: 149 obras, 2.560 logradouros, editadas em 27/11/2026). Respondem sem login, mas o item "Obras SMI/CGO (SIURB)" declara: "uso interno da Prefeitura [...] exclusivamente para fins institucionais". Pedir à organização antes.

### Bicicleta

[Bike Rio, GBFS](https://riodejaneiro.publicbikesystem.net/customer/gbfs/v2/gbfs.json): `station_information` e `station_status` com atualização declarada de 30 s. Na consulta: 402 estações e 2.776 bicicletas disponíveis. Licença não encontrada em `system_information`.

### Demanda

| Fonte | O que traz |
| --- | --- |
| `passageiros-metro-data-rio.xls` (cópia local, fora do repo) | Data.Rio, tabela 3692: passageiros mensais do metrô por linha/estação, uma aba por ano de 1998 a 2026. Valores recentes não conferidos |
| [Data.Rio](https://www.data.rio/search?categories=%252Fcategories%252Ftransporte%252Ftransporte%2520terrestre) | Planilhas anuais de linhas, frota, passageiros e viagens de ônibus (1984 a 2025) |

Servem ao pitch. Previsão de demanda está fora do MVP.

## Não funcionou ou não testado

| Fonte | Situação |
| --- | --- |
| `api.dados.rio/v2/...` (chuva, ocorrências COR, alagamentos) | HTTP 503 nas três URLs testadas, que não vieram de documentação |
| Ocorrências do COR no Data.Rio | Os links do catálogo apontam para uma página `pages/404`; não abertos |
| Interdições | Busca "interdição" no Data.Rio: 0 resultados |
| Velocidade ou congestionamento das vias | Nenhuma fonte pública encontrada. O Waze for Cities é para parceiros |
| [Fogo Cruzado](https://fogocruzado.org.br/) | Segundo a busca, API com cadastro; não testada |
| BigQuery `rj-smtr.monitoramento` | Citado no README oficial como histórico completo de GPS; não testado |
| API de GPS e GTFS-Realtime | Não consultadas, para não chegar perto da regra antifraude |

## Estudos de previsão de chegada no Rio

[prefeitura-rio/smtr_previsao_tempo_chegada](https://github.com/prefeitura-rio/smtr_previsao_tempo_chegada), arquivado em 27/10/2026, sem arquivo de licença na raiz. Ideias podem inspirar; não copiar código sem permissão.

| | PUC-Rio | FGV |
| --- | --- | --- |
| Modelos | Média histórica, regressão linear, Random Forest, rede neural. Melhor: Random Forest | Só uma regressão linear generalizada |
| Resultado no texto | MAE "inferior a 2 minutos", RMSE "abaixo de 3 minutos" | Não informado |
| Divisão | Treino 01 a 21/05/2024, teste 22 a 31/05/2024, amostra de 10% | Não informada |
| Custo | "pouco mais de 24h" | Não informado |
| Preparação | Projeção no traçado, distância percorrida, descarte a mais de 500 m, velocidade instantânea e em 10 min | Filtro por distância à rota, inferência de sentido, velocidades em 1, 3 e 5 min |

A métrica não é comparável à nossa (percentual com erro de até 2 minutos). Para a v2, as velocidades em várias janelas são a ideia mais direta a testar.

## Trânsito: o que entra hoje e o que fica para depois

- **Hoje, nos CSVs:** trânsito típico de sábado de manhã, medido pela velocidade de todos os ônibus, de todas as linhas, por quadrícula e faixa de 10 minutos, nos sábados do histórico oficial (`trafego_tipico.py`). Dado aberto da SMTR, sem chave e sem data externa. Para medir no holdout de 21/11, a camada usa só 07 e 14/11.
- **Roadmap, no serviço ao vivo:** trânsito em tempo real a partir da API de GPS da frota da SMTR (velocidade dos corredores nos últimos minutos), somado ao `delaySeconds` do `POST /signals`. Em 28/11, às 13h55, a API respondia HTTP 500 para minutos passados e 0 registros para o minuto atual, com todos os fornecedores "pending". Serviços comerciais de trânsito (TomTom, HERE, Google) exigem chave e medem carros, não ônibus; não foram testados.

## O que isto muda no modelo

Nada nos CSVs de hoje. Atributos sem data (corredor BRS, geometria do itinerário) poderiam entrar numa v2, com prioridade baixa: as medianas por trecho já refletem o corredor. O ganho mais provável segue nos dados oficiais do evento.
