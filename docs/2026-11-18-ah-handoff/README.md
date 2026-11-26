# Ah 넘겨받기 — 다른 컴퓨터에 설치하기

이 문서는 서재를 넘겨받는 사람과 그 사람의 AI 에이전트(Claude Code·Codex 등)가 같이 읽도록 썼다. 순서대로 따라 하면 이전 주인의 서재 그대로(논문·노트·인용·저자·기관·잡 설정·이력) 자기 컴퓨터에서 돌아간다.

- 명령 예는 macOS·리눅스 셸 기준이 많다. Windows에서도 순서는 같고, OS에 맞게 바꾸는 일은 에이전트가 한다.
- 기준 브랜치는 `master`다(2026-11-25 — 그때까지 운영 줄이던 `graph-spread`를 그대로 합쳤다).
- 코드는 꾸러미의 번들 말고 **원격 저장소**(GitHub `lhs-v/Ah`)에서도 받을 수 있다 — 평소 비공개라 이전 주인이 초대한 계정만 열고, 사내망에서 받을 때만 잠시 공개해 로그인 없이 연다(4.1 · 2026-11-25·26). DB와 PDF·비밀은 저장소에 없다.
- 작성 2026-11-18 · 고침 2026-11-25(원격 저장소 · 기준 브랜치 · arXiv 밖 논문 · 숫자).

## 0. Ah가 무엇인가

Ah(화면 이름 Paper Wiki)는 한 사람이 쓰는 논문 서재다(분야를 가리지 않는다). 논문(arXiv에 없는 학회·저널 논문 포함 — Semantic Scholar가 알면 들어온다)을 넣으면 PDF에서 본문을 뽑고, Semantic Scholar·arXiv·GitHub 같은 곳에서 메타데이터·인용·저자를 모으고, LLM(claude·codex CLI)으로 정리 노트·개념·논문 사이 연결을 만든다. 화면은 홈(스포트라이트 카드), 논문 페이지(PDF·노트), 지도(`/graph`), 기관·저자, 인박스, 상태(`/status`) 등이다. Next.js 웹 서버 하나와 주기 작업을 도는 잡 데몬 하나가 PostgreSQL DB 하나를 같이 쓴다. Claude에 MCP 커넥터로 붙이면 대화에서 다룬 논문이 서재로 들어온다.

## 1. 꾸러미에 든 것

| 파일 | 내용 |
|---|---|
| `ah.bundle` | git 저장소 전체(모든 브랜치와 이력) |
| `paperwiki.dump` | DB 전체(`pg_dump -Fc`, PostgreSQL 17). 논문 622편(2026-11-25)의 본문·메타·노트·인용·저자·기관, 잡 정책과 실행 이력, 마이그레이션 원장(`drizzle` 스키마)까지 |
| `README.md` | 이 안내서 |
| `SHA256SUMS` | 위 세 파일의 체크섬 |

들어 있지 않은 것:

- **PDF**(약 2.2GB). 설치한 뒤 arXiv에서 다시 받는다(8절).
- **비밀 값**: `.env.local`(DB 암호·API 키·MCP 토큰)과 claude·codex CLI 로그인. 받는 사람이 자기 것을 만든다(5절).
- `node_modules`, `.next`(빌드 결과), `logs`. 설치하면서 다시 생긴다.

**DB에 이전 주인의 개인 기록이 들어 있다(12절).** 덤프를 공개하거나 남에게 다시 넘기지 않는다.

## 2. 준비물

반드시 필요한 것:

- **Node.js 24**. 이전 주인은 24로 운영했다. 다른 주 버전은 확인하지 않았다.
- **PostgreSQL 17**(서버와 `pg_restore`). 덤프를 17.11로 떴으므로 `pg_restore`는 17 이상이어야 한다. 확장은 plpgsql뿐이다(pgvector 같은 것은 필요 없다).
- **git**
- 디스크 여유 4GB 안팎(PDF 2.3GB, `node_modules`, 빌드).

있으면 좋은 것(없어도 웹 서버는 뜬다):

