# Regras e motivos de desclassificação

Fontes: [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) e [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md).

## Regras gerais

1. **O projeto começa no evento.** O repositório deve ser criado e o primeiro commit feito depois das 10h de 28/11/2026. Bibliotecas, frameworks, APIs e modelos preexistentes podem ser usados, mas a lógica do projeto é construída no dia. O último commit também deve acontecer até o prazo (a abertura falou em 17h30; com o prazo em 18h, o corte de commit passa a ser 18h00, com último merge por volta de 17h45); nem o time nem agentes podem fazer commit após o prazo (dito na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)).
2. **Projeto inédito.** Não pode ter sido apresentado em outro hackathon, aceleradora ou demo day.
3. **Uma entrega por time.** Participação solo ou em times de até 4 pessoas (participação solo confirmada na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)). Cada time entrega um único projeto, enviando os links do repositório e do deploy pelo [formulário de entrega](https://docs.google.com/forms/d/e/1FAIpQLSdBs-RZyUduOSETvLcDPThAwruipFZmi1lCkE7s1FHh0KYNcQ/viewform?usp=publish-editor). Mesmo que o time explore as duas trilhas durante o dia, apenas um projeto é entregue e avaliado pelos jurados (dito na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)). Entregas progressivas são aceitas e vale a versão mais recente até o prazo.
   - Nota para o nosso time: este repositório em formato monorepo (`apps/server`, `apps/app`, `apps/web`) conta como um único projeto entregue.
4. **Prazo final: 18h** (era 17h30 até a mudança de 28/11 às 15h39). Entregas após esse horário são desconsideradas.
5. **Repositório público no GitHub.** Necessário para os jurados revisarem o código e o histórico de commits. Pode virar privado depois do encerramento.
6. **Deploy obrigatório em todas as trilhas.** Link do produto em funcionamento entregue até 18h e acessível até o fim da avaliação. Uma pessoa de fora do time precisa conseguir testar o fluxo principal no próprio computador, sem ajuda da equipe.
7. **Ferramentas de IA liberadas.** O time pode usar qualquer ferramenta de IA para programar.
8. **Um só pódio.** As duas trilhas disputam o mesmo 1º, 2º e 3º lugar, com os mesmos critérios e os mesmos jurados.
9. **Uso responsável de dados.** Usar apenas APIs públicas, dados abertos e dados fornecidos pela organização. Não fazer scraping nem uso indevido de sistemas de terceiros.

## Regras adicionais da Trilha Aberta

Além das regras gerais, a Trilha Aberta exige ([README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md)):

1. **Mesma régua.** Avaliação pelos mesmos 6 critérios da Trilha Prefeitura do Rio, sem nota ou pódio separados.
2. **Ideia pronta, código novo.** A ideia, pesquisa e telas no papel podem vir prontas. Código, prompts, dados tratados e protótipos feitos antes ficam de fora.
3. **Nenhum repositório anterior.** O time não pode ter repositório, público ou privado, com código desse projeto criado antes das 10h de 28/11. Os jurados podem pedir para ver o histórico.
4. **Agente no centro.** O produto precisa de pelo menos um fluxo em que a IA recebe uma tarefa real, usa ferramentas ou dados, decide os passos e entrega um resultado.
5. **Usuário com nome.** O README deve informar quem tem o problema, como resolve hoje e quanto isso custa em tempo ou dinheiro (base para o critério Impacto Real).
6. **Dados permitidos.** Usar apenas dados públicos, sintéticos ou próprios. Proibido usar dados pessoais de terceiros sem autorização.
7. **O que veio pronto.** Listar no README tudo que não foi escrito no dia.
8. **Propriedade do projeto.** Código e ideia continuam com quem construiu.

### O que conta e não conta como fluxo agêntico

Tabela transcrita de [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md):

| Conta | Não conta |
| --- | --- |
| O agente lê documentos, consulta uma base, decide o próximo passo e devolve um resultado conferido | Um chat que responde perguntas em cima de um prompt |
| Vários agentes com papéis diferentes, um revisando o trabalho do outro | Uma chamada de modelo que resume um texto |
| O agente pede confirmação humana quando a decisão é arriscada e registra a resposta | Uma sequência fixa de prompts, sempre na mesma ordem |
| O agente usa ferramentas de verdade, como busca, planilha, API ou banco de dados | A IA só gera o texto da tela |

## Motivos de desclassificação explícitos

A fonte lista explicitamente os seguintes motivos de desclassificação ou desconsideração:

- **Desenvolvimento anterior:** evidência de desenvolvimento antes das 10h de 28/11/2026 ([README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md), regra 1).
- **Atraso na entrega ou commit tardio:** envio após as 18h é desconsiderado ([README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md), regra 4), e fazer commit após o prazo (inclusive por agente; o corte passa a ser 18h00, a abertura citou 17h30) desclassifica o time (dito na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)).
- **Ausência de deploy funcional:** inclusive entregas que rodam apenas em `localhost` ([README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md), regra 6).
- **Resultado simulado como ao vivo:** resultado fixo no código apresentado como se fosse ao vivo ([README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md), regra 6).
- **Vazamento de gabarito na Trilha Prefeitura do Rio:** tentar descobrir as datas reais dos casos principal/adicional ou buscar as chegadas na API ([mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md)).

## Pontos ambíguos na fonte

- **Premiação:** [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) informa que há prêmio em dinheiro, conversa aberta com a Taicor para vagas, conversa com a 1565 para investimento e pódio com 1º, 2º e 3º lugar, mas não informa valores nem como os prêmios se distribuem entre as colocações.
- **Propriedade intelectual na Trilha Prefeitura do Rio:** a regra "Código e ideia continuam com quem construiu" aparece apenas na seção da Trilha Aberta em [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md); não há cláusula equivalente escrita para a Trilha Prefeitura do Rio (embora [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md) informe que ainda não existe edital de contratação).
