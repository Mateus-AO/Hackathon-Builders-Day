# apps/model: previsão de chegada de ônibus

Prevê quando um veículo chega a um ponto e gera os CSVs obrigatórios da Trilha 1 (#11). Roda em CPU com Python 3.11 ou superior e `numpy`. Os CSVs versionados hoje saem da **heurística no traçado** (`--sem-gbm`). Sem essa opção, `modelo_eta.py` também treina um LightGBM e precisa de `lightgbm`.

## Como o modelo funciona

1. **Posição:** o GPS do veículo anterior a `feita_em` é projetado no traçado (`shape_id`) com a mesma geometria do gabarito oficial. Registros a mais de 60 m do traçado são ignorados.
2. **Histórico:** mediana do tempo entre pontos consecutivos nas chegadas observadas, por traçado e, na falta, juntando todos os traçados que passam pelo mesmo par.
3. **Trânsito recente:** as últimas passagens da frota pelo mesmo par (até 5, nos últimos 30 minutos) entram misturadas ao histórico. Sem passagem no par, o tempo do trecho recebe, com peso 0,75, a velocidade de qualquer linha nas quadrículas de 300 m do corredor, medida nos últimos 10 minutos.
   As chegadas do próprio dia anteriores a `feita_em`, calculadas pelo algoritmo oficial, também entram nas medianas.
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

| Variante | Opções de `avaliar_local.py` | Até 2 min | 0 a 5 min | 5 a 10 | 10 a 20 |
| --- | --- | --- | --- | --- | --- |
| v1, pontos mais próximos (commit `79432ff`) | | 74,25% | 93,4% | 76,4% | 54,0% |
| Sem trânsito recente | `--sem-gbm --sem-transito` | 77,49% | 96,6% | 80,9% | 56,2% |
| Passagens no mesmo par, 20 min | `--sem-gbm --corredor 0 --janela-transito 1200 --peso-do-dia 0` | 79,74% | 97,2% | 82,4% | 60,7% |
| + chegadas do dia | `--sem-gbm --corredor 0 --janela-transito 1200 --peso-do-dia 1` | 79,84% | 97,5% | 82,6% | 60,5% |
| + corredor | `--sem-gbm --janela-transito 1200 --peso-do-dia 0` | 80,47% | 97,2% | 82,9% | 62,4% |
| + corredor, janela de 30 min | `--sem-gbm --peso-do-dia 0` | 80,43% | 97,4% | 83,1% | 61,8% |
| + corredor e chegadas do dia | `--sem-gbm --janela-transito 1200` | 80,63% | 97,6% | 82,9% | 62,4% |
| Corredor, janela de 30 min e chegadas do dia (heurística v3) | `--sem-gbm` | **80,41%** | 97,8% | 82,6% | 61,8% |

| v3 + correção por LightGBM com calibração por horizonte | `entregar_lgbm_v3.py` | 84,0% |
| **v3 + correção por ensemble de 5 redes neurais, incluindo RealMLP-PBLD (CSVs atuais)** | `redes_neurais/train_v3_battle.py` | **84,4%** | 96,8% | 86,4% | 70,7% |

O trânsito recente da frota vale cerca de 2,9 pontos (80,41% contra 77,49%).

### Correção por redes neurais (CSVs atuais)

Os CSVs atuais usam a correção residual de um ensemble de 5 redes neurais tabulares (entre elas a RealMLP-PBLD, NeurIPS 2024), treinado em GPU sobre os mesmos 72 atributos e o mesmo alvo `log((y + 30) / (base + 30))` da correção por LightGBM, com peso e calibração escolhidos só por validação 07/14. Holdout de 21/11 pelo `avaliar_previsao.py` oficial: **84,4% (9.033 de 10.703)**, contra 84,0% do LightGBM; a diferença é de 45 acertos e fica perto do ruído. Código em `redes_neurais/train_v3_battle.py`, resultados por modelo em `redes_neurais/v3_battle_results.json` (RealMLP-PBLD sozinho: 84,34% no holdout) e relatório em `redes_neurais/relatorio-final.md`.

### Correção por LightGBM (versão anterior)

A heurística v3 dá a previsão base; um LightGBM (perda L1, 600 rodadas, `min_data_in_leaf` 1000) aprende o erro dela no alvo `log((y + 30) / (base + 30))` a partir de 66 atributos: posição e distância restante no traçado, velocidades do veículo em 60/180/300/600 s, trânsito do corredor e trânsito típico (`data/trafego_tipico.json`), atraso a montante, headway e ônibus da frente. A fração da correção aplicada e a calibração por faixa de horizonte (0-5, 5-10 e 10+ min) foram escolhidas só por validação cruzada entre 07 e 14/11. No holdout de 21/11, medido com o `avaliar_previsao.py` oficial: 84,0% (8.988 de 10.703), contra 80,4% da v3 pura. Para os CSVs, o modelo foi retreinado com 07, 14 e 21/11 (`modelos/lgbm-residual-v3.txt`, calibração em `modelos/calibracao-residual-log-todos.json`).

```sh
pip install -r requirements-modelo.txt
python integrar_v3_reserva.py   # gera os atributos e mede no holdout de 21/11
python entregar_lgbm_v3.py      # retreina com os 3 sábados e grava os dois CSVs
python checar_entrega.py
```

Testamos também uma rede neural (MLP residual, mesmas entradas): 82,99% no mesmo holdout da v2, sem ganho sobre o LightGBM; ver `estudos/`.

Os parâmetros foram escolhidos em dois outros instantes (14/11 às 14h10 e 21/11 às 13h40 UTC), onde a combinação atual teve a maior média: 82,06% contra 80,83% da versão com passagens no mesmo par. No holdout, as quatro variantes com corredor diferem menos de 0,25 ponto, o que está dentro do ruído de uma amostra deste tamanho.

### Cinco linhas com gabarito

Histórico de 07 e 14/11 apenas, porque os exemplos são de 21/11.

| Linha | Pedidos com resposta | Linha de base oficial | v1 | Atual (`--sem-gbm`) |
| --- | --- | --- | --- | --- |
| 629 | 1.158 | 45,2% | 80,6% | 85,1% |
| 557 | 1.061 | 38,3% | 73,1% | 78,7% |
| 483 | 708 | 26,1% | 62,1% | 71,9% |
| 867 | 806 | 46,9% | 85,1% | 91,1% |
| 863 | 460 | 42,6% | 72,2% | 73,7% |
| **Total** | **4.193** | | **75,5%** | **81,2%** |

São janelas de um único sábado. O desempenho nos casos ocultos não é conhecido.

`preparar_validacao.py` gera os pedidos do holdout com o `chegadas_observadas.py` oficial.