- **claude CLI(Claude Code) 또는 codex CLI**, 로그인된 상태로. 정리 노트·개념·검증 같은 LLM 잡과 논문 페이지의 질문·해설이 이 CLI를 부른다. 둘 다 없으면 LLM 기능만 멈추고 나머지는 돈다.
- **Ollama와 `mxbai-embed-large` 모델**(`ollama pull mxbai-embed-large`). 새 논문을 넣을 때 임베딩을 만든다. 없으면 새 논문 인입이 embed 단계에서 실패한다. 이미 들어 있는 622편의 임베딩은 DB에 있으니 다시 만들 필요가 없다.
- **Semantic Scholar API 키**(무료 신청). 없으면 S2 요청이 429로 더 자주 막힌다.
- **GitHub 토큰**. 권한(scope)이 없는 토큰이면 충분하다. 저장소 스타 수확의 요율을 올린다.

## 3. 받은 파일 확인

```sh
shasum -a 256 -c SHA256SUMS      # macOS
sha256sum -c SHA256SUMS          # 리눅스
```

Windows PowerShell은 `Get-FileHash -Algorithm SHA256 <파일>`로 구한 값을 `SHA256SUMS`와 비교한다. 셋 다 맞아야 다음으로 간다.

## 4. 설치 순서

### 4.1 코드

꾸러미의 번들에서:

```sh
git clone ah.bundle Ah
cd Ah
git checkout master
git remote remove origin    # origin이 번들 파일을 가리킨다. 지워도 된다
npm ci
```

또는 원격 저장소에서(평소 비공개 — 이전 주인이 GitHub에서 초대한 계정으로 로그인해 HTTPS로 받는다 · 잠시 공개된 동안에는 로그인 없이 받는다):

```sh
git clone https://github.com/lhs-v/Ah.git Ah
cd Ah
npm ci
```

원격 저장소에는 코드만 있다. DB 덤프(4.3)와 `.env.local`(4.2)·PDF(8절)는 꾸러미나 따로 받은 길로 채운다. 덤프 없이 빈 서재로 시작하려면 4.3을 건너뛰고
빈 DB를 만든 뒤 4.4의 `npm run db:migrate`만 하면 된다(`drizzle/`의 마이그레이션이 처음부터 표를 만든다 — 2026-11-26 기준 81개, 2026-11-25에 빈 DB로 확인).

### 4.2 `.env.local`

프로젝트 루트에 `.env.local`을 만든다. 변수는 5절 표에 있고, 처음에는 `DATABASE_URL`만 있으면 된다. `.env.example`을 복사해 시작해도 된다.

### 4.3 DB 만들고 복원

역할·DB 이름·암호를 이전 주인과 같게 `paperwiki`/`paperwiki`/`paperwiki`(localhost:5432)로 하면 가장 덜 헷갈린다. `npm run db:migrate`가 설정 없이 맞는다(4.4). 다르게 하려면 `DATABASE_URL`만 그에 맞춘다.

**macOS(Homebrew `postgresql@17`)** 는 스크립트 하나로 끝난다.

```sh
sh scripts/mac/restore-db.sh /경로/paperwiki.dump
```

`.env.local`의 `DATABASE_URL`대로 역할과 DB를 만들고(ICU `ko-KR` 정렬), 복원하고, DB 단위 설정(`timezone=UTC` 등)을 건다. 같은 이름의 DB가 있으면 **지우고 다시 만든다**. PostgreSQL 위치는 `PGBIN`(기본 `/opt/homebrew/opt/postgresql@17/bin`)으로 바꾼다.

**다른 OS** 에서는 같은 일을 손으로 한다(슈퍼유저로).

```sh
psql -d postgres -c "CREATE ROLE paperwiki LOGIN PASSWORD 'paperwiki'"
createdb -O paperwiki -T template0 -E UTF8 --locale-provider=icu --icu-locale=ko-KR --locale=C.UTF-8 paperwiki
pg_restore --no-owner --no-privileges --role=paperwiki -d paperwiki -j 4 --exit-on-error paperwiki.dump
psql -d paperwiki -c "ALTER DATABASE paperwiki SET timezone = 'UTC'"
psql -d paperwiki -c "ANALYZE"
```

