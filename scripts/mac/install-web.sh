#!/bin/sh
# launchd 등록 — 웹 서버(npm run start). 등록 절차는 잡 데몬(install-daemon.sh)과 같은 한 벌이다 — scripts/mac/launch-agent.sh.
#
#   scripts/mac/install-web.sh            # 등록하고 바로 띄운다(로그인 때마다 자동 시작 · 죽으면 60초 뒤 다시)
#   scripts/mac/install-web.sh --status   # 등록·실행 상태
#   scripts/mac/install-web.sh --remove   # 내리고 등록을 지운다
#   scripts/mac/install-web.sh --print    # 쓸 plist만 보여 준다(아무것도 바꾸지 않는다)
#
# 먼저 빌드한다(sh scripts/mac/run.sh npm run build) — 셰임(run-web.sh)은 빌드하지 않는다. 코드를 받은 뒤에는 빌드하고
# 이 스크립트를 다시 부르면 내렸다가 새 빌드로 띄운다(docs/INSTALL.md 4절).
# 같은 DB에 웹 서버는 하나다(docs/INSTALL.md 5.1) — 다른 방법(npm run start 등)으로 띄운 웹이 있으면 먼저 내린다.
# 라벨 AH_WEB_LABEL(기본 local.ah.web) · 포트 AH_WEB_PORT(기본 3000 — 바꾸면 .env.local의 PUBLIC_BASE_URL도 그 주소로).
# --status·--remove도 같은 라벨로 부른다. 출력은 logs/web.log.
set -eu

LABEL="${AH_WEB_LABEL:-local.ah.web}"
SHIM="scripts/mac/run-web.sh"
SHIM_ARG="${AH_WEB_PORT:-3000}"
EARLY_LOG="logs/web.launchd.log"
PLIST_NOTE="웹 출력은 run-web.sh가 logs/web.log로 잇는다. 여기는 그 전에 셰임이 죽을 때(경로·.env.local·빌드 없음)만 찬다."
. "$(dirname "$0")/launch-agent.sh"
DONE_NOTE="로그:   $PROJECT_DIR/logs/web.log  (주소: http://localhost:$SHIM_ARG)"

if [ -z "${1:-}" ] && [ ! -f "$PROJECT_DIR/.next/BUILD_ID" ]; then
  echo "빌드 없음 — 먼저 sh scripts/mac/run.sh npm run build" >&2
  exit 3
fi

agent_main "$@"
