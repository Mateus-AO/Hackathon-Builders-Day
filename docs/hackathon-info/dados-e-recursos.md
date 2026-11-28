# Dados, APIs e scripts de base

Fontes: [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md), [mobilidade/DADOS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/DADOS.md), [mobilidade/CHEGADAS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/CHEGADAS.md), [mobilidade/GLOSSARIO.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/GLOSSARIO.md), [mobilidade/ARQUIVOS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/ARQUIVOS.md) e scripts em [mobilidade/scripts/](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade/scripts).

A pasta [mobilidade/](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade) do repositório oficial soma 104,0 MB. Os tamanhos e hashes SHA-256 para conferência estão em [mobilidade/ARQUIVOS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/ARQUIVOS.md).

## Datasets fornecidos

### 1. Acervos de trabalho (sem gabarito público)

As chegadas observadas ficam com os jurados. Cada arquivo de GPS cobre das 10h às 11h10 (horário do Rio), e os pedidos são previsões feitas às 11h10 (14:10 UTC) para os 20 minutos seguintes.

| Acervo | Arquivos | Volume | Pedidos | Linha de base |
| --- | --- | --- | --- | --- |
| [caso-principal](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade/caso-principal) | `gps-sabado-a.jsonl.xz`, `gps-sabado-b.jsonl.xz`, `pedidos-de-previsao.csv` | Sábado A: 910.409 registros (4.103 veículos). Sábado B: 889.361 registros (4.112 veículos). Total: ~1,8 milhão de registros | 42.480 pedidos (3.304 veículos em 300 linhas) | 41,4% (regra de bolso 1,3 min/ponto: 46,0%) |
| [caso-adicional](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade/caso-adicional) | `gps.jsonl.gz`, `pedidos-de-previsao.csv` | Linha 371 (Praça Seca - Praça Tiradentes) no sábado A: 8.055 registros (28 veículos) | 226 pedidos (16 veículos) | 29,0% |

**Anonimização e regra antifraude:** os dois sábados são reais de 2026 na mesma janela de horário, mas as datas foram trocadas para `03/01/2026` e `10/01/2026` e os códigos dos veículos viraram `SA-*` e `SB-*`. Por isso, modelos devem aprender por linha, trecho e horário, não por `id_veiculo`. A linha 371 do sábado A aparece só no caso adicional. Tentar descobrir as datas reais ou buscar as chegadas na API desclassifica o time.

### 2. Cinco exemplos com saída conhecida

Recortes do sábado 21/11/2026, das 10h às 11h30 (13:00 a 14:30 UTC), cada um com `gps.jsonl.gz`, `pedidos-de-previsao.csv` (pedidos às 10h20, 10h30, 10h40, 10h50, 11h00 e 11h10), `chegadas-observadas.csv` e `guia.md`:

| Linha | Pasta e guia | Registros GPS | Pedidos (com resposta) | Chegadas | Linha de base |
| --- | --- | --- | --- | --- | --- |
| 629 (Irajá - Saens Peña) | [linha-629/guia.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/exemplos/linha-629/guia.md) | 12.460 (35 veículos) | 1.893 (1.158) | 1.436 | 45,2% |
| 557 (Rio das Pedras - Copacabana) | [linha-557/guia.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/exemplos/linha-557/guia.md) | 12.679 (31 veículos) | 1.765 (1.061) | 967 | 38,3% |
| 483 (Penha - General Osório) | [linha-483/guia.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/exemplos/linha-483/guia.md) | 11.197 (31 veículos) | 1.569 (708) | 740 | 26,1% |
| 867 (Barra de Guaratiba - Terminal Campo Grande) | [linha-867/guia.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/exemplos/linha-867/guia.md) | 9.799 (32 veículos) | 1.411 (806) | 1.018 | 46,9% |
| 863 (Rio das Pedras - Barra da Tijuca, circular) | [linha-863/guia.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/exemplos/linha-863/guia.md) | 3.647 (21 veículos) | 486 (460) | 513 | 42,6% |

Os guias também trazem contagens de comboios (intervalo menor que 2 minutos) e buracos (intervalo maior que o dobro da mediana) no ponto com mais passagens de cada sentido para calibrar o detector do Nível 2.

### 3. Histórico para treino

