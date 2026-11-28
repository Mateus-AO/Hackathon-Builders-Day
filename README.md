# koé · Hackathon-Builders-Day

**[▶ Abrir o koé](https://hackathon-builders-day.vercel.app)**: rotas de ônibus, metrô e VLT no Rio que desviam de interdições e riscos. Funciona no celular e no computador, sem login.

Projeto do time no Builders Day 1565 × Taicor (28/11/2026). Tema: como os dados da frota podem melhorar o transporte no Rio.

**Demo:** _a definir no kickoff._ A frase da demo fica no topo do [AGENTS.md](AGENTS.md).

**Partes do produto:** cada parte (servidor, app, web) vive em `apps/<parte>/`; veja [apps/README.md](apps/README.md).

## Começar

1. Instale o [gh](https://cli.github.com) e rode `gh auth login`.
2. Clone o repositório e confira o acesso ao board:

   ```sh
   git clone https://github.com/Mateus-AO/Hackathon-Builders-Day.git
   cd Hackathon-Builders-Day
   tools/board whoami
   ```

3. Leia o [AGENTS.md](AGENTS.md). Ele traz os donos de cada pasta, as regras do board e o fluxo de Git.

## Contexto e trilha

- **Trilha escolhida:** Trilha 1 — Prefeitura do Rio (Monitor Inteligente da Mobilidade).
- **Repositório oficial do Builders Day:** [https://github.com/jucmaluco/builders-day-rio](https://github.com/jucmaluco/builders-day-rio)
- **Desafio e dados de mobilidade:** [https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade)
- **Resumo local do evento:** [docs/hackathon-info/README.md](docs/hackathon-info/README.md) ([trilhas](docs/hackathon-info/trilhas.md), [dados e recursos](docs/hackathon-info/dados-e-recursos.md), [regras](docs/hackathon-info/regras.md), [avaliação](docs/hackathon-info/avaliacao.md)).

## Rodar a demo

**No ar:** https://hackathon-builders-day.vercel.app (para rodar localmente, veja [apps/web/README.md](apps/web/README.md)).

_A definir._ Esta seção vai listar os comandos para rodar a versão final com a entrada de exemplo.

## Dados

Os dados oficiais da trilha de mobilidade (acervos `caso-principal` e `caso-adicional`, 5 linhas de exemplo com gabarito, histórico de 3 sábados, `gtfs_schedule.zip` e scripts de baseline/avaliação) estão no repositório do evento em [jucmaluco/builders-day-rio/mobilidade](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade). Veja o detalhamento dos arquivos, problemas conhecidos e APIs ao vivo em [docs/hackathon-info/dados-e-recursos.md](docs/hackathon-info/dados-e-recursos.md).
