# apps/model: previsão de chegada de ônibus

Prevê quando um veículo chega a um ponto e gera os CSVs obrigatórios da Trilha 1 (#11). Roda em CPU com Python 3.11 ou superior. `modelo_eta.py` usa só a biblioteca padrão e funções de leitura do `baseline_previsao.py` oficial, que veio pronto.

## Como o modelo funciona

1. **Histórico:** mediana do tempo entre pontos consecutivos de cada traçado (`shape_id`), calculada das chegadas observadas.
2. **Posição:** último GPS do veículo antes de `feita_em`; o ponto atual é o mais próximo entre os 16 que terminam no destino.
3. **Previsão:** horário do último GPS mais a soma das medianas até o destino. Trecho sem histórico conta 78 s.
4. **Reservas:** sem traçado ou ponto compatível, distância e velocidade recente; sem posição, `feita_em` + 10 min.

Corte temporal: só entram registros com `datetime` e `minuto_utc` anteriores a `feita_em`.

Limite conhecido: o ponto geograficamente mais próximo pode errar em trajetos com laços ou pontos muito próximos.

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
python modelo_eta.py --gtfs "$D/referencias/gtfs_schedule.zip" --historico "$H-07.csv.gz" "$H-14.csv.gz" "$H-21.csv.gz" \
  --gps "$D/caso-principal/gps-sabado-a.jsonl.xz" "$D/caso-principal/gps-sabado-b.jsonl.xz" \
  --pedidos "$D/caso-principal/pedidos-de-previsao.csv" --saida previsoes-caso-principal.csv
python modelo_eta.py --gtfs "$D/referencias/gtfs_schedule.zip" --historico "$H-07.csv.gz" "$H-14.csv.gz" "$H-21.csv.gz" \
  --gps "$D/caso-adicional/gps.jsonl.gz" \
  --pedidos "$D/caso-adicional/pedidos-de-previsao.csv" --saida previsoes-caso-adicional.csv
```

## Validação medida

`bash validar_exemplos.sh` roda o avaliador oficial nas 5 linhas com gabarito, com histórico de 07 e 14/11 apenas (os exemplos são de 21/11). Percentual dos pedidos com erro de até 2 minutos:

| Linha | Pedidos com resposta | Linha de base oficial | Este modelo |
| --- | --- | --- | --- |
| 629 | 1.158 | 45,2% | 80,6% |
| 557 | 1.061 | 38,3% | 73,1% |
| 483 | 708 | 26,1% | 62,1% |
| 867 | 806 | 46,9% | 85,1% |
| 863 | 460 | 42,6% | 72,2% |
| **Total** | **4.193** | | **75,5%** |

São janelas de um único sábado. O desempenho nos casos ocultos não é conhecido.

`preparar_validacao.py` gera pedidos de toda a rede em um instante histórico, para medir fora dessas 5 linhas. Ele usa o `chegadas_observadas.py` oficial e precisa de `numpy`.
