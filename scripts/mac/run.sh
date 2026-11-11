#!/bin/sh
# macOS에서 Ah 명령을 운영 환경으로 실행한다 — 허브(ProjectHub)의 실행 단계와 손 실행이 같이 쓴다.
#   scripts/mac/run.sh npm run build
#   scripts/mac/run.sh npm run start
#   scripts/mac/run.sh npm run db:migrate
# 하는 일은 둘: 프로젝트 루트로 옮기고, env.sh(Node 24 PATH·로케일·claude 토큰)를 얹는다. 명령은 exec로 바꿔 타므로
# 허브가 보는 pid가 곧 npm이다(신호가 그대로 닿는다).
set -eu
cd "$(dirname "$0")/../.."
. scripts/mac/env.sh
[ "$#" -gt 0 ] || { echo "사용: scripts/mac/run.sh <명령> [인자…]" >&2; exit 2; }
exec "$@"
