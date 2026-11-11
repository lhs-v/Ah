#!/bin/sh
# PC에서 뜬 pg_dump -Fc 파일을 이 Mac의 PostgreSQL 17에 복원한다(이관 리허설·전환 공용).
#
#   scripts/mac/restore-db.sh <덤프 파일> [.env.local 경로]
#
# 역할·DB 이름·암호는 .env.local의 DATABASE_URL에서 읽는다(값은 출력하지 않는다). DB가 이미 있으면 **지우고 다시 만든다** —
# 복원은 "PC의 그 시점 상태로 덮는다"는 뜻이다. 그래서 웹·데몬이 붙어 있으면 거부한다(먼저 내린다).
#
# PC에서 덤프 뜨기(Git Bash · PC DB는 멈추지 않는다 — pg_dump는 읽기만 하고 한 스냅샷을 본다):
#   "/c/Program Files/PostgreSQL/17/bin/pg_dump" -Fc --no-owner --no-privileges -d "$DATABASE_URL" | ssh macmini 'cat > ~/Claude/_rehearsal/_data/Ah/paperwiki.dump'
#
# 정렬 규칙: PC의 DB는 Korean_Korea.949(Windows 언어 정렬)다. macOS libc의 UTF-8 로케일은 사실상 코드포인트 순이라
# 제목·이름 정렬이 달라진다(대문자가 소문자 앞). 가장 가까운 것이 ICU ko-KR이라 그걸로 만든다.
set -eu
DUMP="${1:?사용: restore-db.sh <덤프 파일> [.env.local 경로]}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${2:-$ROOT/.env.local}"
[ -f "$DUMP" ] || { echo "덤프 없음: $DUMP" >&2; exit 2; }
[ -f "$ENV_FILE" ] || { echo ".env.local 없음: $ENV_FILE" >&2; exit 2; }
. "$ROOT/scripts/mac/env.sh"
PGBIN="${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}"

# DATABASE_URL을 쪼갠다 — 값은 변수로만 다루고 찍지 않는다. psql에는 환경으로 넘긴다(명령줄에 암호가 남지 않게).
eval "$(node --env-file="$ENV_FILE" -e '
  const u = new URL(process.env.DATABASE_URL);
  const q = (s) => "\x27" + String(s).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
  console.log(`DB_USER=${q(decodeURIComponent(u.username))}; DB_PASS=${q(decodeURIComponent(u.password))}; DB_NAME=${q(u.pathname.slice(1))}; DB_HOST=${q(u.hostname)}; DB_PORT=${q(u.port || "5432")}`);
')"
case "$DB_HOST" in localhost|127.0.0.1|::1) ;; *) echo "DATABASE_URL의 호스트가 이 기기가 아니다 — 멈춘다" >&2; exit 2 ;; esac

"$PGBIN/pg_isready" -q -p "$DB_PORT" || { echo "PostgreSQL이 안 떠 있다 — brew services start postgresql@17" >&2; exit 3; }
SU="$PGBIN/psql -X -q -v ON_ERROR_STOP=1 -p $DB_PORT -d postgres"

BUSY="$($SU -At -v n="$DB_NAME" <<'SQL'
select count(*) from pg_stat_activity where datname = :'n' and pid <> pg_backend_pid();
SQL
)"
[ "$BUSY" = "0" ] || { echo "DB $DB_NAME 에 연결 $BUSY 개가 붙어 있다 — 웹·데몬을 먼저 내린다" >&2; exit 4; }

# 역할(있으면 암호만 맞춘다) → DB 새로 만들기.
PGPASS_NEW="$DB_PASS" $SU -v u="$DB_USER" -v n="$DB_NAME" <<'SQL'
\getenv p PGPASS_NEW
select format('create role %I login', :'u') where not exists (select 1 from pg_roles where rolname = :'u') \gexec
select format('alter role %I login password %L', :'u', :'p') \gexec
select format('drop database if exists %I', :'n') \gexec
select format('create database %I owner %I template template0 encoding ''UTF8'' locale_provider icu icu_locale ''ko-KR'' lc_collate ''ko_KR.UTF-8'' lc_ctype ''ko_KR.UTF-8''', :'n', :'u') \gexec
SQL

# 소유자는 덤프에 적힌 이름이 아니라 위 역할로(--no-owner + --role). 한 트랜잭션이 아니라 병렬로 싣는다(색인이 크다).
"$PGBIN/pg_restore" --no-owner --no-privileges --role="$DB_USER" -p "$DB_PORT" -d "$DB_NAME" -j 4 --exit-on-error "$DUMP"
# drizzle 스키마(마이그레이션 원장)도 같은 소유자여야 db:migrate가 읽고 쓴다 — --role로 만들어졌는지 확인만 한다.
"$PGBIN/psql" -X -q -p "$DB_PORT" -d "$DB_NAME" -c "analyze"
"$PGBIN/psql" -X -At -p "$DB_PORT" -d "$DB_NAME" <<'SQL'
select '테이블 ' || count(*) || '개(public)' from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE';
select '소유자가 다른 테이블 ' || count(*) || '개' from pg_tables where schemaname in ('public', 'drizzle') and tableowner <> (select pg_get_userbyid(datdba) from pg_database where datname = current_database());
select '크기 ' || pg_size_pretty(pg_database_size(current_database()));
SQL
echo "복원 끝: $DB_NAME"
