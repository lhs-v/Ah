# LaunchAgent 등록 한 벌 — 잡 데몬(install-daemon.sh)과 웹 서버(install-web.sh)가 같이 쓴다(2026-12-03). 직접 실행하지 않는다.
#
# 부르는 쪽이 먼저 정하는 변수:
#   LABEL       LaunchAgent 라벨
#   SHIM        launchd가 실행할 셰임(프로젝트 기준 경로) — 출력은 셰임이 logs/로 직접 잇는다(5MB 회전 — launchd는 회전하지 않는다)
#   SHIM_ARGS   셰임에 줄 인자들(선택 — 빈칸으로 나눈다 · 웹은 포트와 듣는 주소). 값 안에 빈칸·<·>·&가 없게 부르는 쪽이 거른다
#   EARLY_LOG   셰임이 로그를 잇기 전에 죽을 때만 차는 로그(프로젝트 기준 경로)
#   PLIST_NOTE  plist 안 주석 한 줄
#   DONE_NOTE   등록 뒤 알릴 한 줄(로그·화면 위치) — PROJECT_DIR을 쓰려면 이 파일을 불러온 뒤에 정한다
# 그리고 agent_main "$@"을 부른다:
#   (인자 없음) 등록하고 바로 띄운다 — 이미 등록돼 있으면 내렸다가 다시(= 다시 띄우기)
#   --status    등록·실행 상태
#   --remove    내리고 등록을 지운다
#   --print     쓸 plist만 보여 준다(아무것도 바꾸지 않는다)
#
# launchd 쪽 뜻: RunAtLoad(로그인 때 시작) · KeepAlive + ThrottleInterval 60(어떤 종료든 60초 뒤 다시) · 라벨당 프로세스 하나.
# 멈추기: `kill`로는 60초 뒤 되살아난다. 내릴 때는 --remove(또는 launchctl bootout)를 쓴다.
# 주의: LaunchAgent는 그 사용자가 Mac에 로그인해 있어야 돈다(재부팅 뒤 자동 로그인이 꺼져 있으면 로그인할 때까지 안 뜬다).

PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

agent_loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

agent_status() {
  if agent_loaded; then
    launchctl print "$DOMAIN/$LABEL" | grep -E '^\s*(state|pid|last exit code|runs|program|working directory) =' || true
  else
    echo "등록 안 됨: $LABEL"
  fi
}

agent_unload() {
  if agent_loaded; then
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    # bootout은 프로세스가 끝나기 전에 돌아올 수 있다 — 같은 라벨을 곧바로 다시 올리면 "Input/output error"가 난다.
    i=0
    while agent_loaded && [ "$i" -lt 30 ]; do sleep 1; i=$((i + 1)); done
  fi
}

agent_plist() {
  arg_lines=""
  for a in ${SHIM_ARGS:-}; do
    arg_lines="$arg_lines
    <string>$a</string>"
  done
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>$PROJECT_DIR/$SHIM</string>$arg_lines
  </array>
  <key>WorkingDirectory</key><string>$PROJECT_DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Standard</string>
  <!-- $PLIST_NOTE -->
  <key>StandardOutPath</key><string>$PROJECT_DIR/$EARLY_LOG</string>
  <key>StandardErrorPath</key><string>$PROJECT_DIR/$EARLY_LOG</string>
</dict>
</plist>
EOF
}

agent_main() {
  case "${1:-}" in
    --status) agent_status; exit 0 ;;
    --remove)
      agent_unload
      rm -f "$PLIST"
      echo "제거됨: $LABEL"
      exit 0 ;;
    --print) agent_plist; exit 0 ;;
    "") ;;
    *) echo "사용: $0 [--status | --remove | --print]" >&2; exit 2 ;;
  esac

  [ -f "$PROJECT_DIR/.env.local" ] || { echo ".env.local 없음: $PROJECT_DIR" >&2; exit 3; }
  [ -d "$PROJECT_DIR/node_modules" ] || { echo "node_modules 없음 — 먼저 scripts/mac/run.sh npm ci" >&2; exit 3; }
  launchctl print "$DOMAIN" >/dev/null 2>&1 || { echo "$DOMAIN 도메인이 없다 — 이 사용자가 Mac 화면에 로그인해 있어야 한다" >&2; exit 4; }

  mkdir -p "$HOME/Library/LaunchAgents" "$PROJECT_DIR/logs"
  agent_unload

  # 경로에 XML 특수문자가 들면 plist가 깨진다 — 프로젝트 경로에는 없다는 전제를 확인만 한다.
  case "$PROJECT_DIR" in *[\<\>\&]*) echo "프로젝트 경로에 <, >, & 가 있다: $PROJECT_DIR" >&2; exit 5 ;; esac

  agent_plist > "$PLIST"
  plutil -lint "$PLIST" >/dev/null

  launchctl bootstrap "$DOMAIN" "$PLIST"
  launchctl enable "$DOMAIN/$LABEL"

  echo "등록 완료: $LABEL"
  echo "  plist:  $PLIST"
  echo "  프로젝트: $PROJECT_DIR"
  echo "  $DONE_NOTE"
  sleep 2
  agent_status
}