- ICU `ko-KR`이 안 되면 기본 로케일로 만들어도 된다. 달라지는 것은 DB가 정렬하는 이름 순서뿐이다.
- `--locale=C.UTF-8`은 리눅스용 예다. Windows는 설치본에 있는 로케일 이름을 쓴다.
- `timezone = 'UTC'`는 psql 같은 도구가 앱과 같은 시각을 보게 하려는 것이다(11절 첫 항목). 앱은 연결마다 스스로 UTC로 맞춘다.

### 4.4 마이그레이션 확인

```sh
npm run db:migrate
```

덤프에 마이그레이션 원장(80개, 2026-11-25 꾸러미 기준)이 들어 있으므로 새로 적용할 것이 없어야 정상이다. 오류 없이 끝나면 된다. 더 옛 꾸러미의 덤프면 그 뒤
마이그레이션만 적용된다.

drizzle-kit은 `.env.local`을 읽지 않는다. `DATABASE_URL` 환경 변수를 보고, 없으면 `postgres://paperwiki:paperwiki@localhost:5432/paperwiki`로 붙는다. 다른 이름을 썼다면 환경 변수로 넘긴다.

```sh
DATABASE_URL='postgres://사용자:암호@localhost:5432/DB이름' npm run db:migrate     # PowerShell: $env:DATABASE_URL='…'; npm run db:migrate
```

### 4.5 이어서

빌드와 실행(6절) → LLM 공급자 정하기(7절) → PDF 받기(8절) → 확인(9절) → 필요하면 MCP 커넥터(10절).

## 5. `.env.local` 변수

코드가 읽는 환경 변수 전부다(`src/`·`scripts/`에서 `process.env`를 모두 찾았다).

| 변수 | 필수 | 뜻 | 기본값·메모 |
|---|---|---|---|
| `DATABASE_URL` | 필수 | PostgreSQL 접속 주소. 웹·데몬·스크립트가 쓴다 | 예: `postgres://paperwiki:paperwiki@localhost:5432/paperwiki`. drizzle-kit만은 `.env.local`을 읽지 않는다(4.4) |
| `STORAGE_DIR` | 선택 | PDF 보관 폴더 | `<프로젝트>/storage/pdfs`. 파일 이름은 `<논문 id>.pdf` |
| `MCP_TOKEN` | 선택 | MCP 입구 `/api/mcp/<토큰>`의 비밀 경로 | 비어 있으면 MCP 입구가 404다. 만드는 법은 표 아래 |
| `MCP_HOST` | 선택 | MCP 전용 호스트 이름. 이 호스트로 들어온 요청은 `/api/mcp/…`만 통과한다 | 없으면 `mcp.`로 시작하는 호스트를 MCP 전용으로 본다. 로컬에서만 쓰면 비워 둔다 |
| `PUBLIC_BASE_URL` | 권장 | 서재 주소. MCP `capture_paper` 답에 실리는 논문 링크의 앞부분 | 비우면 이전 주인의 주소(`https://ah.lhs-v.com`)가 나간다. 로컬이면 `http://localhost:3000` |
| `S2_API_KEY` | 선택 | Semantic Scholar API 키 | 없으면 429가 잦다(s2·authors 잡이 "부분"으로 끝나는 일이 는다) |
| `GITHUB_TOKEN` | 선택 | GitHub API 토큰(권한 없는 토큰이면 된다) | 없으면 github 잡의 요율이 낮다 |
| `OLLAMA_EMBED_MODEL` | 선택 | 임베딩 모델 이름 | `mxbai-embed-large`. DB에 든 벡터가 이 모델 것이라 바꾸지 않는다 |
| `OLLAMA_BASE_URL` | 선택 | Ollama 주소 | `http://localhost:11434` |

`.env.local`에 적지 않지만 프로세스 환경에서 읽히는 것:

