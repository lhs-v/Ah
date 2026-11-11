#!/bin/sh
# 잡 러너 데몬(npm run notes:run)을 launchd 아래에서 띄우는 셰임 — Windows의 scripts/run-hidden.vbs와 같은 자리다.
# launchd(scripts/mac/install-daemon.sh가 등록)가 이 파일을 실행하고, 죽으면 다시 띄운다.
#
# run-hidden.vbs와 같은 계약:
#   - stdout·stderr를 logs/notes-run.log에 덧붙인다(/status/jobs 데몬 칸이 이 파일의 마지막 줄을 읽는다 — src/ops/daemon-log.ts).
#   - 시작할 때 로그가 5MB를 넘으면 1세대(.old)만 남기고 새로 시작한다. 그래서 plist의 StandardOutPath에 맡기지 않고
#     여기서 직접 잇는다(launchd는 회전을 하지 않는다).
#   - 종료 코드를 그대로 돌려준다(exec — launchd가 보는 pid가 npm이고, 그 종료 코드가 `launchctl print`의 last exit code다).
# DB에 붙지 못해 죽는 종류의 실패는 job_runs에 남지 않고 이 로그에만 남는다.
set -eu
cd "$(dirname "$0")/../.."
. scripts/mac/env.sh

[ -f .env.local ] || { echo ".env.local 없음: $(pwd)" >&2; exit 3; }

mkdir -p logs
LOG="logs/notes-run.log"
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" | tr -d ' ')" -gt 5242880 ]; then
  cp -f "$LOG" "$LOG.old"
  rm -f "$LOG"
fi

exec npm run notes:run >> "$LOG" 2>&1
