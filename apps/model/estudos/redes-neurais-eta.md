> Levantamento feito por agente (Antigravity) em 28/11/2026, 15h. As fontes estão citadas no texto; os números dos artigos não foram reconferidos pelo time.

# Pesquisa de Arquiteturas Neurais para Previsão de Tempo de Chegada de Ônibus (Builders Day Rio)

**Contexto do problema e restrições de hoje:**
- **Dados disponíveis:** (1) GPS a cada 30–60 s de toda a frota de ônibus do Rio em **3 sábados de 90 min** (dados oficiais da trilha); (2) **histórico agregado do BigQuery de 2025–2026** (perfis/estatísticas históricas por linha, trecho, faixa horária/dia).
- **Restrição operacional:** treino e validação em **≤ 1h em CPU**, com entrega final do hackathon às 17h30 BRT.
- **Nota de rigor:** todos os números abaixo foram extraídos diretamente das fontes consultadas; quando a tabela numérica exata de um artigo não pôde ser verificada na busca, isso está indicado explicitamente.

---

## Resumo Comparativo

| Arquitetura | Tipo de Entrada | Saída | Viável em ≤1h CPU hoje? | Papel recomendado |
|---|---|---|---|---|
| **DeepTTE** (AAAI 2018) | Sequência bruta de coordenadas GPS + atributos globais | Tempo total + sub-trajetórias (multi-task) | **Não** | Roadmap |
| **WDR** (KDD 2018) | Features tabulares/cruzadas + sequência de links viários | Tempo total da viagem | **Não** (versão completa) | Roadmap (ou versão simplificada tabular+sequência curta) |
| **ConSTGAT** (KDD 2020) | Grafo viário espaço-temporal + janelas locais da rota | Tempo por segmento + tempo total | **Não** | Roadmap |
| **LSTM / GRU por trecho** | Sequência de trechos/paradas anteriores (velocidade, run/dwell time, lags) + contexto | Tempo do próximo trecho ou ETA acumulado | **Parcial / Sim (pequeno porte)** | Experimento secundário hoje (se sobrar tempo) ou Roadmap |
| **MLP Tabular (c/ Embeddings + ResNet/skip)** | Vetor tabular: estado atual do GPS + histórico agregado BigQuery + features de tempo/linha/trecho | Tempo restante até parada (ETA) ou tempo por trecho | **Sim (minutos em CPU)** | **Tentar hoje** (principal arquitetura neural + ensemble com GBDT) |
| **LightGBM / XGBoost (GBDT)** | Mesmo vetor tabular (lida nativamente com faltantes e categóricas) | Tempo restante até parada (ETA) ou tempo por trecho | **Sim (segundos/minutos em CPU)** | **Baseline obrigatório e âncora de produção hoje** |

---

## 1. DeepTTE — *When Will You Arrive? Estimating Travel Time Based on Deep Neural Networks*

- **Referência e repositório:** Wang et al., AAAI 2018. Repositório oficial em PyTorch: `github.com/UrbComp/DeepTTE` (originalmente Python 2.7; há forks atualizados pela comunidade como `oscarhsu/DeepTTE`).
- **Entrada:** Sequência bruta de pontos GPS (`lats`, `lngs`) ao longo da trajetória, distância total (`dist`), além de atributos externos/categóricos (`driverID`, `dateID`, `weekID`, `timeID`). Passa por uma camada **Geo-Conv** (convolução espacial sobre janelas de coordenadas) seguida de **LSTM** para dependência temporal.
- **Saída:** Estimativa do tempo total de viagem + estimativa simultânea de sub-trajetórias via aprendizado multi-tarefa (multi-task learning).
- **Dados no artigo:** Trajetórias GPS de táxis em larga escala: **Chengdu** (~9,74 milhões de trajetórias, 1,4 bilhão de registros GPS de 14.864 táxis, ago/2014, percursos de 2 a 41 km) e **Beijing** (~3,15 milhões de trajetórias, 0,45 bilhão de registros GPS). O repositório traz apenas uma amostra pequena (~1.800 trajetórias em JSON) para teste de pipeline.
- **Resultado relatado (fonte):** No dataset de **Chengdu**, DeepTTE reportou **MAPE = 11,89%**, **MAE = 186,93 s** e **RMSE = 282,55 s** (Wang et al., AAAI 2018, via cópia em `tsinghua.edu.cn` / `aaai.org`).
- **Custo de treino:** Configuração padrão do repositório `UrbComp/DeepTTE`: **100 épocas**, `batch_size = 400`, Adam (`lr = 0.001`), projetado para GPU (`main_train_GPU.py`, embora exista script de CPU). Exige grandes volumes de trajetórias completas para generalizar bem.
- **Viabilidade em 1h em CPU com nossos dados:** **Inviável / desaconselhado hoje.** Três motivos: (1) nossos dados de GPS brutos são apenas 3 janelas de 90 min (amostragem esparsa de 30–60 s), insuficientes para treinar Geo-Conv + LSTM sem *overfitting* severo; (2) DeepTTE não foi desenhado para consumir diretamente agregados tabulares do BigQuery (2025–2026) como sinal principal; (3) em CPU, Geo-Conv + LSTM sobre sequências longas é lento para iterar e ajustar hiperparâmetros em <1h.