| 변수 | 뜻 |
|---|---|
| `NODE_ENV`, `NEXT_RUNTIME`, `NEXT_PHASE` | Next.js가 정한다. 같은 DB에 웹 서버를 하나 더 띄울 때만 그쪽에 `NEXT_PHASE=phase-production-build`를 손으로 준다(6.1) |
| `HOME` / `USERPROFILE`, `CODEX_HOME`, `LOCALAPPDATA` | codex CLI의 설정 폴더 찾기. `CODEX_HOME`이 있으면 그것, 없으면 `~/.codex`. Windows는 `LOCALAPPDATA` 밑의 Codex 데스크톱 앱 실행 파일도 찾는다 |
| `PATH` | `node`(24), `claude`, `codex`가 여기서 찾아져야 한다. 서비스로 띄우면 PATH가 짧아지니 꼭 확인한다 |
| `CLAUDE_CODE_OAUTH_TOKEN` | 앱은 읽지 않고 claude CLI에 그대로 넘어간다. 서비스(launchd·systemd·작업 스케줄러) 아래에서 claude 로그인이 안 보일 때 쓴다(7절) |
| `LANG` | 서버가 그리는 날짜·숫자 모양. 이전 주인은 `ko_KR.UTF-8`로 돌렸다(선택) |

`MCP_TOKEN` 만들기(어느 OS든 Node만 있으면 된다):

```sh
node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))"
```

이전 주인의 토큰은 넘어오지 않았다. 새로 만든 값을 쓴다. 토큰이 새면 값을 바꾸고 웹 서버를 다시 띄우면 된다.

## 6. 프로세스와 운영

오래 도는 프로세스는 둘이다. 둘 다 **프로젝트 루트를 작업 폴더로** 띄운다(`logs/`·`storage/`를 상대 경로로 쓴다).

### 6.1 웹 서버

```sh
npm run build      # 코드를 바꾸거나 받은 뒤마다 다시
npm run start      # http://localhost:3000 (다른 포트: npm run start -- -p 3001)
```

웹 서버는 화면만 내주는 것이 아니다. 뜰 때 `src/instrumentation.ts`가 DB에 쓰는 일을 한다.

- 기동 정리 세 가지: 옛 이정표 정리, arXiv ID가 같은 중복 논문 병합, 기본 코퍼스 시드. 모두 여러 번 돌아도 결과가 같다.
- 멈춰 있던 인입 작업 되살리기, 참고문헌이 빠진 논문 채우기(S2에 묻는다 · 기동을 막지 않는다).
- **인입 워커**: 2초마다 `ingest_jobs`를 집어 새 논문을 처리한다(PDF 받기 → 본문 추출 → 메타 → 인용 → 임베딩 …).

그래서 **같은 DB에 웹 서버는 하나**만 띄운다. 미리보기용으로 하나 더 띄워야 하면 그쪽에 `NEXT_PHASE=phase-production-build` 환경 변수를 줘서 위 일을 하지 않게 한다.

### 6.2 잡 데몬

```sh
npm run notes:run                           # 데몬(상주)
npm run notes:run -- --once                 # 돌 수 있는 잡이 없을 때까지 한 바퀴 돌고 끝
npm run notes:run -- --once --job spotlight # 그 잡을 지금 한 번(데몬이 떠 있으면 데몬을 깨워 거기서 돈다)
```

- 19개 잡(LLM 잡과 수확 잡)을 DB의 정책대로 돌린다. 무엇을 언제 얼마나 돌릴지는 인자가 아니라 `/status/jobs` 화면에서 정한다.
- **DB 하나에 데몬 하나.** PostgreSQL advisory lock 7101을 쥐고 돈다. 둘째로 띄운 것은 살아 있는 데몬을 깨우기만 하고 바로 끝난다.
- 30초마다 맥박을 DB에 찍는다. `/status/jobs` 맨 위 "데몬" 칸이 그것을 보여 준다.
- 출력은 `logs/notes-run.log`에 이어 붙인다. 데몬이 죽어 있으면 `/status/jobs`가 이 파일의 마지막 줄을 보여 준다.
- SIGINT·SIGTERM을 받으면 하던 단위를 마치고 끝난다. 다시 띄우면 미완 회차를 정리하고 이어 간다(강제 종료도 안전하다).

### 6.3 자동으로 띄우기(OS별)

어느 OS든 지킬 것은 같다.

- 작업 폴더 = 프로젝트 루트.
- 웹: `npm run build` 다음 `npm run start`.
- 데몬: `npm run notes:run`. 끝나면 60초쯤 뒤 다시 띄운다. **하나만** 등록한다.
- PATH에 `node`(24)·`claude`·`codex`. `LANG=ko_KR.UTF-8`은 선택.
- 데몬 출력을 `logs/notes-run.log`로.

