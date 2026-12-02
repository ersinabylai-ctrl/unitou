#!/usr/bin/env sh
# UniTOU: запуск одной командой на macOS / Linux.  sh start.sh
set -e
cd "$(dirname "$0")"
say() { printf '\n==> %s\n' "$1"; }

PY=""
for c in python3.13 python3.12 python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)' 2>/dev/null; then PY="$c"; break; fi
done
[ -n "$PY" ] || { echo "Нужен Python 3.12+: https://www.python.org/downloads/"; exit 1; }

if [ ! -f .env ]; then
  say "Создаю .env из .env.example"
  SECRET=$("$PY" -c 'import secrets; print(secrets.token_hex(24))')
  sed "s/^SECRET_KEY=.*/SECRET_KEY=$SECRET/" .env.example > .env
fi

say "Устанавливаю зависимости сервера"
[ -x server/.venv/bin/python ] || "$PY" -m venv server/.venv
server/.venv/bin/python -m pip install --disable-pip-version-check -q -r server/requirements.txt

HAS_NPM=0
if command -v npm >/dev/null 2>&1; then
  if node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit((a>22||(a===22&&b>=12)||(a===20&&b>=19))?0:1)'; then HAS_NPM=1
  elif [ -f dist/index.html ]; then echo "Node.js $(node -v) устарел — использую уже собранный интерфейс."
  else echo "Node.js $(node -v) слишком старый. Установите Node.js LTS (22 или 24): https://nodejs.org"; exit 1; fi
fi

if [ "$HAS_NPM" = 1 ]; then
  say "Собираю интерфейс"
  [ -d node_modules ] || npm ci --no-audit --no-fund
  npm run build
elif [ ! -f dist/index.html ]; then
  echo "Нужен Node.js LTS 22 или 24 (https://nodejs.org) или Docker: docker compose up --build"; exit 1
fi

PORT="${PORT:-8000}"
if "$PY" -c "import socket,sys;s=socket.socket();sys.exit(0 if s.connect_ex(('127.0.0.1',$PORT)) else 1)"; then :; else
  echo "Порт $PORT занят — возможно, UniTOU уже запущен: http://127.0.0.1:$PORT"; exit 1; fi
say "UniTOU: http://127.0.0.1:$PORT"
echo "Вход: администрация admin/admin, преподаватель teacher/teacher, студенты — без пароля"
echo "ИИ: впишите ключ в gemini_keys.txt или подключите на сайте. Проверить: admin → «Источники данных» → «Проверить ключи»."
( sleep 4; (command -v open >/dev/null && open "http://127.0.0.1:$PORT") || (command -v xdg-open >/dev/null && xdg-open "http://127.0.0.1:$PORT") ) >/dev/null 2>&1 &
cd server && exec .venv/bin/python -m app.main
