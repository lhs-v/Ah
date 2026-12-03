#!/bin/sh
# 웹 서버(npm run start)를 launchd 아래에서 띄우는 셰임 — scripts/mac/install-web.sh가 등록하고, 죽으면 launchd가 다시 띄운다.
# run-daemon.sh와 같은 계약:
#   - stdout·stderr를 logs/web.log에 덧붙인다. 시작할 때 로그가 5MB를 넘으면 1세대(.old)만 남기고 새로 시작한다.
#   - 종료 코드를 그대로 돌려준다(exec — launchd가 보는 pid가 npm이다).
# 빌드는 하지 않는다 — 코드를 받은 뒤에는 `npm run build` 하고 install-web.sh를 다시 부르면 새 빌드로 뜬다(docs/INSTALL.md 4절).
# 인자 = 포트(기본 3000) · 듣는 주소(선택 — 없으면 next start 기본, 모든 네트워크 인터페이스). Next는 서버를 연 뒤에 .env 파일을 읽어서
# .env.local의 PORT로는 포트를 바꿀 수 없다 — 그래서 인자로 받는다(install-web.sh의 AH_WEB_PORT·AH_WEB_HOST).
set -eu
cd "$(dirname "$0")/../.."
. scripts/mac/env.sh

PORT_ARG="${1:-3000}"
HOST_ARG="${2:-}"
[ -f .env.local ] || { echo ".env.local 없음: $(pwd)" >&2; exit 3; }
[ -f .next/BUILD_ID ] || { echo "빌드 없음 — 먼저 sh scripts/mac/run.sh npm run build: $(pwd)" >&2; exit 3; }

mkdir -p logs
LOG="logs/web.log"
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" | tr -d ' ')" -gt 5242880 ]; then
  cp -f "$LOG" "$LOG.old"
  rm -f "$LOG"
fi

if [ -n "$HOST_ARG" ]; then
  exec npm run start -- -p "$PORT_ARG" -H "$HOST_ARG" >> "$LOG" 2>&1
fi
exec npm run start -- -p "$PORT_ARG" >> "$LOG" 2>&1
