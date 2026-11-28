# apps/model: previsão de chegada de ônibus

Prevê quando um veículo chega a um ponto e gera os CSVs obrigatórios da Trilha 1 (#11). Roda em CPU com Python 3.11 ou superior e `numpy`. Os CSVs versionados hoje saem da **heurística no traçado** (`--sem-gbm`). Sem essa opção, `modelo_eta.py` também treina um LightGBM e precisa de `lightgbm`.

## Como o modelo funciona

1. **Posição:** o GPS do veículo anterior a `feita_em` é projetado no traçado (`shape_id`) com a mesma geometria do gabarito oficial. Registros a mais de 60 m do traçado são ignorados.
2. **Histórico:** mediana do tempo entre pontos consecutivos nas chegadas observadas, por traçado e, na falta, juntando todos os traçados que passam pelo mesmo par.
3. **Trânsito recente:** quando algum veículo da frota passou pelo mesmo par nos últimos 20 minutos, a mediana dessas passagens é misturada ao histórico.
4. **Previsão:** soma dos tempos da posição atual até o destino, contada do último registro no traçado.
5. **Reservas:** com os dois últimos registros ou mais fora do trajeto, ou sem traçado, distância e velocidade recente; sem posição, `feita_em` + 10 min.

Corte temporal: só entram registros com `datetime` e `minuto_utc` anteriores a `feita_em`. Nenhum dado externo é cruzado com os casos de data anonimizada.

A geometria vem de `chegadas_observadas.py` e a leitura de `baseline_previsao.py`, scripts oficiais do evento.

## Dados

Dados da SMTR, Prefeitura do Rio de Janeiro, distribuídos em [jucmaluco/builders-day-rio](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade). Eles não são versionados aqui. Na raiz do repositório:

```sh
git clone --depth 1 https://github.com/jucmaluco/builders-day-rio.git ../builders-day-rio
export MOBILIDADE_DIR="$PWD/../builders-day-rio/mobilidade"
```

Sem `MOBILIDADE_DIR`, os scripts leem `apps/model/dados/mobilidade`.

## Gerar os CSVs

```sh
cd apps/model
D="$MOBILIDADE_DIR"; H="$D/historico/chegadas-observadas-2026-11"
python modelo_eta.py --sem-gbm --gtfs "$D/referencias/gtfs_schedule.zip" --historico "$H-07.csv.gz" "$H-14.csv.gz" "$H-21.csv.gz" \
  --gps "$D/caso-principal/gps-sabado-a.jsonl.xz" "$D/caso-principal/gps-sabado-b.jsonl.xz" \
  --pedidos "$D/caso-principal/pedidos-de-previsao.csv" --saida previsoes-caso-principal.csv
python modelo_eta.py --sem-gbm --gtfs "$D/referencias/gtfs_schedule.zip" --historico "$H-07.csv.gz" "$H-14.csv.gz" "$H-21.csv.gz" \
  --gps "$D/caso-adicional/gps.jsonl.gz" \
  --pedidos "$D/caso-adicional/pedidos-de-previsao.csv" --saida previsoes-caso-adicional.csv
```

São 42.480 e 226 linhas, na ordem dos pedidos.

## Validação medida

Percentual dos pedidos com erro de até 2 minutos, pela conta do `avaliar_previsao.py` oficial.

### Rede inteira, holdout de 21/11

Pedidos de toda a rede em 21/11 às 14h10 UTC, com histórico só de 07 e 14/11. São 10.703 pedidos com resposta conhecida.

```sh
python avaliar_local.py --sem-gbm
```

| Modelo | Até 2 min | 0 a 5 min à frente | 5 a 10 | 10 a 20 |
| --- | --- | --- | --- | --- |
| v1, pontos mais próximos | 74,25% | 93,4% | 76,4% | 54,0% |
| **v2, heurística no traçado (CSVs atuais)** | **79,74%** | 97,2% | 82,4% | 60,7% |

### Cinco linhas com gabarito

Histórico de 07 e 14/11 apenas, porque os exemplos são de 21/11.

| Linha | Pedidos com resposta | Linha de base oficial | v1 | v2 heurística |
| --- | --- | --- | --- | --- |
| 629 | 1.158 | 45,2% | 80,6% | 85,3% |
| 557 | 1.061 | 38,3% | 73,1% | 79,5% |
| 483 | 708 | 26,1% | 62,1% | 71,2% |
| 867 | 806 | 46,9% | 85,1% | 90,1% |
| 863 | 460 | 42,6% | 72,2% | 72,0% |
| **Total** | **4.193** | | **75,5%** | **80,9%** |

São janelas de um único sábado. O desempenho nos casos ocultos não é conhecido.

`preparar_validacao.py` gera os pedidos do holdout com o `chegadas_observadas.py` oficial.