---

## 2. WDR — *Wide-Deep-Recurrent (Learning to Estimate the Travel Time)*

- **Referência e repositório:** Wang, Fu & Ye (DiDi AI Labs), ACM SIGKDD 2018. Não há repositório oficial aberto da DiDi; existem reimplementações parciais da comunidade.
- **Entrada:** Combinação de três ramos treinados conjuntamente:
  1. **Wide:** modelo linear sobre features esparsas e cruzamentos de features (memorização de regras históricas).
  2. **Deep:** embeddings densos + MLP sobre atributos globais (região, faixa horária, clima, perfil).
  3. **Recurrent (RNN/LSTM/GRU):** sequência ordenada de *road links* (segmentos viários) ao longo da rota, capturando a dinâmica sequencial do tráfego.
- **Saída:** Tempo total de viagem da rota (frequentemente otimizado diretamente com perda baseada em **MAPE**).
- **Dados no artigo:** Milhões de viagens reais de carros por aplicativo/táxis (floating-car GPS) da DiDi em grandes metrópoles chinesas (como Beijing e Chengdu).
- **Resultado relatado (fonte):** O artigo relata que o WDR superou consistentemente baselines de regressão linear, GBDT, DNN puro e RNN puro em MAPE e MAE nos dados da DiDi (Wang et al., KDD 2018). *Nota: os valores numéricos exatos da tabela do artigo não foram extraídos diretamente na busca e não são estimados aqui.*
- **Custo de treino:** Alto em sua forma original (treinamento conjunto Wide + Deep + LSTM sobre milhões de rotas com sequências longas de *links* viários, exigindo GPU e map-matching viário completo).
- **Viabilidade em 1h em CPU com nossos dados:** **Inviável na forma original** (falta grafo de *links* viários com milhões de viagens mapeadas e tempo de GPU). Contudo, a **ideia do ramo Wide + Deep** (sem o ramo recorrente pesado, ou usando apenas features agregadas de sequência) é diretamente aproveitável em um MLP Tabular com skip connection / embeddings hoje.

---

## 3. ConSTGAT — *Contextual Spatial-Temporal Graph Attention Network*

- **Referência e repositório:** Fang et al. (Baidu Maps), ACM SIGKDD 2020. **Não possui repositório oficial aberto** (integrado à infraestrutura proprietária do Baidu Maps); catalogado em coleções de benchmark como `Bigscity-LibCity`.
- **Entrada:** Grafo da malha viária com relações espaço-temporais conjuntas (atenção em grafo sobre vizinhança espacial e janelas temporais) + contexto local da rota processado por convoluções locais (substituindo RNNs para paralelizar inferência).
- **Saída:** Tempos de viagem por segmento viário em paralelo + tempo total da rota (via multi-task learning).
- **Dados no artigo:** Datasets industriais de trajetórias e malha viária do Baidu Maps em cidades chinesas como **Taiyuan, Hefei e Huizhou** (além de discussões com Beijing/Shanghai).
- **Resultado relatado (fonte):** Superou modelos sequenciais clássicos (incluindo DeepTTE, STANN, DCRNN e variantes de GAT) em **MAPE, MAE e RMSE**, mantendo baixa latência de inferência em produção (Fang et al., KDD 2020). *Nota: os valores numéricos exatos da tabela do artigo não foram extraídos diretamente na busca.*
- **Custo de treino:** Muito alto — requer construção e manutenção de grafo viário completo, séries temporais densas por aresta e treino de Graph Attention Network em GPU.
- **Viabilidade em 1h em CPU com nossos dados:** **Totalmente inviável hoje.** Exige engenharia de grafo viário + séries temporais densas por aresta que não existem nos 3 sábados de 90 min, além de alto custo computacional em CPU.

---

## 4. LSTM / GRU de Tempo por Trecho (Segment-Based Bus Arrival)

- **Referências e repositórios:**
  - Mansurova, Mansurova & Sakhipov, *Bus Arrival Time Prediction via Hybrid LSTM Using GPS-Derived Run and Dwell Times*, VEHITS (2025, pesquisa 2023–2024).
  - Repositórios de referência no GitHub: `niklascp/bus-arrival-convlstm` (ConvLSTM para trânsito) e `Ginushmal/DSE-Project-Bus-Arrival-time-Prediction-GRP29` (pipeline de segmentação e ETA).
