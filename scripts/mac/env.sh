# macOS 운영 환경 — run.sh·run-daemon.sh가 source 한다(직접 실행하지 않는다).
#
# 왜 필요한가: launchd와 허브(ProjectHub)가 띄우는 프로세스는 로그인 셸을 거치지 않아 PATH가
# /usr/bin:/bin:/usr/sbin:/sbin 뿐이고 LANG도 없다. 그 상태로는
#   - node가 없거나(Homebrew 밖) 기본 node(26)가 잡힌다 — 운영은 PC와 같은 주 버전(24)으로 돈다.
#   - claude·codex CLI를 못 찾는다(src/jobs/llm-exec.ts가 PATH에서 찾는다).
#   - Node 기본 로케일이 en-US가 된다(PC는 ko-KR — 서버가 그리는 toLocaleString 결과가 달라진다).
#   - claude CLI가 키체인의 로그인을 못 읽는다 → 장기 토큰 파일(~/.claude-token)을 환경으로 싣는다.
# 값은 어디에도 출력하지 않는다.

# Node 24 → Homebrew → 사용자 설치 위치(claude·codex 네이티브 설치) → 시스템.
AH_NODE_BIN="${AH_NODE_BIN:-/opt/homebrew/opt/node@24/bin}"
PATH="$AH_NODE_BIN:/opt/homebrew/bin:/opt/homebrew/sbin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export PATH

# PC(한국어 Windows)와 같은 기본 로케일.
LANG="${LANG:-ko_KR.UTF-8}"
export LANG

# claude CLI 인증 — 이미 환경에 있으면 그대로 둔다. 파일은 `export CLAUDE_CODE_OAUTH_TOKEN="…"` 한 줄짜리 셸 조각이다.
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && [ -r "$HOME/.claude-token" ]; then
  . "$HOME/.claude-token"
fi
case "${CLAUDE_CODE_OAUTH_TOKEN:-}" in
  sk-ant-*) export CLAUDE_CODE_OAUTH_TOKEN ;;
  *) unset CLAUDE_CODE_OAUTH_TOKEN ;;   # 자리표시자·빈 값은 싣지 않는다(실으면 키체인 로그인까지 가린다)
esac
