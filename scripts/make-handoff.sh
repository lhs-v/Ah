#!/bin/sh
# 넘겨주기 꾸러미(2026-11-18) — 다른 사람이 자기 컴퓨터에서 Ah를 처음부터 돌릴 수 있게 코드·DB·안내서를 한 폴더에 담는다.
#
#   sh scripts/make-handoff.sh                       # storage/handoff/<오늘 YYYY-MM-DD>/ 에 만든다
#   sh scripts/make-handoff.sh --out <폴더>            # 다른 곳에(아직 없는 폴더여야 한다)
#   sh scripts/make-handoff.sh --env <env 파일>        # DATABASE_URL을 다른 파일에서 읽는다(기본 .env.local — 시험용 DB 등)
#   sh scripts/make-handoff.sh --allow-uncommitted   # 안내서·PDF 다시 받기(아래 NEEDED)가 master에 없거나 작업 트리와 달라도 만든다
#                                                    # (시험용 — 받는 쪽 번들에는 커밋된 판만 실린다)
#
# 담는 것(이 넷뿐이다):
#   ah.bundle        git bundle --all — 모든 브랜치와 이력. 받는 쪽: git clone ah.bundle Ah && cd Ah && git checkout master
#                    (코드만은 원격 저장소 github.com/lhs-v/Ah에서도 받는다 — 2026-11-25 · 2026-11-26 잠시 공개. DB·PDF·비밀은 저장소에 없다)
#   paperwiki.dump   pg_dump -Fc --no-owner --no-privileges — DB 전체(public + drizzle 마이그레이션 원장). pg_dump는 읽기만 한다
#                    (한 스냅숏 · 이 연결은 default_transaction_read_only=on). 웹·데몬을 내리지 않아도 된다.
#   README.md        안내서(docs/2026-11-18-ah-handoff/README.md — master에 커밋된 판)
#   SHA256SUMS       위 셋의 sha256 — 받는 쪽: shasum -a 256 -c SHA256SUMS (리눅스 sha256sum -c SHA256SUMS)
# 담지 않는 것: .env.local(비밀) · storage/pdfs(PDF 2.2GB — 받는 쪽이 npm run pdfs:refetch로 arXiv에서 다시 받는다) · node_modules · .next · logs.
#   번들은 git 객체뿐이라 무시 파일(.gitignore)이 실릴 수 없다. 그래도 확인한다:
#   ① 이력에 .env·.env.local·storage/·node_modules/·.next/ 경로가 한 번이라도 있었나(있으면 멈춘다).
#   ② .env 파일에서 이름에 KEY·TOKEN·SECRET·PASS가 든 값(12자 이상)·DATABASE_URL 암호(12자 이상)·CLAUDE_CODE_OAUTH_TOKEN이 git 이력
#      (번들에 실리는 객체 전부)·덤프·안내서 어디에 있나(값은 찍지 않는다 — 걸린 변수 이름과 자리만). 걸리면 만든 것을 지우고 멈춘다.
# 커밋 안 된 변경은 번들에 실리지 않는다(git bundle은 커밋만 싣는다) — 추적 파일에 그런 변경이 있으면 알리기만 한다.
# 끝 코드: 0 = 만듦 · 2 = 인자·준비물 오류 · 3 = 커밋 안 된 필수 파일 · 4 = 실리면 안 되는 것이 실림 · 그 밖 = 도구 실패.
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# macOS 운영 환경(Node 24 PATH·로케일) — 있으면 얹는다. 값은 찍지 않는다.
[ -f scripts/mac/env.sh ] && . scripts/mac/env.sh

BRANCH=master # 2026-11-25부터 기준 브랜치(그때까지 운영 줄이던 graph-spread를 그대로 합쳤다)
GUIDE=docs/2026-11-18-ah-handoff/README.md
# 안내서가 기대는 파일 — 번들에 실릴 브랜치에 커밋돼 있고 작업 트리와 같아야 한다(package.json = npm run pdfs:refetch).
NEEDED="$GUIDE scripts/refetch-missing-pdfs.ts src/papers/refetch-pdfs.ts src/papers/pdf-file.ts src/ingest/fetch-pdf.ts package.json"

