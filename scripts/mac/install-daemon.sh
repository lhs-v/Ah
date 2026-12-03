#!/bin/sh
# launchd 등록 — 잡 러너 상주 데몬(npm run notes:run). Windows의 scripts/register-task.ps1 + add-daemon-watchdog.ps1 자리다.
#
#   scripts/mac/install-daemon.sh            # 등록하고 바로 띄운다(로그인 때마다 자동 시작 · 죽으면 60초 뒤 다시)
#   scripts/mac/install-daemon.sh --status   # 등록·실행 상태
#   scripts/mac/install-daemon.sh --remove   # 내리고 등록을 지운다
#   scripts/mac/install-daemon.sh --print    # 쓸 plist만 보여 준다(아무것도 바꾸지 않는다)
#
# 등록 절차는 웹 서버(install-web.sh)와 같은 한 벌이다 — scripts/mac/launch-agent.sh.
# Windows 예약 작업과 같은 뜻으로 맞춘 것:
#   로그온 트리거              → RunAtLoad (LaunchAgent는 사용자 로그인 때 올라온다)
#   죽으면 1분 뒤 재시작 + 5분 감시 → KeepAlive + ThrottleInterval 60 (어떤 종료든 60초 뒤 다시 띄운다)
#   MultipleInstances=IgnoreNew → launchd는 라벨당 프로세스 하나. 손으로 하나 더 띄워도 pg_try_advisory_lock이 막는다.
#   run-hidden.vbs(창 숨김·로그·5MB 회전) → scripts/mac/run-daemon.sh
# 이 등록은 "프로세스를 언제 띄우나"만 정한다. 무엇을 돌릴지(잡별 켜짐·상한·주기·공급자·시간 창)는 DB의
# llm_policy·job_policy이고 /status/jobs에서 편집한다 — 여기에 러너 인자를 넣지 않는다.
#
# launchd는 SIGTERM 뒤 20초를 기다렸다가 SIGKILL 한다 — 진행 중 LLM 호출은 버려지고, 다음 기동이 미완 회차를 aborted로 닫는다
# (Windows에서 taskkill /T /F로 내리던 것과 같은 결말).
# 라벨 기본값 com.lhs.ah.notes-runner는 저장소 관리자 운영 환경과 같은 값이다 — 다른 기기에서는 겹칠 일이 없어 그대로 써도 된다.
# 바꾸려면 AH_DAEMON_LABEL을 주고, --status·--remove도 같은 라벨로 부른다.
set -eu

LABEL="${AH_DAEMON_LABEL:-com.lhs.ah.notes-runner}"
SHIM="scripts/mac/run-daemon.sh"
EARLY_LOG="logs/notes-run.launchd.log"
PLIST_NOTE="데몬 출력은 run-daemon.sh가 logs/notes-run.log로 잇는다. 여기는 그 전에 셰임이 죽을 때(경로·.env.local 없음)만 찬다."
. "$(dirname "$0")/launch-agent.sh"
DONE_NOTE="로그:   $PROJECT_DIR/logs/notes-run.log  (화면: /status/jobs)"

agent_main "$@"
