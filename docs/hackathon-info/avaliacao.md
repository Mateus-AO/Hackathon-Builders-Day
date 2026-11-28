# Critérios de avaliação

Fontes: [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) e [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md).

## Pesos e cálculo da nota final

Cada critério recebe nota de 1 a 5 e é multiplicado pelo peso correspondente, somando até 100 pontos:

`Nota final = (Impacto Real × 6) + (Fluxo Agêntico × 4) + (Produto × 3) + (Engenharia × 3) + (Ideia × 2) + (Apresentação × 2)`

| # | Critério | Multiplicador | Peso (nota máx.) | Pergunta central |
| --- | --- | --- | --- | --- |
| 1 | Impacto Real | × 6 | 30 | O usuário usaria isso hoje para gerar impacto real? |
| 2 | Fluxo Agêntico | × 4 | 20 | Os agentes fazem o trabalho de verdade, com ferramentas, decisão e revisão humana? |
| 3 | Produto | × 3 | 15 | O usuário consegue concluir a tarefa e entender o resultado? |
| 4 | Engenharia | × 3 | 15 | Qual a qualidade técnica da solução e sua escalabilidade para produção? |
| 5 | Ideia | × 2 | 10 | Esquecendo o produto, quão inovadora e eficaz é a ideia? |
| 6 | Apresentação | × 2 | 10 | O quão bem o protótipo e a história foram apresentados? |
| | **Total** | | **100** | |

- **Desempate:** vence a maior nota em Impacto Real.
- **Quem é o usuário em cada trilha:** na Trilha Prefeitura do Rio, quem o time escolher entre as pessoas que enfrentam o problema de mobilidade (antes da mudança de 28/11, o cidadão e o servidor que opera o serviço); na Trilha Aberta, o usuário nomeado pelo time no README.
- **Metas da Prefeitura na Trilha 1:** não são nota de corte. A nota do script de previsão serve como evidência para os jurados dentro da rubrica geral, e não como pontuação automática ([mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md)).

## Rubrica de 1 a 5

### 1. Impacto Real (peso 30, multiplicador × 6)

| Nota | Descritor |
| --- | --- |
| 5 | Pronto para usar como está; geraria impacto relevante imediato. |
| 4 | Usaria em produção, fazendo melhorias; impacto claro e mensurável. |
| 3 | Usaria em piloto pequeno; impacto incremental. |
| 2 | Usaria com muito esforço e adaptação; impacto duvidoso. |
| 1 | Não usaria; não está pronto ou não gera impacto. |

### 2. Fluxo Agêntico (peso 20, multiplicador × 4)

| Nota | Descritor |
| --- | --- |
| 5 | Agentes executam a tarefa de ponta a ponta; cada decisão é rastreável; sabem quando chamar o humano. |
| 4 | Várias etapas e ferramentas; o agente confere o próprio resultado; revisão humana bem encaixada. |
| 3 | Um agente funcional com ferramentas; pouca verificação; o humano corrige no fim. |
| 2 | Sequência fixa de prompts; a IA não decide nenhum passo. |
| 1 | Chat em cima de um prompt; IA decorativa. |

### 3. Produto (peso 15, multiplicador × 3)

O jurado testa o exemplo do README no papel do usuário indicado e julga o formato de acordo com o público (uma API pode servir a um desenvolvedor; um bot pode servir a um passageiro). A regra 6 define a elegibilidade antes desta nota.

| Nota | O que o jurado observou ao usar o produto |
| --- | --- |
| 5 | O usuário identifica como começar, conclui a tarefa na primeira tentativa e sabe como usar o resultado no seu trabalho. |
| 4 | O usuário conclui a tarefa e entende o resultado. Um detalhe de navegação, linguagem ou formato exige atenção extra. |
| 3 | O usuário conclui a tarefa seguindo o exemplo do README. Precisa consultar as instruções de novo para interpretar a saída ou decidir o próximo passo. |
| 2 | O usuário chega ao resultado, mas precisa tentar várias vezes ou reorganizar a saída para conseguir usá-la. |
| 1 | O fluxo executa, mas a experiência é tão confusa que o usuário teria dificuldade para reconhecer o resultado ou agir com base nele. |

### 4. Engenharia (peso 15, multiplicador × 3)

| Nota | Descritor |
| --- | --- |
| 5 | Pronto para produção; escalável, auditável, generalizável a outros casos. |
| 4 | Robusto, auditável, lida com dado ruidoso; caminho claro pra produção. |
| 3 | End-to-end funcionando; reprodutível; precisa de retrabalho pra escalar. |
| 2 | Funciona no caso feliz; frágil com dado sujo; longe de produção. |
| 1 | Não funciona fora do cenário ensaiado; alucina; quebra com dado real. |

### 5. Ideia (peso 10, multiplicador × 2)

| Nota | Descritor |
| --- | --- |
| 5 | Genuinamente nova; faz repensar o problema; insight raro. |
| 4 | Criativa, com ângulo original que destrava o problema. |
| 3 | Sólida mas previsível; raciocínio defensável. |
| 2 | Pequena variação do que já foi tentado. |
| 1 | Trivial; já existe; sem ângulo novo. |

### 6. Apresentação (peso 10, multiplicador × 2)

| Nota | Descritor |
| --- | --- |
| 5 | Pitch impecável; demo ao vivo impressiona; honesto sobre hoje vs. próximos passos. |
| 4 | Narrativa envolvente; demo ao vivo convincente; conexão com a dor real. |
| 3 | Clara mas sem brilho; demo ao vivo funcionou no básico. |
| 2 | Narrativa fraca; demo gravada escondendo problemas. |
| 1 | Sem narrativa; demo falhou ou não houve; estourou o tempo. |

## Esclarecimentos da abertura sobre os critérios

Pontos adicionais explicados pela organização na abertura (dito na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)):

- **Impacto Real (30 pontos):** critério duplo que mede quão pronto o produto está para ser ligado amanhã funcionando e qual o impacto real gerado.
- **Fluxo Agêntico (20 pontos):** usar agentes de IA apenas para construir o código não garante nota aqui; os agentes precisam atuar em produção dentro da aplicação (tratando dados ou interagindo em operação).
- **Engenharia (15 pontos):** a avaliação técnica conta também com ajuda de IA, observando se a arquitetura foi pensada, é escalável e se integra a outros sistemas, em contraste com código gerado sem critério.
- **Perguntas do júri (Q&A):** além da apresentação de 6 minutos, há 4 minutos de perguntas sobre o projeto; quem apresenta sem entender o que construiu perde pontos.

## Pontos ambíguos na fonte

- **Critério Apresentação na seleção dos finalistas:** [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) diz que os jurados selecionam 5 finalistas após testar o deploy e avaliar os repositórios, e que esses 5 finalistas apresentam às 18h30. A fonte não explicita se a pré-seleção considera apenas os 5 primeiros critérios (90 pontos) ou se o vídeo demo opcional entra nessa etapa.
