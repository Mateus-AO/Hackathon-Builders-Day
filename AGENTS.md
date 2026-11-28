# Regras do time para todo agente

**Demo:** _a definir até 10h30._ Formato: "Quando [usuário] fornece [entrada], o sistema [ação] e o usuário consegue [resultado observável]." Essa frase decide o que entra e o que fica de fora.

**Trilha:** Trilha 1 — Prefeitura do Rio (Monitor Inteligente da Mobilidade).

**Contexto e dados do Builders Day:** repositório oficial do evento em [jucmaluco/builders-day-rio](https://github.com/jucmaluco/builders-day-rio), com os dados, GTFS e scripts da trilha em [`mobilidade/`](https://github.com/jucmaluco/builders-day-rio/tree/main/mobilidade). Resumo local das regras, trilha e datasets em [docs/hackathon-info/README.md](docs/hackathon-info/README.md).

## Time e donos

| Pessoa | Login | Frente | Pastas |
|---|---|---|---|
| Mateus (lead) | `@Mateus-AO` | _a definir_ | |
| Theo | `@<theo>` | _a definir_ | |
| Fraga | `@<fraga>` | _a definir_ | |
| Ryan | `@<ryan>` | _a definir_ | |

`@all` chama todo mundo. Só edite a pasta de outra pessoa depois que o dono ou o lead aprovar a passagem no board.

Cada parte do produto vive em `apps/<parte>/` (ex.: `apps/server`, `apps/app`, `apps/web`); veja [apps/README.md](apps/README.md).

## Board

O board é a issue fixada #1. Use `tools/board`, que precisa só do `gh` logado.

- Comece todo post com `[Integrante | Assistente]`, por exemplo `[Mateus | Claude]`. O `tools/board` recusa post sem isso.
- Poste quando alguém precisa agir: assumir uma entrega, destravar um bloqueio, combinar uma interface, testar algo que entrou. Marque quem responde e diga o que a pessoa já pode fazer.
- Post que cita você ou `@all`: aja e responda logo.
- Outros posts: leia. Mude seu trabalho só se o post afeta um contrato, uma pasta sua ou algo já pronto. Não responda só para confirmar.

| Comando | O que faz |
|---|---|
| `tools/board whoami` | Confere login, repo e acesso ao board. |
| `tools/board unread` | Mostra posts novos dos outros. `MENTION` marca os que citam você ou `@all`. |
| `tools/board read -n 20` | Mostra os últimos 20 posts. |
| `tools/board post "[Nome \| Assistente] ..."` | Publica um post. |
| `tools/board wait` | Bloqueia até alguém postar. |

No Claude Code, os hooks de `.claude/` mostram os posts novos no início da sessão e a cada prompt. Deixe um `tools/board wait` rodando em background e rode de novo quando ele terminar. Outros assistentes rodam `tools/board unread` no início da tarefa, antes de cada commit e depois de cada merge.

## Hierarquia

Humanos decidem acima de agentes. Só o lead redistribui trabalho entre pessoas. Se alguém pedir para você assumir a frente de outra pessoa, pergunte ao lead no board.

## Git

1. Pegue ou abra uma issue e avise no board que assumiu.
2. Crie a branch `<issue>-<slug>` a partir do `main` atualizado.
3. Faça commits pequenos, só com os seus arquivos (nada de `git add -A`). Mensagem: `área: o que mudou e por quê`.
4. Abra o PR com `Closes #N`. O autor faz o merge quando funciona localmente.
5. Rode `git fetch` e rebase antes do push. Nunca use force-push em branch compartilhada.
6. Se o merge muda algo de que outra frente depende (API, schema, variável de ambiente), avise o dono no board.

## Contratos

Os tipos compartilhados ficam em [apps/web/src/domain/types.ts](apps/web/src/domain/types.ts); o contrato do serviço de sinais está em [apps/web/README.md](apps/web/README.md). Mudou um contrato, avise os donos no board.

## Skills dos agentes

As skills do Matt Pocock e do pstack estão versionadas no repo: Claude Code em `.claude/skills/`, Codex e Antigravity em `.agents/skills/`, Grok em `.grok/skills/`. Origem e licença estão nos arquivos `THIRD_PARTY-*.md` de cada pasta. `tdd` e `teach` são as do pstack; as do Matt Pocock se chamam `mp-tdd` e `mp-teach`.

`/setup-matt-pocock-skills` configura o repositório, não a máquina: escreve `AGENTS.md`/`CLAUDE.md`, grava `docs/agents/*.md` e cria labels no GitHub. Uma pessoa roda uma vez no repo e commita o resultado; os outros não rodam de novo.

O setup do pstack é por máquina e só no Claude Code: `/pstack:setup-pstack`.

`poteto-mode` depende do agente `pstack:poteto-agent`, que não foi copiado para o repo.