참고할 스크립트:

- **macOS(launchd)** — `scripts/mac/`
  - `env.sh`: PATH(Homebrew Node 24), `LANG`, `~/.claude-token`을 얹는다. 경로는 Apple Silicon Homebrew(`/opt/homebrew`) 기준이니 자기 환경에 맞게 고친다.
  - `run.sh`: 어떤 명령이든 위 환경으로 프로젝트 루트에서 실행한다(`sh scripts/mac/run.sh npm run start`).
  - `run-daemon.sh`: 데몬을 `logs/notes-run.log`로 이어 쓰며 띄운다(5MB를 넘으면 한 세대만 남기고 새로).
  - `install-daemon.sh`: 데몬을 LaunchAgent로 등록한다(로그인 때 시작, 죽으면 60초 뒤 다시, `--status`·`--remove`). 라벨 기본값이 이전 주인 것(`com.lhs.ah.notes-runner`)이니 `AH_DAEMON_LABEL`로 자기 라벨을 준다.
  - `restore-db.sh`, `tune-db.sh`: DB 복원(4.3)과 DB 단위 `work_mem=16MB`.
  - 웹 서버용 LaunchAgent는 저장소에 없다. 이전 주인은 웹을 별도 도구(ProjectHub)로 띄웠다. 같은 모양으로 하나 만들면 된다.
- **Windows(작업 스케줄러)** — PC 시절 것: `scripts/register-task.ps1`(데몬 등록), `scripts/add-daemon-watchdog.ps1`(5분 감시 트리거), `scripts/run-hidden.vbs`(창 없이 실행하며 로그를 남긴다).
- **리눅스(systemd)** — 저장소에 없다. 에이전트가 사용자 유닛 두 개(웹·데몬)를 위 규칙대로 만든다. 예: `WorkingDirectory=<프로젝트>`, `Restart=always`, `RestartSec=60`, 데몬은 `StandardOutput=append:<프로젝트>/logs/notes-run.log`.

이전 주인은 Cloudflare 터널로 바깥에서 접속했다(웹은 Cloudflare Access 뒤, MCP 전용 호스트만 공개). 이것은 이전 주인의 설정이고 필수가 아니다. 이 컴퓨터에서만 쓰면 `http://localhost:3000`으로 충분하다.

## 7. LLM 공급자 정하기

`/status/jobs`의 LLM 정책 카드에서 정한다. 주 공급자(claude 또는 codex), 폴백(주 공급자가 실패하거나 한도에 걸리면 보조 공급자로 한 번 더), 공급자별 모델·effort, 조용한 시간, 하루 총량이 있다. 잡마다 켜고 끄는 스위치와 상한은 아래 잡 표에 있다.

- 덤프에는 이전 주인의 선택이 그대로 들어 있다: **주 공급자 codex, 폴백 켜짐**, 모델은 기본값.
- **claude CLI만 있으면 주 공급자를 claude로 바꾼다.** 주 공급자 CLI가 아예 없으면 폴백으로 넘어가지 않고 "codex CLI 없음"으로 실패한다.
- 둘 다 없으면 잡 표에서 LLM 잡을 꺼 둔다. 수확 잡(S2·GitHub·학회·인용 수 등)은 LLM 없이 돈다.
- 로그인: `claude`를 한 번 실행해 로그인하거나, `codex login`. 서비스로 띄운 데몬은 로그인 정보를 못 찾을 수 있다(macOS 키체인처럼). 그러면 `claude setup-token`으로 장기 토큰을 만들어 데몬 환경의 `CLAUDE_CODE_OAUTH_TOKEN`으로 준다. 이전 주인은 `~/.claude-token`에 `export CLAUDE_CODE_OAUTH_TOKEN="…"` 한 줄을 두고 `scripts/mac/env.sh`가 읽게 했다.
- 확인은 9절 7번(LLM 잡 하나 수동 실행)으로 한다.

## 8. PDF 다시 받기

DB의 `pdf_path`는 이전 주인 컴퓨터의 경로(`C:\…` 또는 `/Users/…`)다. 앱은 이 경로를 그대로 쓰지 않고 **이 컴퓨터의 보관 폴더 + 파일 이름(논문 id)** 으로 풀어서 찾는다. 그러니 PDF만 받아 놓으면 된다.