- **Entrada:** Tensor 3D `(amostras, time_steps, features)` representando os últimos $k$ trechos/paradas ou intervalos temporais (velocidade média do trecho, tempo de percurso/*run time*, tempo parado em ponto/*dwell time*, *headway* do ônibus anterior), frequentemente concatenado em arquitetura híbrida com features estáticas/contextuais (hora, dia da semana, linha) em camadas densas.
- **Saída:** Tempo de percurso do próximo trecho (ou sequência de trechos até o destino, somados para formar o ETA).
- **Dados nos artigos:** Logs históricos de GPS/AVL de ônibus urbanos segmentados entre paradas consecutivas.
- **Resultado relatado (fonte):** Mansurova et al. (VEHITS 2025, via Semantic Scholar / SciTePress) reportaram em seu Hybrid LSTM com *run* e *dwell times* derivados de GPS: **MAE = 13,4 s**, **RMSE = 24,26 s** e **MAPE = 10,32%**.
- **Custo de treino:** Moderado. Para uma GRU/LSTM pequena (1–2 camadas, 32–64 unidades ocultas, janela curta de 3–5 trechos), o treino em CPU pode levar de **5 a 25 minutos** dependendo do número de amostras. O gargalo real não é só o treino, mas montar sequências limpas e consistentes a partir de GPS de 30–60 s com ruído e paradas irregulares.
- **Viabilidade em 1h em CPU com nossos dados:** **Parcialmente viável (risco médio-alto para hoje).** Como o GPS oficial tem janela de 30–60 s (um ônibus pode cruzar 1–2 paradas entre pings), a estimação de *dwell time* e sequência exata trecho-a-trecho é ruidosa em apenas 3 sábados de 90 min. Além disso, a literatura mostra que LSTMs simples sofrem com variância de tamanho de sequência e frequentemente perdem ou empatam com GBDTs quando há features tabulares fortes.

---

## 5. MLP sobre Atributos Tabulares (com Embeddings / Skip Connections)

- **Referências:** Literatura de ETA tabular de ônibus (redes *feed-forward*/BP-NN/MLP) e benchmarks modernos de dados tabulares (Shwartz-Ziv & Armon, 2021; Grinsztajn et al., 2022).
- **Entrada:** Vetor tabular consolidado por observação `(ônibus, parada-alvo)`:
  - **Sinal em tempo real (GPS dos 3 sábados):** distância restante ao longo do shape, velocidade instantânea e média móvel recente (ex.: últimos 2–5 min), atraso observado até o momento, *headway* / velocidade recente de outros ônibus na mesma linha/trecho.
  - **Sinal histórico (BigQuery 2025–2026):** tempo mediano/médio e percentis (p25, p75, p90) históricos da linha/trecho naquela faixa horária e dia da semana, velocidade histórica do corredor.
  - **Categóricas via Entity Embeddings:** `linha`, `sentido`, `trecho/parada`, `faixa_horária`.
  - **Dica arquitetural:** usar MLP com **BatchNorm/LayerNorm + Dropout + conexão residual (tipo ResNet tabular ou Wide&Deep)** e prever o **resíduo em relação ao tempo histórico/físico** (ex.: `log(y / tempo_base)` ou `y - tempo_base`), reduzindo a sensibilidade a escalas e outliers.
- **Saída:** Tempo restante até a parada (ETA) ou fator multiplicativo/resíduo sobre o tempo histórico.
- **Dados:** Qualquer tabela de exemplos `(estado_atual -> tempo_até_chegada)` montada diretamente dos 3 sábados de GPS + join com o histórico agregado do BigQuery.
- **Resultado relatado (fonte):** Em estudos comparativos de tempo de viagem de ônibus (ex.: XGBoost vs. LightGBM vs. KNN vs. BP Neural Network), MLPs puros tendem a ficar atrás de XGBoost/LightGBM em MAE, RMSE e MAPE devido ao viés de suavidade e sensibilidade a ruído/outliers de GPS (ver seção 6). Porém, Shwartz-Ziv & Armon (2021) mostram que **combinar (ensemble) redes neurais tabulares com XGBoost frequentemente supera o XGBoost isolado**, por capturar representações complementares.
- **Custo de treino:** **Muito baixo.** Em PyTorch em CPU, um MLP/ResNet tabular com 2–3 camadas ocultas (128–256 neurônios) + embeddings treina em **1 a 5 minutos** para dezenas ou centenas de milhares de linhas, permitindo validação cruzada temporal/por sábado e ajuste de hiperparâmetros com folga dentro de 1h.
- **Viabilidade em 1h em CPU com nossos dados:** **Totalmente viável.** É a única arquitetura neural que consome de forma natural e imediata *tanto* os 3 sábados de GPS *quanto* o histórico agregado do BigQuery 2025–2026 sem exigir map-matching viário complexo ou GPU.

