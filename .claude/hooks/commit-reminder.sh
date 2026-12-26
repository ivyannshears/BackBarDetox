#!/bin/bash
# Reminds Claude to commit finished work before ending a turn. Never commits by itself.
input=$(cat)

# Only remind once per turn, so this can never loop.
if printf '%s' "$input" | grep -Eq '"stop_hook_active"[[:space:]]*:[[:space:]]*true'; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0

if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  echo "There are uncommitted changes. If the approved plan is complete, commit your own changes now (CLAUDE.md rule 5). If it is unfinished, or the changes are not yours, don't commit them; tell the user what is uncommitted and why." >&2
  exit 2
fi
exit 0