```sh
npm run pdfs:refetch                          # 셈만: 몇 편이 없고 어느 주소에서 받을지(아무것도 받거나 쓰지 않는다)
npm run pdfs:refetch -- --apply --limit 3     # 3편만 받아 본다
npm run pdfs:refetch -- --apply               # 전부 받는다
```

- PDF가 있는 논문은 455편이다(2026-11-25). 요청 사이 3초씩 쉬므로 최소 25분, 내려받는 시간까지 30분~1시간쯤 걸린다. 웹·데몬이 떠 있어도 된다. 오래 걸리니 백그라운드로 돌리고 끝의 요약을 본다.
- 받을 곳은 수집 입구와 같은 규칙이다: arXiv 논문은 arXiv에서, **arXiv 밖 논문(32편)은 그 논문의 공개 PDF 주소**에서. 둘 다 없으면 "받을 곳이 없다"로 남는다
  (사람이 올린 PDF — 이전 주인 컴퓨터의 파일을 손으로 옮긴다). 공개 PDF 주소가 막혔거나(403) 없어졌으면 다시 두드리지 않고 실패로 남긴다 — 브라우저로 받아
  그 논문 페이지에 올리면 된다.
- PDF가 원래 없는 "서지만 있는 논문"(167편 — 공개 PDF를 얻지 못한 arXiv 밖 논문)은 대상이 아니다. 고장이 아니다.
- 각 arXiv 논문 PDF 첫 쪽에 찍혀 있던 arXiv 판(예: `arXiv:1706.03762v7`)을 그대로 받는다. 그래야 DB에 든 쪽별 본문과 PDF가 맞는다. 판을 모르면 지금의 최신 판을 받는다.
- 일시 실패는 10초·30초·90초 쉬고 다시 한다. 5편이 연달아 실패하면 멈춘다(arXiv나 그 사이트가 막고 있다는 뜻일 수 있다).
- **다시 돌려도 안전하다.** 이미 받은 PDF는 건너뛰므로 끊기거나 실패했으면 그냥 다시 돌린다.
- 받은 파일은 `<보관 폴더>/<논문 id>.pdf`에 놓고 그 논문의 `pdf_path`를 이 컴퓨터 경로로 고친다. 본문 추출·메타·LLM 단계는 다시 돌리지 않는다.
- 끝 코드 0 = 다 받음, 1 = 실패나 멈춤이 있음(요약에 논문별 사유가 있다). Ctrl-C 한 번이면 지금 논문을 마치고 멈춘다.
- `npm run`을 못 쓰는 환경이면 `npx tsx --env-file=.env.local scripts/refetch-missing-pdfs.ts --apply`와 같다.

## 9. 확인 목록

웹과 데몬을 띄우고 PDF를 받은 뒤 차례로 본다.

1. `http://localhost:3000/` — 홈 카드가 보인다.
2. 논문 페이지에서 PDF가 열린다. 빠른 확인: `psql -d paperwiki -Atc "select id from papers limit 1"`로 id를 얻고
   `curl -s -o /dev/null -w '%{http_code} %{content_type}\n' http://localhost:3000/api/papers/<id>/pdf`가 `200 application/pdf`. `404`면 그 논문의 PDF가 아직 없다(8절).
3. `/institutions` — 기관 목록이 뜬다.
4. `/graph` — 지도에 별이 그려진다.
5. `/status/jobs` — 맨 위 "데몬" 칸이 가동이고, 틱이 30초 안쪽이다.
6. 잡 하나 수동 실행: `/status/jobs`의 "스포트라이트" 줄에서 [지금 실행]을 누르면 잠시 뒤 실행 이력에 성공으로 남는다. 터미널로는 `npm run notes:run -- --once --job spotlight`.
7. (LLM을 쓴다면) LLM 잡 하나(예: "정리 노트")를 [지금 실행]으로 돌려 성공하는지 본다. 실패하면 이력의 사유를 보고 7절로 돌아간다.
8. (MCP를 쓴다면) 10절의 확인.

