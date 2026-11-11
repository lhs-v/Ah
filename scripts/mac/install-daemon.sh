#!/bin/sh
# launchd 등록 — 잡 러너 상주 데몬(npm run notes:run). Windows의 scripts/register-task.ps1 + add-daemon-watchdog.ps1 자리다.
#
#   scripts/mac/install-daemon.sh            # 등록하고 바로 띄운다(로그인 때마다 자동 시작 · 죽으면 60초 뒤 다시)
#   scripts/mac/install-daemon.sh --status   # 등록·실행 상태
#   scripts/mac/install-daemon.sh --remove   # 내리고 등록을 지운다
#
# Windows 예약 작업과 같은 뜻으로 맞춘 것:
#   로그온 트리거              → RunAtLoad (LaunchAgent는 사용자 로그인 때 올라온다)
#   죽으면 1분 뒤 재시작 + 5분 감시 → KeepAlive + ThrottleInterval 60 (어떤 종료든 60초 뒤 다시 띄운다)
#   MultipleInstances=IgnoreNew → launchd는 라벨당 프로세스 하나. 손으로 하나 더 띄워도 pg_try_advisory_lock이 막는다.
#   run-hidden.vbs(창 숨김·로그·5MB 회전) → scripts/mac/run-daemon.sh
# 이 등록은 "프로세스를 언제 띄우나"만 정한다. 무엇을 돌릴지(잡별 켜짐·상한·주기·공급자·시간 창)는 DB의
# llm_policy·job_policy이고 /status/jobs에서 편집한다 — 여기에 러너 인자를 넣지 않는다.
#
# 멈추기: `kill`로는 60초 뒤 되살아난다. 내릴 때는 --remove(또는 launchctl bootout)를 쓴다.
# launchd는 SIGTERM 뒤 20초를 기다렸다가 SIGKILL 한다 — 진행 중 LLM 호출은 버려지고, 다음 기동이 미완 회차를 aborted로 닫는다
# (Windows에서 taskkill /T /F로 내리던 것과 같은 결말).
# 주의: LaunchAgent는 그 사용자가 Mac에 로그인해 있어야 돈다(재부팅 뒤 자동 로그인이 꺼져 있으면 로그인할 때까지 안 뜬다).
set -eu

LABEL="${AH_DAEMON_LABEL:-com.lhs.ah.notes-runner}"
PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

status() {
  if loaded; then
    launchctl print "$DOMAIN/$LABEL" | grep -E '^\s*(state|pid|last exit code|runs|program|working directory) =' || true
  else
    echo "등록 안 됨: $LABEL"
  fi
}

unload() {
  if loaded; then
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    # bootout은 프로세스가 끝나기 전에 돌아올 수 있다 — 같은 라벨을 곧바로 다시 올리면 "Input/output error"가 난다.
    i=0
    while loaded && [ "$i" -lt 30 ]; do sleep 1; i=$((i + 1)); done
  fi
}

case "${1:-}" in
  --status) status; exit 0 ;;
  --remove)
    unload
    rm -f "$PLIST"
    echo "제거됨: $LABEL"
    exit 0 ;;
  "") ;;
  *) echo "사용: $0 [--status | --remove]" >&2; exit 2 ;;
esac

[ -f "$PROJECT_DIR/.env.local" ] || { echo ".env.local 없음: $PROJECT_DIR" >&2; exit 3; }
[ -d "$PROJECT_DIR/node_modules" ] || { echo "node_modules 없음 — 먼저 scripts/mac/run.sh npm ci" >&2; exit 3; }
launchctl print "$DOMAIN" >/dev/null 2>&1 || { echo "$DOMAIN 도메인이 없다 — 이 사용자가 Mac 화면에 로그인해 있어야 한다" >&2; exit 4; }

mkdir -p "$HOME/Library/LaunchAgents" "$PROJECT_DIR/logs"
unload

# 경로에 XML 특수문자가 들면 plist가 깨진다 — 프로젝트 경로에는 없다는 전제를 확인만 한다.
case "$PROJECT_DIR" in *[\<\>\&]*) echo "프로젝트 경로에 <, >, & 가 있다: $PROJECT_DIR" >&2; exit 5 ;; esac

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>$PROJECT_DIR/scripts/mac/run-daemon.sh</string>
  </array>
  <key>WorkingDirectory</key><string>$PROJECT_DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Standard</string>
  <!-- 데몬 출력은 run-daemon.sh가 logs/notes-run.log로 잇는다. 여기는 그 전에 셰임이 죽을 때(경로·.env.local 없음)만 찬다. -->
  <key>StandardOutPath</key><string>$PROJECT_DIR/logs/notes-run.launchd.log</string>
  <key>StandardErrorPath</key><string>$PROJECT_DIR/logs/notes-run.launchd.log</string>
</dict>
</plist>
EOF
plutil -lint "$PLIST" >/dev/null

launchctl bootstrap "$DOMAIN" "$PLIST"
launchctl enable "$DOMAIN/$LABEL"

echo "등록 완료: $LABEL"
echo "  plist:  $PLIST"
echo "  프로젝트: $PROJECT_DIR"
echo "  로그:   $PROJECT_DIR/logs/notes-run.log  (화면: /status/jobs)"
sleep 2
status
