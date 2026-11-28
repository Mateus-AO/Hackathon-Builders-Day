# Estudos de apps/model

| Arquivo | O que é |
| --- | --- |
| `trafego-oficial-vs-bigquery.md` | Camada de trânsito típico do BigQuery (sábados de 2025) contra a oficial (sábados 07, 14 e 21/11/2026): cobertura de 98,3% das quadrículas oficiais, r = 0,844, viés mediano −0,22 km/h. |
| `redes-neurais-eta.md` | Pesquisa rápida de redes neurais para tempo de chegada de ônibus (DeepTTE, WDR, ConSTGAT, LSTM/GRU, MLP tabular) e o que é viável hoje em CPU com os nossos dados. |

## Experimentos em andamento (28/11, 15h50)

Medidos no holdout de 21/11 (treino com 07 e 14/11; nota = % com erro de até 2 min), em cópias isoladas do modelo. Nada disto está nos CSVs até ser integrado e reconferido.

| Variante | Até 2 min |
| --- | --- |
| Heurística v2 (base das cópias) | 79,74% |
| Heurística v3, CSVs atuais (`4b3e106`) | 80,41% |
| v2 + passagens recentes com decaimento exponencial (tau 1.800 s) + corredor 0,5 | 81,28% |
| idem + trânsito típico do BigQuery nos pares sem histórico | 81,40% |
| v2 + LightGBM residual com calibração por horizonte (escolhido por validação em 07/14) | 83,62% |
