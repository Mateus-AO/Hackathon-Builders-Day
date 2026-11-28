# Cronograma e entrega

Fonte principal: [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) e [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md).

## Agenda de sábado, 28 de novembro de 2026

| Horário | Programação |
| --- | --- |
| 9h | Credenciamento e café |
| 9h30 | Abertura e apresentação dos desafios |
| 10h | Formação de times para quem quiser e início dos projetos com mentoria |
| 12h | Almoço |
| 13h | Retomada da mentoria |
| **18h** | **Prazo para enviar os links do repositório público e do projeto no ar pelo formulário de entrega** |
| 18h30 | Apresentação de João Antonio Guarnieri |
| 19h | O júri anuncia os cinco finalistas e os pitches começam em seguida |
| 20h | O júri se reúne para escolher os três vencedores |
| 20h15 | Premiação e início do happy hour |

A agenda acima é a do repo oficial depois da mudança de 28/11 às 15h39 (commit `9dddd6a`). Antes, o prazo era 17h30, os finalistas apresentavam às 18h30 e a premiação era às 19h30.

## Prazo e formulário de entrega

- **Prazo final:** **18h** de 28/11/2026 (era 17h30). Entregas depois desse horário são desconsideradas.
- **Nenhum commit depois do prazo:** nem humano nem feito por agente automatizado. O corte de commit acompanha o prazo e passa a ser **18h00** (a abertura citou 17h30, antes da mudança). Recomendação do time: último merge por volta de **17h45**, para o deploy subir a tempo; formulário enviado às **17h50** e reenviado se entrar algo depois. Passar do horário desclassifica o time (dito na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)).
- **Formulário oficial:** [Formulário de entrega](https://docs.google.com/forms/d/e/1FAIpQLSdBs-RZyUduOSETvLcDPThAwruipFZmi1lCkE7s1FHh0KYNcQ/viewform?usp=publish-editor).
- **O que enviar no formulário:** link do repositório público no GitHub e link do projeto no ar (deploy).
- **Entregas progressivas:** são aceitas. Vale a versão mais recente enviada até as 18h.
- **Quantidade:** uma entrega por time (participação solo ou times de até 4 pessoas; participação solo confirmada na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)).

## Requisitos de repositório e deploy

Conforme a seção de regras em [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md):

- **Criação e primeiro commit:** o repositório deve ser criado e o primeiro commit feito depois das **10h de 28/11/2026**. Projetos com evidência de desenvolvimento anterior são desclassificados.
- **Visibilidade:** o repositório no GitHub deve ser **público** para que os jurados revisem o código e o histórico de commits. O time pode torná-lo privado depois do encerramento.
- **Deploy obrigatório:** até as 18h, em todas as trilhas, o link do produto em funcionamento deve estar entregue e acessível até o fim da avaliação.
- **Formato do deploy:** livre, conforme o usuário (por exemplo, central de operações, serviço, API ou bot).
- **Teste independente:** uma pessoa de fora do time precisa conseguir testar o fluxo principal no próprio computador, sem ajuda da equipe, seguindo o exemplo no README.
- **Credenciais de acesso:** se o deploy exigir login, o time deve enviar o acesso de demonstração aos jurados por um canal privado.
- **Condições que desclassificam no deploy:** entrega sem deploy funcional (inclusive se rodar apenas em `localhost`) ou resultado fixo no código apresentado como se fosse ao vivo.

## Finalistas e apresentações

Conforme a seção de finalistas em [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) e complementos ditos na abertura ([transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)):

- Os jurados testam o fluxo indicado no deploy, avaliam os repositórios elegíveis e selecionam **5 times finalistas**.
- **Janela de triagem (18h às 19h):** os jurados têm cerca de 1 hora para avaliar vinte e poucos projetos e anunciar os 5 finalistas às **19h** (horários do repo oficial atualizado; a abertura falou em 17h30 às 18h30, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)). Por isso, o link de deploy e o exemplo no README precisam permitir teste imediato de um produto completo funcionando, não apenas de um back-end isolado.
- **Formato da apresentação:** cada finalista tem **6 minutos** de apresentação seguidos de perguntas do júri (a abertura falou em **4 minutos de perguntas**, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)).
- O tempo de apresentação não pode ser estourado: aos 6 minutos a apresentação é encerrada.
- Slides são opcionais; explicação verbal e demonstração ao vivo bastam. A organização recomendou preparar a apresentação durante o dia ou na janela entre o prazo e o anúncio dos finalistas (dito na abertura, [transcrição automática](https://anjo.chat/hackathon/builders-day-1565/transcript)).
- **Encerramento e happy hour:** pela agenda atualizada, o júri delibera às 20h e a premiação e o happy hour começam às 20h15 no local.

## Pontos ambíguos na fonte

- **Corte de commit com o novo prazo:** a abertura disse que nenhum commit pode acontecer depois de 17h30. Com o prazo de entrega em 18h, o corte de commit passa a ser 18h00, com último merge por volta de 17h45.
- **Canal privado para envio de login:** [README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/README.md) pede para enviar o acesso de demonstração por um canal privado, mas não especifica qual é esse canal (como e-mail, chat do evento ou campo do formulário).
- **Local exato dos CSVs da Trilha Prefeitura:** [mobilidade/README.md](https://github.com/jucmaluco/builders-day-rio/blob/main/mobilidade/README.md) define os nomes dos arquivos (`previsoes-caso-principal.csv`, `previsoes-caso-adicional.csv`, `eventos.csv`, `decisoes.csv`), mas não especifica em qual pasta do repositório do time eles devem ficar nem se o formulário pede upload separado.