Pasta [mobilidade/historico/](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade/historico), com 3 sábados inteiros da rede na janela de 90 minutos das 10h às 11h30 (horário do Rio), somando 3,6 milhões de registros e 222.870 chegadas:

| Sábado | Arquivo de GPS | Arquivo de chegadas observadas |
| --- | --- | --- |
| 21/11/2026 | `gps-2026-11-21.jsonl.xz` (1.224.387 registros) | `chegadas-observadas-2026-11-21.csv.gz` (71.388 chegadas) |
| 14/11/2026 | `gps-2026-11-14.jsonl.xz` (1.156.191 registros) | `chegadas-observadas-2026-11-14.csv.gz` (78.438 chegadas) |
| 07/11/2026 | `gps-2026-11-07.jsonl.xz` (1.200.542 registros) | `chegadas-observadas-2026-11-07.csv.gz` (73.044 chegadas) |

### 4. Referências

Pasta [mobilidade/referencias/](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade/referencias):

- `gtfs_schedule.zip` (25,3 MB): GTFS planejado da SMTR (494 linhas, 17.361 viagens e 7.694 pontos conferidos no arquivo).
- `anexo-i-desafio-rio-2025.pdf`: descrição oficial do Desafio 10 nas páginas 32 a 40.
- `modelo-previsoes.csv`, `modelo-eventos.csv`, `modelo-decisoes.csv`: modelos de formato para entrega (os dois últimos são exemplos inventados para ilustrar as colunas).

## Estrutura e problemas conhecidos dos dados

Conforme [mobilidade/DADOS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/DADOS.md) e [mobilidade/CHEGADAS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/CHEGADAS.md) (números medidos em 21/11/2026):

- **Formato do GPS:** arquivos `.jsonl.xz` ou `.jsonl.gz` (Python lê via `lzma` e `gzip`; pandas abre direto). Cada linha é `{"minuto_utc": "...", "registros": [...]}`.
- **Campos de cada registro:** `id_veiculo`, `modo` (`onibus` ou `vlt`), `servico`, `sentido`, `direction_id`, `latitude`, `longitude`, `velocidade`, `datetime`, `route_id`, `trip_id`, `shape_id`. Tratar identificadores como texto (`006`, `SP759`).
- **Junção confiável com o GTFS:** usar `shape_id` → `trips.txt` → `calendar.txt` (sábado: `saturday == 1`) → `stop_times.txt` → `stops.txt`. O `trip_id` aparece em 47% dos registros, mas só 16% existem no GTFS; já o `shape_id` é válido em 78%.
- **Sem traçado:** 22% dos registros não têm `shape_id` válido (incluindo o VLT). Sem traçado válido no GTFS, não há chegada observada.
- **GTFS por frequência:** 485 de 494 linhas usam `frequencies.txt` (intervalos programados), e os horários de `stop_times.txt` nessas linhas são relativos ao início da viagem.
- **Ruído e erros conhecidos:** 0,7% de registros idênticos repetidos; 4,1% repetem veículo e `datetime`; 225 de 3.965 veículos trocam de `servico` na janela; 7% dos registros com traçado ficam a mais de 60 m dele; 0,4% têm relógio errado (~3h de diferença); há registros antigos reenviados; 0,2% têm posição fora do município; 161 registros têm `velocidade` acima de 100 (31% são zero e 2,5% são nulos); intervalo mediano entre pontos do mesmo veículo é 10 s (10% passam de 27 s).
- **BRT:** aparece na API ao vivo, mas não está nas janelas históricas fornecidas.
- **Chegada observada:** interpolação linear da passagem pelo ponto ao longo do `shape_id` entre registros consecutivos dentro de 60 m do traçado, separados por até 90 s e até 1.500 m (nova volta se recuar mais de 400 m). A ausência de chegada observada não prova que o ônibus não passou.
- **Licença e crédito:** dados públicos da SMTR sem termo de licença documentado na API. Citar "SMTR, Prefeitura do Rio de Janeiro" e confirmar condições antes de reutilizar fora do evento.

## APIs e dados ao vivo

Conforme [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md) (opcionais, úteis para a demo):