## 10. Claude에 MCP 커넥터로 붙이기(선택)

서재는 MCP 서버(`paper-observatory`)를 내장하고 있다. 도구는 셋이다: `capture_paper`(대화에서 다룬 논문을 서재에 넣는다), `search_library`, `paper_brief`.

1. `.env.local`에 `MCP_TOKEN`(5절)과 `PUBLIC_BASE_URL`을 넣고 웹 서버를 다시 띄운다.
2. 주소는 `<서재 주소>/api/mcp/<MCP_TOKEN>`이다.
3. **같은 컴퓨터의 Claude Code**:
   ```sh
   claude mcp add --transport http --scope user paper-observatory http://localhost:3000/api/mcp/<토큰>
   ```
4. **Claude 앱·claude.ai의 커넥터**는 Anthropic 클라우드에서 붙으므로 인터넷에서 HTTPS로 닿는 주소가 필요하다(Cloudflare Tunnel, Tailscale Funnel, ngrok 등). 바깥에 열 때는 MCP 경로만 연다. 앱은 `MCP_HOST`(없으면 `mcp.`로 시작하는 호스트)로 들어온 요청에 `/api/mcp/…` 말고는 404를 준다. 그러니 `mcp.<자기 도메인>` 같은 전용 호스트로 열고, 서재 화면은 인증 뒤에 두거나 열지 않는다.
5. 확인: 틀린 토큰으로 부르면 본문 없는 404, 맞는 토큰이면 Claude의 도구 목록에 세 도구가 보인다.

## 11. 함정

- **DB 시각은 UTC 벽시계다.** 시각 칸이 `timestamp`(시간대 없음)라 값의 뜻이 그 세션의 시간대에 달려 있다. 앱은 연결마다 UTC로 고정한다(`src/db/pg-options.ts`). 새 스크립트에서 `postgres(...)`를 부르면 반드시 `PG_CONNECTION`을 펼쳐 넣는다(`tests/db/pg-options.test.ts`가 지킨다). postgres.js로 시각 칸을 바로 읽으면 로컬 시간대로 해석해 몇 시간 어긋나니, 문자열로 받거나 비교는 SQL 안에서 한다.
- **npm 11은 패키지 설치 스크립트를 기본으로 막는다**(`npm warn install-scripts esbuild@… (postinstall: node install.js)`). esbuild는 플랫폼 패키지로 그대로 돌므로
  무시해도 된다 — 2026-11-25 원격 저장소에서 받은 새 폴더로 `npm ci` · `npx tsc --noEmit` · 테스트(73파일 796건) · `npm run build`(DB 없이도 된다 — 모든 경로가 동적)를 확인했다.
- **웹·데몬이 도는 중에 `npm install`/`npm ci`를 하지 않는다.** 돌던 프로세스 밑에서 `node_modules`가 바뀌어 죽는다. 둘을 내리고 설치하고, 다시 빌드하고 띄운다.
- **데몬은 하나만 등록한다.** 잠금 덕에 일이 두 번 돌지는 않지만, 감시자 둘이 서로 다시 띄우는 소음이 생긴다.
- **웹 서버를 하나 더 띄우면 인입 워커도 하나 더 돈다.** 둘째에는 `NEXT_PHASE=phase-production-build`(6.1).
- **주 공급자 codex인데 codex가 없으면** LLM 잡이 전부 실패한다(7절).
- **drizzle-kit은 `.env.local`을 안 읽는다**(4.4).
- **코드를 바꾸면 `npm run build`를 다시 한다.** `npm run start`는 마지막 빌드를 내준다.
- **이전 주인 주소가 코드에 기본값으로 남아 있다**: `PUBLIC_BASE_URL` 기본값(`src/capture/urls.ts`), `next.config.ts`의 `allowedDevOrigins`(개발 서버용). `PUBLIC_BASE_URL`만 자기 값으로 주면 된다.
- **S2 키가 없으면** s2·authors 잡이 자주 "부분"으로 끝난다. 다음 회차에 따라잡으니 고장이 아니다.
- **ProjectHub·Cloudflare** 이야기가 문서나 커밋에 나오면 이전 주인의 운영 환경이다. 따라 할 필요 없다.
- 설계 정본은 `docs/ARCHITECTURE.md`다. 에이전트가 코드를 고치기 전에 먼저 읽는다.

