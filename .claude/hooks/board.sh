#!/usr/bin/env bash
# Hook do Claude Code: mostra os posts novos do board no início da sessão e a cada prompt.
if ! out="$("$CLAUDE_PROJECT_DIR/tools/board" unread 2>&1)"; then
  echo "Board indisponível agora ($out). Rode tools/board unread depois."
  exit 0
fi
[ -n "$out" ] && printf 'Posts novos no board. Regras no AGENTS.md. MENTION pede ação e resposta.\n%s\n' "$out"
exit 0