OUT=""
ENV_FILE="$ROOT/.env.local"
ALLOW_UNCOMMITTED=0
while [ $# -gt 0 ]; do
  case "$1" in
    --out) [ $# -ge 2 ] || { echo "--out 뒤에 폴더" >&2; exit 2; }; OUT="$2"; shift 2 ;;
    --env) [ $# -ge 2 ] || { echo "--env 뒤에 파일" >&2; exit 2; }; ENV_FILE="$2"; shift 2 ;;
    --allow-uncommitted) ALLOW_UNCOMMITTED=1; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "알 수 없는 인자: $1 (--out <폴더> · --env <파일> · --allow-uncommitted)" >&2; exit 2 ;;
  esac
done
[ -n "$OUT" ] || OUT="$ROOT/storage/handoff/$(date +%Y-%m-%d)"
case "$OUT" in /*) ;; *) OUT="$(pwd)/$OUT" ;; esac

say() { echo "[make-handoff] $*"; }
die() { code="$1"; shift; echo "[make-handoff] 멈춤: $*" >&2; exit "$code"; }

# ── 준비물 ─────────────────────────────────────────────────────────────────────────────────────────────
command -v git >/dev/null 2>&1 || die 2 "git이 없다"
command -v node >/dev/null 2>&1 || die 2 "node가 없다"
PGBIN="${PGBIN:-/opt/homebrew/opt/postgresql@17/bin}"
if [ ! -x "$PGBIN/pg_dump" ]; then
  PGBIN="$(dirname "$(command -v pg_dump 2>/dev/null || echo /nonexistent/pg_dump)")"
  [ -x "$PGBIN/pg_dump" ] || die 2 "pg_dump가 없다(PGBIN으로 PostgreSQL bin 폴더를 알려 준다)"
fi
if command -v shasum >/dev/null 2>&1; then SUM="shasum -a 256"; elif command -v sha256sum >/dev/null 2>&1; then SUM="sha256sum"; else die 2 "shasum·sha256sum이 없다"; fi
[ -f "$ENV_FILE" ] || die 2 "env 파일이 없다: $ENV_FILE"
[ ! -e "$OUT" ] || die 2 "이미 있다: $OUT — 지우고 다시 하거나 --out으로 다른 곳을 준다"
case "$OUT" in
  "$ROOT"/*) git check-ignore -q "$OUT/SHA256SUMS" || die 2 "$OUT 가 git 무시 목록 밖이다(.gitignore의 storage/ 확인)" ;;
esac
git rev-parse --verify -q "refs/heads/$BRANCH" >/dev/null || die 2 "브랜치 $BRANCH 가 없다"

# ── 번들에 실릴 브랜치가 안내서·PDF 다시 받기를 갖고 있나 ─────────────────────────────────────────────────────
MISSING=""
for f in $NEEDED; do
  if ! git cat-file -e "$BRANCH:$f" 2>/dev/null || ! git diff --quiet "$BRANCH" -- "$f"; then MISSING="$MISSING $f"; fi
done
if [ -n "$MISSING" ]; then
  if [ "$ALLOW_UNCOMMITTED" = 1 ]; then
    say "주의(시험): $BRANCH 에 없거나 작업 트리와 다른 필수 파일 —$MISSING (받는 쪽 번들에는 커밋된 판이 실린다)"
  else
    die 3 "$BRANCH 에 없거나 작업 트리와 다른 필수 파일 —$MISSING. 커밋한 뒤 다시(시험이면 --allow-uncommitted)"
  fi
fi
DIRTY="$(git status --porcelain --untracked-files=no | wc -l | tr -d ' ')"
[ "$DIRTY" = 0 ] || say "주의: 추적 파일 $DIRTY 개에 커밋 안 된 변경이 있다 — 번들에는 커밋만 실린다"

# ── 이력에 실리면 안 되는 경로 ─────────────────────────────────────────────────────────────────────────────
BAD="$(git rev-list --objects --all | cut -s -d' ' -f2- | grep -E '(^|/)\.env(\.local)?$|^storage/|(^|/)node_modules/|^\.next/' | sort -u | head -5 || true)"
[ -z "$BAD" ] || die 4 "이력에 실리면 안 되는 경로가 있다: $(echo "$BAD" | tr '\n' ' ')"

# ── 만들기(임시 폴더에 다 만든 뒤 이름 바꾸기 — 실패하면 반쪽 꾸러미가 남지 않는다) ───────────────────────────────────
mkdir -p "$(dirname "$OUT")"
TMP="$OUT.partial.$$"
SECRETS="$(mktemp -d "${TMPDIR:-/tmp}/ah-handoff-secrets.XXXXXX")"
chmod 700 "$SECRETS"
cleanup() { rm -rf "$TMP" "$SECRETS"; }
trap cleanup EXIT
trap 'exit 130' INT TERM
mkdir "$TMP"

# DATABASE_URL을 쪼갠다(restore-db.sh와 같은 방식) — 값은 변수로만 다루고 찍지 않는다. 암호는 명령줄이 아니라 환경으로 넘긴다.
# URL 파싱 오류는 잡아서 삼킨다 — Node의 Invalid URL 오류문은 입력(암호 포함)을 그대로 찍는다.
DB_OK=0
eval "$(node --env-file="$ENV_FILE" -e '
  let u;
  try { u = new URL(process.env.DATABASE_URL ?? ""); } catch { console.log("DB_OK=0"); process.exit(0); }
  const q = (s) => "\x27" + String(s).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
  console.log(`DB_OK=1; DB_USER=${q(decodeURIComponent(u.username))}; DB_PASS=${q(decodeURIComponent(u.password))}; DB_NAME=${q(decodeURIComponent(u.pathname.slice(1)))}; DB_HOST=${q(u.hostname || "localhost")}; DB_PORT=${q(u.port || "5432")}`);
')"
[ "$DB_OK" = 1 ] || die 2 "$ENV_FILE 의 DATABASE_URL이 없거나 URL 꼴이 아니다(값은 찍지 않는다)"
export PGHOST="$DB_HOST" PGPORT="$DB_PORT" PGUSER="$DB_USER" PGDATABASE="$DB_NAME" PGPASSWORD="$DB_PASS"
export PGAPPNAME=ah-make-handoff PGOPTIONS="-c default_transaction_read_only=on"

say "git 번들(--all) …"
git bundle create --quiet "$TMP/ah.bundle" --all
git bundle verify --quiet "$TMP/ah.bundle" >/dev/null 2>&1 || die 1 "번들 검증 실패"
git bundle list-heads "$TMP/ah.bundle" "refs/heads/$BRANCH" | grep -q . || die 1 "번들에 $BRANCH 가 없다"
HEADS="$(git bundle list-heads "$TMP/ah.bundle" | wc -l | tr -d ' ')"

say "DB 덤프(pg_dump -Fc · 읽기 전용) — $DB_NAME …"
"$PGBIN/pg_dump" -Fc --no-owner --no-privileges -f "$TMP/paperwiki.dump"
DUMP_TABLES="$("$PGBIN/pg_restore" -l "$TMP/paperwiki.dump" | grep -c ' TABLE DATA ' || true)"
DB_TABLES="$("$PGBIN/psql" -X -At -c "select count(*) from pg_tables where schemaname in ('public', 'drizzle')")"
LEDGER="$("$PGBIN/psql" -X -At -c "select count(*) from drizzle.__drizzle_migrations" 2>/dev/null || echo '?')"
[ "$DUMP_TABLES" = "$DB_TABLES" ] || die 1 "덤프의 표 데이터 $DUMP_TABLES 개 ≠ DB의 표 $DB_TABLES 개"

if git cat-file -e "$BRANCH:$GUIDE" 2>/dev/null && git diff --quiet "$BRANCH" -- "$GUIDE"; then
  git show "$BRANCH:$GUIDE" > "$TMP/README.md"   # 번들에 실린 판과 같은 안내서
else
  [ -f "$GUIDE" ] || die 2 "안내서가 없다: $GUIDE"
  cp "$GUIDE" "$TMP/README.md"                   # --allow-uncommitted(시험) — 작업 트리의 안내서
fi

# ── 비밀 값 찾기 — 값은 파일(0600·임시 폴더)로만 건네고 찍지 않는다 ─────────────────────────────────────────────
ENV_FILE="$ENV_FILE" SECRETS="$SECRETS" node -e '
  const fs = require("node:fs"), path = require("node:path"), { parseEnv } = require("node:util");
  const vars = parseEnv(fs.readFileSync(process.env.ENV_FILE, "utf8"));
  const out = {};
  for (const [k, v] of Object.entries(vars)) if (/(KEY|TOKEN|SECRET|PASS)/i.test(k) && String(v).trim().length >= 12) out[k] = String(v).trim();
  try { const pw = decodeURIComponent(new URL(vars.DATABASE_URL ?? "").password); if (pw.length >= 12) out.DATABASE_URL_PASSWORD = pw; } catch {}
  const t = (process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "").trim();
  if (t.length >= 12) out.CLAUDE_CODE_OAUTH_TOKEN = t;
  for (const [k, v] of Object.entries(out)) fs.writeFileSync(path.join(process.env.SECRETS, k), v, { mode: 0o600 });
'
LEAKS=""
CHECKED=0
for f in "$SECRETS"/*; do
  [ -f "$f" ] || continue
  CHECKED=$((CHECKED + 1))
  NAME="$(basename "$f")"
  # 번들에 실리는 것 = refs에서 닿는 객체 전부(커밋 메시지·트리·파일 내용). 닿지 않는 객체(스테이징만 된 것 등)는 번들에 없다.
  if git rev-list --objects --all | cut -d' ' -f1 | git cat-file --batch | LC_ALL=C grep -a -F -q -f "$f"; then LEAKS="$LEAKS $NAME(git 이력)"; fi
  if "$PGBIN/pg_restore" -f - "$TMP/paperwiki.dump" | LC_ALL=C grep -a -F -q -f "$f"; then LEAKS="$LEAKS $NAME(덤프)"; fi
  if LC_ALL=C grep -a -F -q -f "$f" "$TMP/README.md"; then LEAKS="$LEAKS $NAME(안내서)"; fi
done
[ -z "$LEAKS" ] || die 4 "비밀 값이 실려 있다 —$LEAKS. 만든 것은 지웠다(값은 찍지 않는다)"

(cd "$TMP" && $SUM ah.bundle paperwiki.dump README.md > SHA256SUMS)
LIST="$(LC_ALL=C ls -A "$TMP" | tr '\n' ' ')"
[ "$LIST" = "README.md SHA256SUMS ah.bundle paperwiki.dump " ] || die 4 "꾸러미에 예상 밖의 파일: $LIST"

mv "$TMP" "$OUT"
say "만듦: $OUT"
(cd "$OUT" && du -h ah.bundle paperwiki.dump README.md SHA256SUMS | sed 's/^/    /')
say "번들 refs $HEADS 개($BRANCH = $(git rev-parse --short "refs/heads/$BRANCH")) · 덤프 표 $DUMP_TABLES 개(public + drizzle) · 마이그레이션 원장 $LEDGER 행"
say "비밀 값 $CHECKED 개를 git 이력·덤프·안내서에서 찾아봤다 — 없음. 받는 사람에게 이 폴더째 넘긴다(README.md부터 읽는다)."
