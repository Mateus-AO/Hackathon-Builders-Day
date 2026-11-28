> Análise feita por agente (Antigravity) em 28/11/2026, 15h05, sobre os arquivos de apps/model/data. Reproduzível lendo os JSON descritos abaixo.

# Comparação da camada de trânsito típico: Oficial vs BigQuery (faixas 600–690)

Análise exploratória comparando:
- **Oficial** (`trafego_tipico.json`): sábados 07, 14 e 21/11/2026, janela 10h00–11h30 (`faixas` 600 a 680, passo 10 min, `min_n = 20`).
- **BQ Sábado** (`trafego_tipico_bq_sabado_manha.json`): sábados de 2025 (27/05/2025–20/11/2026, excluindo sábados de 2026), janela 09h00–12h00 (`faixas` 600 a 690, `min_n = 20`).
- **BQ Dia útil** (`trafego_tipico_bq_dia_util_manha.json`): dias úteis no mesmo período, janela 09h00–12h00 (`faixas` 600 a 690, `min_n = 20`).

---

## 1. Cobertura de quadrículas (faixas 600–690)

| Camada / Interseção | Quadrículas (250 m) | Observação |
|---|---:|---|
| Oficial (`600–680`) | 4.247 | 100% das quadrículas do arquivo |
| BQ Sábado (`600–690`) | 5.810 | 5.919 no arquivo todo |
| BQ Dia útil (`600–690`) | 7.025 | 7.214 no arquivo todo |
| **Oficial ∩ BQ Sábado** | **4.173** | **98,3%** da camada oficial (29.907 pares quadrícula×faixa) |
| **BQ Sábado ∩ BQ Dia útil** | **5.761** | **99,2%** do BQ Sábado (53.930 pares quadrícula×faixa) |

---

## 2. Correlação e diferença mediana de velocidade (km/h)

| Comparação (pares quadrícula×faixa em comum) | Pares | Correlação (Pearson *r*) | Diferença mediana com sinal | Diferença absoluta mediana | Média A vs B | Mediana global A vs B |
|---|---:|---:|---:|---:|---:|---:|
| **Oficial vs BQ Sábado** (`bq_sab − oficial`) | 29.907 | **0,8440** | **−0,22 km/h** | **2,81 km/h** | 22,35 vs 22,65 km/h | 20,60 vs 20,30 km/h |
| **BQ Sábado vs BQ Dia útil** (`bq_util − bq_sab`) | 53.930 | **0,9327** | **−0,33 km/h** | **1,54 km/h** | 24,18 vs 23,39 km/h | 21,73 vs 21,13 km/h |

- O viés sistemático entre a camada oficial (sábados de nov/2026) e o BQ Sábado (2025) é praticamente nulo (−0,22 km/h), com erro absoluto típico de 2,81 km/h e correlação forte (*r* = 0,844).
- Entre BQ Sábado e BQ Dia útil, a correlação espacial/temporal é ainda maior (*r* = 0,933), com dias úteis levemente mais lentos (−0,33 km/h na mediana; diferença absoluta mediana de 1,54 km/h).

---

## 3. Onde a diferença é maior — Top 10 quadrículas (Oficial vs BQ Sábado)

Ordenado por `|mediana(bq_sab − oficial)|` nas faixas em comum (`600–680`). Centro aproximado calculado por:
`lon = -43.2 + (ix + 0.5) * 250 / (111320 * cos(-22.9°))` e `lat = -22.9 + (iy + 0.5) * 250 / 110540`.

| # | Quadrícula (`ix,iy`) | Lat | Lon | Oficial (km/h) | BQ Sáb (km/h) | Diff mediana (`bq − of`) | Faixas | `n` oficial | `n` BQ sáb |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `-3,-17` | -22,93732 | -43,20609 | 35,1 | 103,8 | **+69,7** | 9 | 414 | 3.118 |
| 2 | `-175,8` | -22,88078 | -43,62542 | 0,6 | 65,7 | **+65,1** | 9 | 2.464 | 829 |
| 3 | `-63,-19` | -22,94184 | -43,35237 | 14,8 | 63,6 | **+48,5** | 8 | 236 | 1.314 |
| 4 | `-65,29` | -22,83328 | -43,35725 | 16,1 | 59,1 | **+44,4** | 9 | 992 | 5.750 |
| 5 | `-63,-20` | -22,94410 | -43,35237 | 23,0 | 66,9 | **+43,9** | 2 | 43 | 196 |
| 6 | `-187,2` | -22,89435 | -43,65467 | 52,9 | 9,3 | **−43,6** | 3 | 66 | 302 |
| 7 | `-66,29` | -22,83328 | -43,35968 | 11,0 | 53,2 | **+42,8** | 9 | 779 | 2.750 |
| 8 | `-66,28` | -22,83554 | -43,35968 | 12,5 | 53,7 | **+40,2** | 9 | 507 | 3.720 |
| 9 | `-105,17` | -22,86042 | -43,45476 | 2,1 | 41,8 | **+39,6** | 9 | 4.233 | 10.184 |
| 10 | `11,-2` | -22,90339 | -43,17196 | 0,0 | 39,3 | **+39,3** | 8 | 240 | 691 |

Padrão dos outliers: os maiores desvios concentram-se em pontos específicos com provável salto de GPS/túnel (ex.: `-3,-17` na região do Túnel Rebouças/Cosme Velho com 103,8 km/h no BQ), terminais/pontos de parada com velocidade próxima de zero na amostra oficial (`11,-2` Centro/Praça XV, `-105,17` Bangu, `-175,8` Campo Grande) e trechos de vias expressas/corredores (`-65,29` / `-66,29` / `-66,28` e `-63,-19`).

---

## 4. Conclusão

Sim, a camada BQ Sábado (2025) é confiável como base para sábado de manhã em 2026: cobre 98,3% das quadrículas oficiais, apresenta alta correlação (*r* = 0,844) e viés mediano praticamente nulo (−0,22 km/h, erro absoluto mediano de 2,81 km/h).
O principal cuidado é filtrar ou limitar outliers extremos de velocidade no BQ (como 103,8 km/h em região de túnel) e tratar células de terminal/parada onde a oficial registra ~0 km/h enquanto o BQ mistura veículos em passagem.
Usada como fallback ou prior espacial/temporal (preferindo a camada oficial quando disponível e aplicando teto físico de velocidade), a camada BQ amplia a cobertura de 4.247 para 5.810 quadrículas com baixo risco de distorção.
