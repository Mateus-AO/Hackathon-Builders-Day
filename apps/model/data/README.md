# Dados derivados de `apps/model`

Estes arquivos são gerados pelos scripts desta pasta a partir dos dados oficiais do evento e de fontes públicas. São pequenos e entram no repositório para que o serviço de sinais e o modelo rodem sem baixar nada.

Os dados brutos não entram aqui: GPS e chegadas observadas da SMTR ficam em [jucmaluco/builders-day-rio](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade). O README oficial pede citar "SMTR, Prefeitura do Rio de Janeiro" e confirmar as condições de uso com a SMTR antes de reutilizar os dados fora do evento.

| Arquivo | O que tem | Fonte e período | Gerado por | Quem usa |
| --- | --- | --- | --- | --- |
| `segment_stats.json` | Tempo entre pontos consecutivos: mediana, p75 e n por par `"<stop_id origem>\|<stop_id destino>"` (6.936 pares) | SMTR, chegadas observadas dos sábados 07, 14 e 21/11/2026, 10h00-11h30 (BRT) | `avaliar_local.py --estatisticas` | `external_risk.py` (atraso histórico do `POST /signals`) |
| `stop_risk_index.json` | Por parada do GTFS (7.694): roubos em coletivo na área da DP nos 12 meses até 10/2026 e suscetibilidade alta a inundação | ISP-RJ (PDDL), limites de DP do Data.Rio e SGB/CPRM (camada editada em 14/07/2025) | `build_risk_layers.py` | `external_risk.py` (`riskScore` e `reasons`) |
| `trafego_tipico.json` | Velocidade típica da frota em km/h (mediana, p25, p75, n) por quadrícula de 250 m e faixa de 10 min, todas as linhas juntas; só células com n >= 20 (30.231 células) | SMTR, GPS da frota dos sábados 07, 14 e 21/11/2026, 10h00-11h30 (BRT) | `trafego_tipico.py --dias 07 14 21` | Modelo de chegada (CSVs finais) |
| `trafego_tipico_07_14.json` | Mesma camada, só com 07 e 14/11 (24.344 células) | Idem, sem o dia 21 | `trafego_tipico.py --dias 07 14` | Medição no holdout de 21/11, sem vazar o dia testado |

| `trafego_tipico_bq_sabado_manha.json` | Mesma estrutura, 09h-12h BRT, só **sábados de 2025** (97.185 células em 5.919 quadrículas) | SMTR, GPS da frota no BigQuery `rj-smtr.monitoramento` (tabelas `gps_onibus_conecta`, `gps_onibus_zirix`, `gps_onibus_cittati`, `gps_v2_onibus_maxtrack`, `gps_v2_onibus_conecta_sistema_rio`), 27/05/2025 a 20/11/2026, sem nenhum sábado de 2026 | `trafego_bq.py` (SQL agregado no BigQuery, 347,6 GB lidos, 2.414.836 linhas) | Modelo de chegada, em teste no holdout de 21/11 |
| `trafego_tipico_bq_dia_util_manha.json` | Idem, dias úteis, 09h-12h BRT (118.604 células) | Idem | Idem | Reserva quando o sábado não tem a célula |

As versões do dia inteiro, por tipo de dia (sábado, dia útil e domingo, 67 a 86 MB cada), ficam fora do Git e são geradas por `python trafego_bq.py --csv <resultado>.csv`. Servem ao roadmap do serviço de sinais (atraso típico a qualquer hora).

Por que não há sábados de 2026 na camada do BigQuery: os casos principal e adicional são sábados de 2026 com a data trocada, e o README oficial diz que "tentar descobrir as datas reais ou buscar as chegadas na API desclassifica a equipe". O corte em 20/11/2026 deixa o holdout de 21/11 limpo.

## Cuidados

- Nenhum destes arquivos usa o GPS dos casos principal e adicional nem qualquer dado associado às datas trocadas dos casos.
- O índice de risco conta ocorrências registradas por área de delegacia, por mês. Não é probabilidade nem previsão de crime ou inundação.
- `segment_stats.json` e as camadas de trânsito são históricas. O serviço de sinais marca esses motivos como "(histórico)"; dado ao vivo só vem do Alerta Rio, com o horário da leitura.

## Regerar

```sh
cd apps/model
export MOBILIDADE_DIR=/caminho/para/builders-day-rio/mobilidade PYTHONUTF8=1
python avaliar_local.py --estatisticas data/segment_stats.json
python trafego_tipico.py --dias 07 14 --saida data/trafego_tipico_07_14.json
python trafego_tipico.py --dias 07 14 21 --saida data/trafego_tipico.json
uv run --with shapely python build_risk_layers.py --gtfs "$MOBILIDADE_DIR/referencias/gtfs_schedule.zip"
```

O último comando baixa as camadas do ISP-RJ, do Data.Rio e do SGB/CPRM.