| Recurso | Endereço | Observação |
| --- | --- | --- |
| API de frota (GPS ao vivo) | `https://its.mobilidade.rio/v1/geolocalizacao/veiculos` | Devolve 1 minuto por consulta; aceita até 5 requisições por segundo. Retenção varia por fornecedor |
| Documentação da API | `https://its.mobilidade.rio/docs` | Documentação da API de geolocalização |
| GTFS planejado | `https://dados.mobilidade.rio/gtfs/schedule` | Mesmo padrão do zip incluído |
| GTFS-Realtime ônibus (beta) | `https://dados.mobilidade.rio/gtfs/realtime/onibus/vehicle-positions` | Feed de posições em beta |
| Histórico completo no BigQuery | Projeto `rj-smtr`, conjunto `monitoramento` | Indicação oficial da SMTR |

O endereço `dados.mobilidade.rio/gps/sppo`, mencionado no [anexo-i-desafio-rio-2025.pdf](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/referencias/anexo-i-desafio-rio-2025.pdf) (página 40), não responde mais.

## Scripts de base e comandos conferidos

Todos os scripts ficam em [mobilidade/scripts/](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade/scripts). Os cinco primeiros usam apenas a biblioteca padrão do Python 3.9 ou superior; `chegadas_observadas.py` requer `numpy`. Os comandos abaixo foram conferidos nos scripts e devem ser executados a partir da pasta `mobilidade` do repositório oficial:

```bash
cd mobilidade

# Inspecionar um arquivo de GPS e o GTFS
python3 scripts/exemplo_ler_dados.py --gps caso-adicional/gps.jsonl.gz --gtfs referencias/gtfs_schedule.zip

# Ligar uma linha (ou --shape <shape_id>) aos pontos ordenados do GTFS (opcional: --dia saturday)
python3 scripts/exemplo_juncao.py --gtfs referencias/gtfs_schedule.zip --servico 371

# Gerar previsões da linha de base em um exemplo resolvido
python3 scripts/baseline_previsao.py --gps exemplos/linha-629/gps.jsonl.gz --gtfs referencias/gtfs_schedule.zip \
	--pedidos exemplos/linha-629/pedidos-de-previsao.csv --saida previsoes.csv

# Avaliar previsões contra as chegadas observadas (opcional: --horizonte 20)
python3 scripts/avaliar_previsao.py --previsoes previsoes.csv --pedidos exemplos/linha-629/pedidos-de-previsao.csv \
	--chegadas exemplos/linha-629/chegadas-observadas.csv

# Rodar a linha de base no caso principal (aceita múltiplos arquivos em --gps)
python3 scripts/baseline_previsao.py --gps caso-principal/gps-sabado-a.jsonl.xz caso-principal/gps-sabado-b.jsonl.xz \
	--gtfs referencias/gtfs_schedule.zip --pedidos caso-principal/pedidos-de-previsao.csv --saida previsoes-caso-principal.csv

# Baixar os últimos 30 minutos de GPS ao vivo (opcionais: --inicio ISO_UTC, --modo onibus|brt|vlt, --completo)
python3 scripts/baixar_gps.py --minutos 30 --saida gps_agora.jsonl.gz

# Recalcular chegadas observadas (requer numpy; argumentos posicionais conferidos no código)
python3 scripts/chegadas_observadas.py referencias/gtfs_schedule.zip exemplos/linha-629/gps.jsonl.gz chegadas.csv
```

**Atenção ao `.gitignore` da pasta `mobilidade`:** o arquivo [mobilidade/.gitignore](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/.gitignore) ignora `previsoes*.csv` e `gps_agora.jsonl.gz`. Se o time copiar essa pasta para o próprio repositório, precisa verificar o `.gitignore` antes de commitar `previsoes-caso-principal.csv` e `previsoes-caso-adicional.csv`.

## Pontos ambíguos ou divergências na fonte

- **Unidade de `velocidade`:** [mobilidade/DADOS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/DADOS.md) registra explicitamente que a unidade do campo não é documentada pela API (os valores são compatíveis com km/h, mas sem confirmação oficial).
- **Coluna `modo` em `chegadas_observadas.py`:** os arquivos `chegadas-observadas.csv` dos exemplos, os arquivos do histórico e a tabela em [mobilidade/DADOS.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/DADOS.md) têm 9 colunas (sem `modo`), enquanto [scripts/chegadas_observadas.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/chegadas_observadas.py) escreve 10 colunas incluindo `modo` na segunda posição. Isso não quebra [avaliar_previsao.py](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/scripts/avaliar_previsao.py), que lê colunas pelo cabeçalho.