---

## 6. Comparações com Gradient Boosting (LightGBM / XGBoost)

- **Referências principais:**
  - Shwartz-Ziv & Armon (2021), *"Tabular Data: Deep Learning is Not All You Need"* (`arxiv.org`).
  - Grinsztajn, Oyallon & Varoquaux (2022), *"Why do tree-based models still outperform deep learning on typical tabular data?"* (NeurIPS 2022, 45 datasets, >20.000 horas de computação).
  - Estudos de ETA/tempo de viagem de ônibus comparando XGBoost, LightGBM, KNN, BP-NN/MLP e LSTM (via Semantic Scholar / ResearchGate).
- **Resultados relatados (fontes):**
  - Em estudo de previsão de tempo de viagem de ônibus estação-a-estação comparando XGBoost, LightGBM, KNN e BP Neural Network, **XGBoost obteve o melhor resultado com MAPE = 11,96%**, superando LightGBM e a rede neural BP (via Semantic Scholar / ResearchGate).
  - Nos benchmarks gerais de dados tabulares (Shwartz-Ziv & Armon, 2021; Grinsztajn et al., 2022), **XGBoost e LightGBM superam consistentemente MLPs, ResNets e Transformers tabulares** em datasets de tamanho médio (~10k–100k linhas), com menor custo de treino e menos sensibilidade a hiperparâmetros.
  - **Por que GBDTs vencem em dados tabulares de ônibus:** (1) modelam descontinuidades e limiares abruptos (ex.: semáforo, congestionamento súbito, horário de pico); (2) são imunes a features pouco informativas e lidam nativamente com valores ausentes (pings de GPS perdidos); (3) não sofrem com invariância a rotação como MLPs.
  - **Quando redes neurais ajudam:** (1) quando há sequências brutas massivas de GPS + grafo viário (DeepTTE, WDR, ConSTGAT); (2) em **ensemble com GBDT** (Shwartz-Ziv & Armon, 2021), onde a combinação MLP + GBDT tende a melhorar o erro final em relação ao GBDT puro.
- **Custo de treino e viabilidade em 1h CPU:** **Excelente (segundos a poucos minutos em CPU).** LightGBM é especialmente rápido em datasets maiores; XGBoost oferece forte regularização L1/L2.

---

## Recomendação Final: O que tentar HOJE vs. ROADMAP

### O que tentar HOJE (≤ 1h em CPU, entrega 17h30 BRT)
1. **Arquitetura neural escolhida para hoje: MLP Tabular com Entity Embeddings + Residual/Wide&Deep (prevendo resíduo sobre o tempo histórico do BigQuery).**
   - **Por quê:** é a única rede neural que (a) treina em poucos minutos em CPU, (b) integra diretamente o histórico agregado do BigQuery (2025–2026) com os sinais de GPS de 30–60 s dos 3 sábados, (c) não quebra com pings esparsos ou faltantes (com imputação simples + flags de ausência), e (d) permite validação limpa (ex.: treinar em 2 sábados, validar no 3º).
   - **Boas práticas rápidas:** perda Huber ou L1/MAE (mais robusta a outliers de GPS que MSE), normalização robusta (`RobustScaler` / `QuantileTransformer`), *early stopping* e previsão do resíduo em relação ao tempo base (distância / velocidade histórica).
2. **Baseline obrigatório e possível campeão de produção: LightGBM (e/ou XGBoost) sobre a mesma tabela de features.**
   - Treina em segundos/minutos em CPU, serve de régua honesta para provar se a rede neural agrega valor, e abre espaço para um **ensemble simples (média ponderada LightGBM + MLP Tabular)**, que a literatura aponta como superior ao GBDT isolado.
3. **Opcional hoje (só se sobrar tempo após MLP + LightGBM validados):** uma **GRU leve** (1 camada, 32 unidades) sobre os últimos 3–5 trechos/pings do veículo, concatenada às features tabulares do BigQuery.

### O que fica para o ROADMAP (pós-hackathon, com mais dados e GPU)
- **WDR (Wide-Deep-Recurrent):** natural evolução do nosso MLP Tabular + BigQuery quando tivermos histórico de trajetórias completas (semanas/meses) mapeadas em *links* viários.
- **DeepTTE:** faz sentido apenas se passarmos a coletar/armazenar milhões de trajetórias GPS brutas em maior frequência e tivermos GPU dedicada para Geo-Conv + LSTM.
- **ConSTGAT:** horizonte de longo prazo (nível operação de mapa da cidade inteira), exigindo grafo viário completo do Rio com séries temporais densas por aresta e infraestrutura de GPU.