## 12. 이전 주인의 개인 기록

덤프에는 서재 내용 말고도 이전 주인이 서재를 쓰며 남긴 기록이 있다(2026-11-25 기준 대략의 행 수).

| 표·칸 | 내용 |
|---|---|
| `paper_captures`(약 710) | Claude 대화에서 어떤 논문을 왜 다뤘는지: 이유 문장(`why`), 주제, 어디서(앱·Code·웹) |
| `papers.why_note`(약 540편) | 논문마다 "왜 보는가" 메모 |
| `entity_visits`(약 80) | 상세 페이지 방문 수 |
| `classify_inbox`(약 1,280) | 인박스에서 승인·거절한 판단 |
| `recommendations`, `interest_profile` | 추천에 보인 반응(수집·관심 없음)과 그것으로 만든 관심 모델 |
| `highlights` | PDF 하이라이트(이 시점에는 0개) |
| `job_runs`, `activity_log`, `llm_policy`, `job_policy` | 잡 실행 이력과 이전 주인의 설정 |

- git 이력의 커밋에는 이전 주인의 이름과 이메일이 들어 있다(원격 저장소에도 같은 이력이 있다 — 평소 비공개, 사내망에서 받을 때 잠시 공개한다 · 2026-11-25·26).
- 홈 스포트라이트와 주간 추천은 처음에 **이전 주인의 관심**을 따른다. 관심 모델이 대화 포착(8주 창, 반감기 14일)과 방문(4주)으로 만들어지기 때문이다. 새 주인의 기록이 쌓이면서 바뀐다.
- 이 기록을 지우고 싶으면 무턱대고 표를 비우지 말고, 에이전트가 `src/db/schema.ts`의 관계를 보고 범위를 정하게 한다. 정리 노트(`paper_notes`)·개념·인용·저자·기관은 서재 자체이니 지우지 않는다.
- 덤프와 이 DB를 돌리는 서버를 공개하거나 남에게 넘기지 않는다.

## 13. 최신으로 올리기(이미 설치된 곳)

원격 저장소에서 코드를 받아 쓰는 곳(예: 사내망)이 새 커밋을 받을 때의 순서다. 서재(DB)는 그대로 두고 코드와 표만 맞춘다.

```sh
git pull                       # 원격 master
npm ci                         # package-lock.json이 바뀌었을 때(바뀌지 않았으면 건너뛴다)
npm run db:migrate             # 새 마이그레이션 적용 — 표·칸 추가와 데이터 보정이 함께 들어 있다. 이미 최신이면 아무것도 안 한다
npm run build                  # 운영 모드(npm run start)로 띄우는 곳만
# 웹 서버와 잡 데몬을 다시 띄운다(6.1·6.2) — 데몬은 돌던 잡이 없을 때(돌던 잡은 끊긴다)
```

- **DB를 손으로 고칠 일은 없다.**
  - 표 바꿈과 옛 데이터 보정은 모두 `drizzle/`의 마이그레이션 SQL에 들어 있다. 손으로 쓴 백필은 생성된 SQL 뒤에 붙어 있다.
  - 마이그레이션은 번호순으로 한 번씩만 적용된다. 적용 기록은 `drizzle.__drizzle_migrations` 표에 있다.
- **LLM이 만든 것**(정리 노트·개념·저자·기관 페이지 절)은 데몬 잡이 규칙을 보고 알아서 다시 만든다. 기준은 프롬프트 버전·원문 해시·새 논문이다.
  - 새 코드가 그 규칙을 바꿨으면 데몬이 돌면서 차례로 갱신한다. 진행은 `/status/jobs`에서 본다.
  - 사람이 [지금 실행]을 누르면 대기 중인 실패도 비우고 바로 돈다.
- **확인**:
  - 9절 목록으로 확인한다.
  - `/status`의 데몬 줄이 최근 시각이어야 한다.
  - `/status/jobs`에 실패가 쌓이지 않아야 한다.
  - 마이그레이션 수는 `select count(*) from drizzle.__drizzle_migrations;`가 `ls drizzle/*.sql | wc -l`과 같아야 한다.

