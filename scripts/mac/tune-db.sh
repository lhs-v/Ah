#!/bin/sh
# 이 Mac의 Ah DB에 거는 성능 설정 — 재서 효과가 확인된 것만 둔다(2026-11-12 Mac 최적화 점검, 근거는 이관 점검 기록 Ah.md).
#
#   scripts/mac/tune-db.sh            # 적용(새 연결부터 — 웹·데몬을 다시 띄우면 집는다. PostgreSQL 재시작은 필요 없다)
#   scripts/mac/tune-db.sh --show     # 지금 걸려 있는 DB 단위 설정
#   scripts/mac/tune-db.sh --reset    # 여기서 건 것만 푼다(서버 기본값으로)
#
# DB 단위(ALTER DATABASE … SET)로 건다 — 서버 전체(postgresql.conf·ALTER SYSTEM)는 건드리지 않는다. 그래서
# DB를 다시 만들면 사라진다: scripts/mac/restore-db.sh가 복원 끝에 이 스크립트를 부른다.
# 결과는 달라지지 않는다(정렬을 어디서 하느냐만 바뀐다). Windows 쪽 서버에는 손대지 않는다.
#
# work_mem 16MB(기본 4MB):
#   홈·/spotlight가 읽는 spotlight_cards 전체 정렬(4,789행·5.9MB)이 4MB를 넘어 요청마다 임시 파일 5.7MB를 디스크에 썼다
#   (external merge). 8MB 이상이면 메모리에서 끝난다 — 그 질의 12.8ms → 5~7ms, 화면 9종 한 바퀴의 임시 파일 5건 → 0건.
#   16MB인 이유: 카드가 계속 쌓이므로 지금 필요량의 2.7배 여유. 연결은 웹 8 + 데몬 3이 전부라 최악에도 수백 MB다(이 Mac 32GB).
#
# 재 보고 **바꾸지 않은 것**(차이가 잡음 안이었다): shared_buffers(128MB vs 512MB — DB 120MB가 통째로 캐시에 있다),
#   random_page_cost·effective_cache_size(계획이 바뀌면 ORDER BY 없는 질의의 행 순서가 달라질 수 있어 이득 없이 걸지 않는다).
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MODE="${1:-apply}"
ENV_FILE="${2:-$ROOT/.env.local}"
[ -f "$ENV_FILE" ] || { echo ".env.local 없음: $ENV_FILE" >&2; exit 2; }
. "$ROOT/scripts/mac/env.sh"
PGBIN="${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}"

eval "$(node --env-file="$ENV_FILE" -e '
  const u = new URL(process.env.DATABASE_URL);
  const q = (s) => "\x27" + String(s).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
  console.log(`DB_NAME=${q(u.pathname.slice(1))}; DB_HOST=${q(u.hostname)}; DB_PORT=${q(u.port || "5432")}`);
')"
case "$DB_HOST" in localhost|127.0.0.1|::1) ;; *) echo "DATABASE_URL의 호스트가 이 기기가 아니다 — 멈춘다" >&2; exit 2 ;; esac
SU="$PGBIN/psql -X -q -v ON_ERROR_STOP=1 -p $DB_PORT -d postgres"

show() {
  $SU -At -v n="$DB_NAME" <<'SQL'
select coalesce((select array_to_string(s.setconfig, ' · ') from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
                 where d.datname = :'n' and s.setrole = 0), '(DB 단위 설정 없음)');
SQL
}

case "$MODE" in
  --show) show ;;
  --reset)
    $SU -v n="$DB_NAME" <<'SQL'
select format('alter database %I reset work_mem', :'n') \gexec
SQL
    echo "풀었다: work_mem"; show ;;
  apply)
    $SU -v n="$DB_NAME" <<'SQL'
select format('alter database %I set work_mem = ''16MB''', :'n') \gexec
SQL
    echo "걸었다(새 연결부터): work_mem 16MB"; show ;;
  *) echo "사용: $0 [--show | --reset]" >&2; exit 2 ;;
esac
