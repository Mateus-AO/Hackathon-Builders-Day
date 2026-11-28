# Projetos

Cada projeto do time vive na própria subpasta: `projects/<nome-do-projeto>/`.

- Cada subpasta tem o próprio `README.md`, dizendo o que o projeto faz e como rodar.
- Dependências e configuração ficam dentro da subpasta (`package.json`, `pyproject.toml`, `.env.example` etc.), nunca na raiz.
- Rode os comandos de dentro da subpasta: `cd projects/<nome-do-projeto>` antes de instalar, testar ou subir o projeto.
- Use um nome curto em kebab-case, por exemplo `projects/painel-frota/`.
