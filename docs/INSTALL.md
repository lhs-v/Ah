# Ah 설치·운영 안내서

이 문서 하나로 **새로 설치하기**(2절), **서재 옮기기**(3절 — 다른 설치본에서 만든 꾸러미로), **최신으로 올리기**(4절)를 한다. 사람과 그 사람의 AI 에이전트(Claude Code·Codex 등)가 같이 읽도록 썼다. 단계마다 `확인`이 있다 — 에이전트는 확인이 맞을 때만 다음 단계로 간다.

- 명령은 macOS(Apple Silicon · Homebrew) 기준이다. 다른 OS도 순서는 같고, 명령을 OS에 맞게 바꾸는 일은 에이전트가 한다.
- 기준 브랜치 `master` · 저장소 `github.com/lhs-v/Ah`(공개 — 2026-12-03부터 · MIT). DB·PDF·비밀 값은 저장소에 없다.
- 2026-12-02 고침 — 옛 안내서 `docs/2026-11-18-ah-handoff/README.md`(서재 옮기기 중심)를 이 문서로 합치고 새로 설치하기를 더했다.

## 0. 에이전트에게 맡기기

새로 설치할 때는 에이전트에게 이렇게 부탁한다.

```
이 저장소(Ah)를 docs/INSTALL.md 1~2절대로 이 컴퓨터에 설치해 줘.
단계마다 '확인'이 맞는지 보고 다음으로 가고, 막히면 그 단계와 출력 끝 20줄을 보여 줘.
.env.local·토큰 같은 비밀 값은 화면에 찍지 마.
```

설치 중에 에이전트가 사용자에게 **물어보고 정할 것**은 넷이다. 에이전트는 이것을 묻지 않고 넘어가지 않는다.

| 물을 것 | 언제 | 고르면 |
|---|---|---|
| 기본 코퍼스로 시작할까, 빈 서재로 시작할까 | 2.2(웹을 처음 띄우기 전) | 빈 서재면 `.env.local`에 `SEED_CORPUS=off` — 나중에 넣고 싶으면 `npm run corpus:seed` |
| LLM은 claude와 codex 중 무엇을 쓰나 | 2.5 | 주 공급자를 그것으로(없는 CLI를 주 공급자로 두면 실패한다) |
| 웹 서버와 잡 데몬을 로그인 때 자동으로 띄울까 | 2.6·2.7 | 자동이면 `install-web.sh`·`install-daemon.sh`로 LaunchAgent 등록 · 아니면 손으로 `npm run start`·`npm run notes:run`. MCP 커넥터(아래 질문)를 쓰면 웹이 늘 떠 있어야 한다. 웹은 기본으로 같은 망에도 열린다 — 이 컴퓨터에만 열려면 `AH_WEB_HOST=127.0.0.1`(2.6) |
| Claude 대화에서 다룬 논문을 서재로 보내는 MCP 커넥터를 쓸까 | 2.2(나중에 정해도 된다 — 그때는 5.5) | 쓰면 2.2에서 `MCP_TOKEN`을 넣고 5.5 — 같은 컴퓨터의 Claude Code면 명령 한 줄, claude.ai·Claude 앱이면 바깥에서 닿는 HTTPS 주소가 필요하다 |

- 다른 설치본의 서재를 옮겨 올 때: "docs/INSTALL.md 3절대로 꾸러미 폴더 `<경로>`를 복원해 줘."
- 이미 설치된 곳을 최신으로: "docs/INSTALL.md 4절대로 올려 줘."
- 코드를 고치는 일을 맡길 때는 에이전트가 먼저 [`AGENTS.md`](../AGENTS.md)(일하는 규칙)와 [`ARCHITECTURE.md`](ARCHITECTURE.md)(구조)를 읽는다.

## 1. 준비물

| | 무엇 | 없으면 |
|---|---|---|
| 필수 | Node.js 24 · PostgreSQL 17 · git · 인터넷(arXiv · Semantic Scholar · paperswithcode.co · Hugging Face) | 돌지 않는다 |
| 사실상 필수 | Ollama와 `mxbai-embed-large` 모델(임베딩) | 논문은 들어오지만 임베딩이 빠진다 — 비슷한 논문·앵커 배치·추천·개념 정리가 빈다. 웹을 처음 띄우기 **전에** 켠다(2.6) |
| 사실상 필수 | claude CLI(Claude Code) · codex CLI · agy(Antigravity CLI — macOS · Linux) 가운데 하나 이상, 로그인한 상태 | 정리 노트·개념·검증 같은 LLM 잡과 논문 페이지의 질문이 멈춘다. 나머지는 돈다 |
| 선택 | `S2_API_KEY`(Semantic Scholar 무료 키) | S2가 요청을 자주 거절한다(429) — 기본 코퍼스 인입이 몇 시간으로 늘어난다(2.6). 기본 코퍼스로 시작하면 넣기를 권한다 |
| 선택 | `GITHUB_TOKEN`(권한 없는 토큰이면 된다) | 저장소 스타 수확이 느리다(시간당 60회) |
| 선택 | `MCP_TOKEN` | Claude 대화에서 다룬 논문을 서재로 보내는 커넥터를 못 쓴다(5.5) |

디스크는 몇 GB(코드·`node_modules`·PDF)면 된다.

macOS 예:

```sh
brew install node@24 postgresql@17 ollama git
brew services start postgresql@17
brew services start ollama
ollama pull mxbai-embed-large
```

claude CLI는 설치한 뒤 `claude`를 한 번 실행해 로그인한다. codex는 `codex login`이다.

확인:

```sh
/opt/homebrew/opt/node@24/bin/node --version                          # v24.…
/opt/homebrew/opt/postgresql@17/bin/psql --version                    # 17.…
curl -s http://localhost:11434/api/tags | grep -c mxbai-embed-large   # 1
claude --version; codex --version                                    # 하나 이상 나오면 된다(서비스가 쓸 CLI는 2.5 확인)
```

- Homebrew의 `node@24`는 기본 PATH에 붙지 않는다. 그래서 이 저장소의 명령은 `sh scripts/mac/run.sh <명령>`으로 돌린다.
  - `run.sh`가 얹는 `scripts/mac/env.sh`는 셋만 한다: Node 24·Homebrew·`~/.local/bin`을 PATH 앞에 두고, `LANG`을 정하고, claude 장기 토큰(`~/.claude-token` — 5.4)을 싣는다.
  - `.env.local`은 `env.sh`가 아니라 각 명령(웹·데몬·`npm run db:migrate`)이 스스로 읽는다.

## 2. 새로 설치하기 — 빈 DB에서

### 2.1 코드

```sh
git clone https://github.com/lhs-v/Ah.git Ah && cd Ah
sh scripts/mac/run.sh npm ci
```

확인: `sh scripts/mac/run.sh node --version`이 `v24.…` · `ls node_modules/.bin/next`가 있다.

`npm ci` 끝의 경고(deprecated · `N vulnerabilities` · `install-scripts` — esbuild·fsevents·sharp)는 무시해도 된다. `npm audit fix`는 하지 않는다 — `package-lock.json`이 바뀐다(7절).

### 2.2 `.env.local`

```sh
cp .env.example .env.local
```

- `PUBLIC_BASE_URL`은 이 컴퓨터에서 `http://localhost:3000`으로 쓰면 비워 둔다(기본값). 다른 포트나 바깥 주소로 열 때만 그 주소를 넣는다 — MCP가 돌려주는 논문 링크의 앞부분이다.
- `DATABASE_URL`은 그대로 두면 2.3의 이름(`paperwiki`/`paperwiki`/`paperwiki` · localhost:5432)과 맞는다. 다른 이름을 쓰면 여기만 고친다.
- **사용자에게 묻는다 — 기본 코퍼스로 시작할까, 빈 서재로 시작할까.** 기본 코퍼스는 `src/corpus/entries.ts`에 적힌 AI·ML 대표 논문이다(2026-12-03 기준 50편 — 갈래마다 대표 몇 편과 2026년 논문 7편 · arXiv ID·서지·선정 사유뿐, 개인 기록 없음). 웹을 처음 띄울 때(2.6) 서재가 비어 있으면 들어온다.
  - 빈 서재로 시작하면 `.env.local`에 `SEED_CORPUS=off` 한 줄을 넣는다.
  - 마음이 바뀌면 나중에 `sh scripts/mac/run.sh npm run corpus:seed`로 넣는다(이미 있는 논문은 그대로 둔다). 논문 행만 만들고 바로 끝나며, PDF 받기·추출·서지는 떠 있는 웹 서버(2.6)가 한다. `SEED_CORPUS=off` 줄은 그대로 둬도 된다(웹 기동 때 저절로 넣는 것만 끈다). 확인은 2.6의 psql과 같다.
- MCP 커넥터를 쓰기로 했으면(0절) `MCP_TOKEN`도 지금 넣는다 — 6절 끝의 한 줄(값을 화면에 찍지 않는다). 나중에 넣으면 웹을 다시 띄워야 한다.
- 나머지 변수는 6절에 있다. 처음에는 위 넷(`PUBLIC_BASE_URL` · `DATABASE_URL` · `SEED_CORPUS` · `MCP_TOKEN`)만 보면 된다.

확인: `grep -c '^DATABASE_URL=' .env.local`이 `1` · 빈 서재를 골랐으면 `grep -c '^SEED_CORPUS=off' .env.local`이 `1`.

### 2.3 DB 만들기

```sh
P=/opt/homebrew/opt/postgresql@17/bin
$P/psql -d postgres -c "CREATE ROLE paperwiki LOGIN PASSWORD 'paperwiki'"
$P/createdb -O paperwiki -T template0 -E UTF8 --locale-provider=icu --icu-locale=ko-KR --locale=C.UTF-8 paperwiki
$P/psql -d paperwiki -c "ALTER DATABASE paperwiki SET timezone = 'UTC'"
sh scripts/mac/tune-db.sh      # 선택 — DB 단위 work_mem 16MB(.env.local의 DATABASE_URL을 읽는다)
```

- ICU `ko-KR`이 안 되면 기본 로케일로 만들어도 된다. 달라지는 것은 DB가 정렬하는 이름 순서뿐이다.
- `timezone = 'UTC'`는 psql 같은 도구가 앱과 같은 시각을 보게 하려는 것이다. 앱은 연결마다 스스로 UTC로 맞춘다.

확인: `$P/psql postgres://paperwiki:paperwiki@localhost:5432/paperwiki -Atc "select 1"`이 `1`.

### 2.4 표 만들기

```sh
sh scripts/mac/run.sh npm run db:migrate
```

`drizzle/`의 마이그레이션이 빈 DB에 표를 처음부터 만든다. `.env.local`의 `DATABASE_URL`을 읽는다(2026-12-02부터 — 그 전에는 환경 변수로 넘겨야 했다).

출력 중간에 `truncate_identifier` 알림(NOTICE)이 보여도 오류가 아니다. 이름이 63자를 넘는 외래키 두 개를 PostgreSQL이 잘라 쓴다는 알림이다. 끝 줄이 `migrations applied successfully!`면 된다.

확인: 적용된 마이그레이션 수가 파일 수와 같다.

```sh
P=/opt/homebrew/opt/postgresql@17/bin
$P/psql postgres://paperwiki:paperwiki@localhost:5432/paperwiki -Atc "select count(*) from drizzle.__drizzle_migrations"
ls drizzle/*.sql | wc -l
```

### 2.5 LLM 공급자 맞추기

새 DB의 기본 정책은 **주 공급자 claude · 폴백 codex**다. 주 공급자의 CLI가 아예 없으면 호출마다 주가 실패한 뒤 폴백이 받는다(폴백도 없으면 실패한다) — 실패 기록이 쌓이니 가진 CLI로 맞춘다. 가진 CLI가 다르면 웹을 띄운 뒤(2.6) `/status/jobs`의 LLM 정책 카드에서 주 공급자를 가진 것으로 바꾸고, 폴백은 가진 다른 CLI나 "끔"으로 둔다(세 공급자 claude · codex · agy는 같은 줄이라 어느 것이든 주 · 폴백이 된다). 셋 다 없으면 잡 표에서 LLM 잡을 꺼 둔다(수확 잡은 LLM 없이 돈다).

**주 공급자만 고르면 된다.** 종류마다(정리 노트 쓰기 · 인용 쌍 판정 · 소속 표기 묶기 …) 어느 모델을 어떤 effort로 부를지는 저장소의 추천표(`src/jobs/model-recommendations.json`)가 정한다 — 주 공급자의 추천이 주 호출에, 폴백 공급자의 추천이 폴백에 붙는다. 모델 칸은 비워 두는 것이 기본이다(5.4).

**추천표가 공급자를 고른 종류도 있다.** agy(Antigravity CLI — `agy` 로그인 · PATH 또는 `~/.local/bin/agy`)가 있으면 추천표가 정한 일곱 종류(실린 곳 · 실린 해 · 표기 묶기 · 벤치마크 · 첫 쪽 소속 · 인용 쌍 · 다른 접근)를 Gemini에 먼저 묻고, Gemini 한도가 차면 그동안 추천표가 적은 폴백(codex)이 받는다. 추천이 고른 CLI가 이 기기에 없으면 그 추천은 건너뛰고 전역 칸(주 · 폴백)으로 돈다 — 맞출 설정은 없다. agy는 로그인한 구글 계정의 Antigravity 한도를 쓴다(직접 쓰는 몫과 같은 한도).

확인(2.6에서 웹을 띄운 뒤): `/status/jobs`의 LLM 정책 카드에서 주 공급자가 고른 것이고, 위 띠에 `● claude 정상`(codex면 `● codex 정상`)이 보인다. 서비스가 쓰는 CLI는 로그인 셸의 것과 다를 수 있으니 `sh scripts/mac/run.sh claude --version`(codex면 `codex --version`)으로 본다.

### 2.6 웹 서버 — 처음 띄우기

```sh
sh scripts/mac/run.sh npm run build
sh scripts/mac/run.sh npm run start        # http://localhost:3000
```

로그인 때 자동으로 띄우기로 했으면(0절) `npm run start` 대신 LaunchAgent로 등록한다. 빌드한 뒤에 한다.

```sh
sh scripts/mac/install-web.sh            # 등록하고 바로 띄운다(로그인 때마다 · 죽으면 60초 뒤 다시) — 출력은 logs/web.log
sh scripts/mac/install-web.sh --status   # 상태 · --remove로 내린다
```

다른 포트는 `AH_WEB_PORT=3001 sh scripts/mac/install-web.sh`처럼 주고, `.env.local`의 `PUBLIC_BASE_URL`도 그 주소로 둔다. 웹은 기본으로 모든 네트워크 인터페이스에 열린다(같은 Wi-Fi의 다른 기기에서도 보인다 — 7절). 이 컴퓨터에만 열려면 `AH_WEB_HOST=127.0.0.1 sh scripts/mac/install-web.sh` — `http://localhost` 주소는 그대로 닿는다. 라벨을 바꿨으면(`AH_WEB_LABEL` — 기본 `local.ah.web`) `--status`·`--remove`도 같은 라벨로 부른다.

처음 뜰 때 일어나는 일(`src/instrumentation.ts`):

- **기본 코퍼스**(2.2)가 들어온다 — 서재가 비어 있을 때 한 번만, `SEED_CORPUS=off`면 넣지 않는다. 한 번 들어온 뒤에는 지운 시드 논문이 다시 들어오지 않는다(2026-12-02부터 — 그 전에는 기동마다 다시 넣었다).
- 인입 워커가 2초마다 다음 일을 하나씩 집어 차례로 처리한다: arXiv에서 PDF 받기(3초 간격) → 본문 추출 → 서지(S2·arXiv) → 임베딩·CWC → 피인용 맥락 → 참고문헌 → 서재 안 인용. 일은 들어온 순서대로 하나씩이라, 서지(S2) 단계가 느리면 임베딩·참고문헌도 그 뒤에서 기다린다.
- 시드가 다 들어오기까지 `S2_API_KEY`가 있으면 수십 분, 없으면 몇 시간 걸린다. 키가 없으면 S2가 요청을 자주 거절(429)해 서지 단계가 몇 분에 한 편씩 나아간다(2026-12-03 새 설치 리허설: 키 없이 30분에 50편 중 15편 ready).

순서를 지킨다.

- 마이그레이션(2.4)보다 먼저 띄우면 기동이 멈춘다.
- Ollama(1절)보다 먼저 띄우면 기본 코퍼스의 임베딩이 실패로 남고, 다시 시도는 논문마다 해야 한다.

확인: `curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/status`가 `200`이다(LaunchAgent로 띄웠으면 `tail -3 logs/web.log`에 `✓ Ready in …`과 `[worker] ingest worker started`가 있다). 기본 코퍼스로 시작했으면 1분쯤 뒤 아래 결과의 합이 시드 편수다 — 처음에는 모두 `processing`이고, `ready`는 몇 분 뒤부터 서지를 받은 논문마다 하나씩 는다. 브라우저 `http://localhost:3000/library`에 논문이 보인다. 빈 서재를 골랐으면 결과가 비어 있는 것이 맞다 — 홈의 업로드 독에 arXiv ID나 PDF를 넣어 첫 논문을 넣는다.

```sh
P=/opt/homebrew/opt/postgresql@17/bin
$P/psql postgres://paperwiki:paperwiki@localhost:5432/paperwiki -Atc "select status, count(*) from papers group by status"
```

### 2.7 잡 데몬

```sh
sh scripts/mac/run.sh npm run notes:run      # 앞에서 띄워 보기(Ctrl-C로 끝난다)
```

로그인 때 자동으로 띄우기로 했으면(0절) LaunchAgent로 등록한다. 웹(2.6)과 같은 등록 절차다.

```sh
sh scripts/mac/install-daemon.sh            # 등록하고 바로 띄운다(로그인 때마다 · 죽으면 60초 뒤 다시)
sh scripts/mac/install-daemon.sh --status   # 상태 · --remove로 내린다
```

라벨 기본값 `com.lhs.ah.notes-runner`는 저장소 관리자 운영 환경과 같은 값이다. 다른 기기에서는 겹칠 일이 없어 그대로 써도 된다. 바꾸려면 `AH_DAEMON_LABEL`을 주고 `--status`·`--remove`도 같은 라벨로 부른다.

같은 Mac에 Ah를 하나 더 둘 때(시험용 등)는 DB 이름·웹 포트·두 라벨(`AH_WEB_LABEL`·`AH_DAEMON_LABEL`)을 모두 바꾸고 `--status`·`--remove`에도 같은 라벨을 준다. 데몬 기본 라벨 그대로 등록하면 이미 돌던 데몬을 덮는다.

launchd 아래에서는 claude가 키체인의 로그인을 못 읽을 수 있다. 그러면 `claude setup-token`으로 장기 토큰을 만들어 `~/.claude-token`에 `export CLAUDE_CODE_OAUTH_TOKEN="sk-ant-…"` 한 줄을 둔다. `env.sh`는 `sk-ant-`로 시작하는 값만 싣는다.

확인: `/status/jobs` 맨 위 "데몬" 칸이 가동이고 틱이 30초 안쪽이다. `데몬 시작` 줄이 LaunchAgent로 띄웠으면 `tail -3 logs/notes-run.log`에, 앞에서 띄웠으면 터미널에 있다.

### 2.8 첫날 무슨 일이 일어나나 — LLM 사용량

- 새 DB의 기본 정책은 이렇다.
  - 주 공급자 claude · 폴백 codex
  - 하루 종일 돌고, **하루 총량 상한이 없다**
  - 잡 19개가 모두 켜져 있다
- 정리 노트는 시간당 20편이다(기본 코퍼스 50편이면 약 2시간 반). 그 뒤 연결 제안·절 보강·저자와 기관 검증 같은 잡이 이어서 사용자의 claude·codex 사용량을 쓴다.
- 줄이려면 `/status/jobs`에서 고친다. LLM 정책 카드에서는 하루 총량과 조용한 시간을, 잡 표에서는 잡마다 켜기와 시간당 상한을 정한다.
- 개념·태스크·벤치마크·저자·기관 페이지는 노트와 수확이 돌면서 저절로 채워진다. 따로 받는 단계는 없다.

### 2.9 확인 목록(새 설치)

1. `http://localhost:3000/` — 상태 줄에 논문 수가 보인다.
2. `/library` — 시드 논문이 보인다(빈 서재를 골랐으면 업로드 독으로 넣은 논문).
3. `/status/jobs` — 데몬 칸이 가동이고 틱이 30초 안쪽이다(2.7 확인과 같다).
4. ready가 된 논문 하나의 페이지(`/papers/<id>`)에서 PDF가 열린다. 터미널로 보려면 3.10의 2번을 `status='ready'`인 논문으로 한다.
5. `/status/jobs`의 "스포트라이트" 줄에서 [지금 실행]을 누르면 실행 이력에 성공으로 남는다. 터미널로는 `sh scripts/mac/run.sh npm run notes:run -- --once --job spotlight`.
6. "정리 노트"를 [지금 실행]으로 돌려 성공하는지 본다. 실패하면 이력의 사유를 보고 2.5·5.4로 돌아간다.
7. 몇 시간 뒤 `/concepts`·`/authors`·`/graph`에 항목이 생긴다.
8. 자동 시작을 골랐으면 `sh scripts/mac/install-web.sh --status`와 `sh scripts/mac/install-daemon.sh --status`가 둘 다 맨 위 줄이 `state = running`이다(들여 쓴 `state = active` 줄은 하위 항목이다).

## 3. 서재 옮기기 — 꾸러미(덤프)로

다른 설치본의 서재(논문·노트·인용·저자·기관·잡 설정·이력)를 그대로 옮긴다. 꾸러미는 그 서재를 쓰던 사용자(아래 '기존 사용자')가 `sh scripts/make-handoff.sh`로 만든다. 준비물은 1절과 같고, PostgreSQL은 덤프를 뜬 판(17) 이상이어야 한다.

### 3.1 꾸러미에 든 것

| 파일 | 내용 |
|---|---|
| `ah.bundle` | git 저장소 전체(모든 브랜치와 이력) |
| `paperwiki.dump` | DB 전체(`pg_dump -Fc`). 논문 본문·메타·노트·인용·저자·기관, 잡 정책과 실행 이력, 마이그레이션 원장(`drizzle` 스키마)까지 |
| `README.md` | 이 안내서(꾸러미를 만든 때의 판) |
| `SHA256SUMS` | 위 세 파일의 체크섬 |

들어 있지 않은 것:

- **PDF** — 설치한 뒤 다시 받는다(3.7).
- **비밀 값** — `.env.local`(DB 암호·API 키·MCP 토큰)과 claude·codex 로그인. 받는 사람이 자기 것을 만든다.
- `node_modules`·`.next`·`logs` — 설치하면서 다시 생긴다.

**덤프에 기존 사용자의 개인 기록이 들어 있다(3.9).** 덤프를 공개하거나 남에게 다시 넘기지 않는다.

### 3.2 받은 파일 확인

```sh
shasum -a 256 -c SHA256SUMS      # macOS (리눅스: sha256sum -c SHA256SUMS)
```

Windows PowerShell은 `Get-FileHash -Algorithm SHA256 <파일>`로 구한 값을 `SHA256SUMS`와 비교한다. 셋 다 맞아야 다음으로 간다.

### 3.3 코드

```sh
git clone ah.bundle Ah && cd Ah
git checkout master
git remote remove origin    # origin이 번들 파일을 가리킨다. 지워도 된다
sh scripts/mac/run.sh npm ci
```

원격 저장소에서 받아도 된다(2.1). 코드는 같다.

### 3.4 `.env.local`

2.2와 같다.

### 3.5 DB 복원

macOS(Homebrew `postgresql@17`)는 스크립트 하나로 끝난다.

```sh
sh scripts/mac/restore-db.sh /경로/paperwiki.dump
```

- `.env.local`의 `DATABASE_URL`대로 역할과 DB를 만들고(ICU `ko-KR` 정렬), 복원하고, DB 단위 설정(`timezone=UTC` 등)을 건다.
- 같은 이름의 DB가 있으면 **지우고 다시 만든다**. 웹·데몬이 붙어 있으면 거부한다(먼저 내린다).
- PostgreSQL 위치는 `PGBIN`(기본 `/opt/homebrew/opt/postgresql@17/bin`)으로 바꾼다.

다른 OS에서는 같은 일을 슈퍼유저로 손으로 한다.

```sh
psql -d postgres -c "CREATE ROLE paperwiki LOGIN PASSWORD 'paperwiki'"
createdb -O paperwiki -T template0 -E UTF8 --locale-provider=icu --icu-locale=ko-KR --locale=C.UTF-8 paperwiki
pg_restore --no-owner --no-privileges --role=paperwiki -d paperwiki -j 4 --exit-on-error paperwiki.dump
psql -d paperwiki -c "ALTER DATABASE paperwiki SET timezone = 'UTC'"
psql -d paperwiki -c "ANALYZE"
```

`--locale=C.UTF-8`은 리눅스 예다. Windows는 설치본에 있는 로케일 이름을 쓴다.

### 3.6 표 확인

```sh
sh scripts/mac/run.sh npm run db:migrate
```

덤프에 마이그레이션 원장이 들어 있으므로, 꾸러미 뒤에 생긴 마이그레이션만 적용된다. 오류 없이 끝나면 된다. 확인은 2.4와 같다.

### 3.7 PDF 다시 받기

DB의 `pdf_path`는 기존 사용자 컴퓨터의 경로다. 앱은 이 경로를 그대로 쓰지 않고 **이 컴퓨터의 보관 폴더 + 파일 이름(논문 id)** 으로 풀어서 찾는다. 그러니 PDF만 받아 놓으면 된다.

```sh
sh scripts/mac/run.sh npm run pdfs:refetch                          # 셈만: 몇 편이 없고 어디서 받을지(아무것도 받거나 쓰지 않는다)
sh scripts/mac/run.sh npm run pdfs:refetch -- --apply --limit 3     # 3편만 받아 본다
sh scripts/mac/run.sh npm run pdfs:refetch -- --apply               # 전부 받는다
```

- 요청 사이 3초씩 쉬므로 수백 편이면 30분~1시간쯤 걸린다. 웹·데몬이 떠 있어도 된다.
- 받을 곳은 수집 입구와 같은 규칙이다. arXiv 논문은 arXiv에서, arXiv 밖 논문은 그 논문의 공개 PDF 주소에서 받는다. 둘 다 없으면 "받을 곳이 없다"로 남는다(사람이 올린 PDF는 기존 사용자 컴퓨터의 파일을 손으로 옮긴다).
- 공개 PDF 주소가 막혔거나(403) 없어졌으면 다시 두드리지 않고 실패로 남긴다. 브라우저로 받아 그 논문 페이지에 올리면 된다.
- PDF가 원래 없는 "서지만 있는 논문"(공개 PDF를 얻지 못한 arXiv 밖 논문)은 대상이 아니다. 고장이 아니다.
- arXiv 논문은 PDF 첫 쪽에 찍혀 있던 판(예: `arXiv:1706.03762v7`)을 그대로 받는다. 그래야 DB의 쪽별 본문과 PDF가 맞는다.
- 다시 돌려도 안전하다. 이미 받은 PDF는 건너뛴다. 끝 코드 0 = 다 받음, 1 = 실패나 멈춤이 있음(요약에 논문별 사유).

### 3.8 LLM 정책

덤프에는 기존 사용자의 정책이 그대로 들어 있다(2026-12-02 기준 주 공급자 codex · 폴백 켜짐). 자기에게 있는 CLI에 맞게 `/status/jobs`에서 바꾼다(2.5·5.4).

### 3.9 기존 사용자의 개인 기록

덤프에는 서재 내용 말고도 기존 사용자가 서재를 쓰며 남긴 기록이 있다.

| 표·칸 | 내용 |
|---|---|
| `paper_captures` | Claude 대화에서 어떤 논문을 왜 다뤘는지 — 이유 문장(`why`)·주제·어디서 |
| `papers.why_note` | 논문마다 "왜 보는가" 메모 |
| `entity_visits` · `paper_tab_visits` | 상세 페이지 방문 수 · 논문 탭 열람 수 |
| `classify_inbox` | 인박스에서 승인·거절한 판단 |
| `recommendations` · `interest_profile` | 추천에 보인 반응과 그것으로 만든 관심 모델 |
| `highlights` | PDF 하이라이트 |
| `job_runs` · `activity_log` · `llm_policy` · `job_policy` · `llm_kind_policy` | 잡 실행 이력과 기존 사용자의 설정(`llm_kind_policy`는 종류별로 따로 둔 값을 저장한 뒤에야 행이 생긴다) |

- git 이력의 커밋에는 커밋 작성자의 이름과 이메일이 들어 있다.
- 홈 스포트라이트와 주간 추천은 처음에 **기존 사용자의 관심**을 따른다. 관심 모델이 대화 포착과 방문으로 만들어지기 때문이다. 새 사용자의 기록이 쌓이면서 바뀐다.
- 이 기록을 지우고 싶으면 무턱대고 표를 비우지 말고, 에이전트가 `src/db/schema.ts`의 관계를 보고 범위를 정하게 한다. 정리 노트(`paper_notes`)·개념·인용·저자·기관은 서재 자체이니 지우지 않는다.
- 덤프와 이 DB를 돌리는 서버를 공개하거나 남에게 넘기지 않는다.

### 3.10 확인 목록(옮긴 서재)

1. `http://localhost:3000/` — 홈 카드가 보인다.
2. 논문 페이지에서 PDF가 열린다. 빠른 확인: `psql -d paperwiki -Atc "select id from papers limit 1"`로 id를 얻고 `curl -s -o /dev/null -w '%{http_code} %{content_type}\n' http://localhost:3000/api/papers/<id>/pdf`가 `200 application/pdf`. `404`면 그 논문의 PDF가 아직 없다(3.7).
3. `/institutions` — 기관 목록이 뜬다.
4. `/graph` — 지도에 별이 그려진다.
5. `/status/jobs` — 데몬 칸이 가동이고 틱이 30초 안쪽이다(2.7 확인과 같다).
6. 스포트라이트·정리 노트 [지금 실행]이 성공한다(2.9의 5·6과 같다).

## 4. 최신으로 올리기

이미 설치된 곳이 새 커밋을 받을 때의 순서다. 서재(DB)는 그대로 두고 코드와 표만 맞춘다.

```sh
git pull                                      # 원격 master
sh scripts/mac/run.sh npm ci                  # package-lock.json이 바뀌었을 때만
sh scripts/mac/run.sh npm run db:migrate      # 새 마이그레이션 — 표·칸 추가와 데이터 보정이 함께 들어 있다. 이미 최신이면 아무것도 안 한다
sh scripts/mac/run.sh npm run build           # 운영 모드(npm run start)로 띄우는 곳만
# 웹 서버와 잡 데몬을 다시 띄운다(5.1·5.2) — 데몬은 돌던 잡이 없을 때(돌던 잡은 끊긴다)
# LaunchAgent로 등록했으면 sh scripts/mac/install-web.sh · sh scripts/mac/install-daemon.sh를 다시 부르면 내렸다가 새로 띄운다
```

- **DB를 손으로 고칠 일은 없다.** 표 바꿈과 옛 데이터 보정은 모두 `drizzle/`의 마이그레이션 SQL에 들어 있고, 번호순으로 한 번씩만 적용된다(기록은 `drizzle.__drizzle_migrations`).
- **LLM이 만든 것**(정리 노트·개념·저자·기관 페이지 절)은 데몬 잡이 규칙(프롬프트 버전·원문 해시·새 논문)을 보고 알아서 다시 만든다. 진행은 `/status/jobs`에서 본다. [지금 실행]을 누르면 대기 중인 실패도 비우고 바로 돈다.
- **확인**: `/status`의 데몬 줄이 최근 시각이고, `/status/jobs`에 실패가 쌓이지 않고, 마이그레이션 수가 2.4처럼 파일 수와 같다.

## 5. 운영

오래 도는 프로세스는 둘이다. 둘 다 **프로젝트 루트를 작업 폴더로** 띄운다(`logs/`·`storage/`를 상대 경로로 쓴다).

### 5.1 웹 서버

```sh
sh scripts/mac/run.sh npm run build      # 코드를 바꾸거나 받은 뒤마다 다시
sh scripts/mac/run.sh npm run start      # http://localhost:3000 (다른 포트: npm run start -- -p 3001)
```

로그인 때 자동으로 띄우려면 `sh scripts/mac/install-web.sh`(2.6). 이때는 `npm run start`를 따로 하지 않는다.

웹 서버는 화면만 내주는 것이 아니다. 뜰 때 `src/instrumentation.ts`가 DB에 쓰는 일을 한다.

- 기동 정리: 옛 이정표 정리, arXiv ID가 같은 중복 논문 병합, 기본 코퍼스 시드(서재가 비었을 때 한 번만 · `SEED_CORPUS=off`면 안 넣는다 — 2.2·2.6).
- 멈춰 있던 인입 작업 되살리기, 참고문헌이 빠진 논문 채우기(S2에 묻는다 · 기동을 막지 않는다).
- **인입 워커**: 2초마다 `ingest_jobs`를 집어 새 논문을 처리한다.

그래서 **같은 DB에 웹 서버는 하나**만 띄운다. 미리보기용으로 하나 더 띄워야 하면 그쪽에 `NEXT_PHASE=phase-production-build` 환경 변수를 줘서 위 일을 하지 않게 한다.

### 5.2 잡 데몬

```sh
sh scripts/mac/run.sh npm run notes:run                           # 데몬(상주)
sh scripts/mac/run.sh npm run notes:run -- --once                 # 돌 수 있는 잡이 없을 때까지 한 바퀴 돌고 끝
sh scripts/mac/run.sh npm run notes:run -- --once --job spotlight # 그 잡을 지금 한 번(데몬이 떠 있으면 데몬을 깨워 거기서 돈다)
```

- 잡(LLM 잡과 수확 잡)을 DB의 정책대로 돌린다. 무엇을 언제 얼마나 돌릴지는 인자가 아니라 `/status/jobs` 화면에서 정한다. 잡 목록의 정본은 `src/jobs/registry-meta.ts`(화면 ⓘ와 같은 글)다.
- **DB 하나에 데몬 하나.** PostgreSQL advisory lock 7101을 쥐고 돈다. 둘째로 띄운 것은 살아 있는 데몬을 깨우기만 하고 바로 끝난다.
- 30초마다 맥박을 DB에 찍는다. `/status/jobs` 맨 위 "데몬" 칸이 그것을 보여 준다.
- `npm run notes:run`의 출력은 터미널로 나온다. LaunchAgent(`install-daemon.sh`)로 띄우면 `run-daemon.sh`가 `logs/notes-run.log`에 이어 붙이고, 데몬이 죽어 있으면 `/status/jobs`가 이 파일의 마지막 줄을 보여 준다.
- SIGINT·SIGTERM을 받으면 하던 단위를 마치고 끝난다. 다시 띄우면 미완 회차를 정리하고 이어 간다. 그래도 다시 띄우기 전에 돌던 잡이 있는지 본다: `select job from job_runs where finished_at is null`.

### 5.3 자동으로 띄우기(OS별)

어느 OS든 지킬 것은 같다.

- 작업 폴더 = 프로젝트 루트.
- 웹: `npm run build` 다음 `npm run start`. 데몬: `npm run notes:run`. 끝나면 60초쯤 뒤 다시 띄우고, **하나만** 등록한다.
- PATH에 `node`(24)·`claude`·`codex`. 데몬 출력은 `logs/notes-run.log`로.

참고할 스크립트:

- **macOS(launchd)** — `scripts/mac/`
  - `env.sh`(1절)·`run.sh`(어떤 명령이든 그 환경으로 프로젝트 루트에서).
  - `run-daemon.sh`·`run-web.sh`: 데몬·웹을 `logs/notes-run.log`·`logs/web.log`로 이어 쓰며 띄운다(5MB를 넘으면 한 세대만 남기고 새로). `run-web.sh`는 빌드하지 않는다 — 코드를 받은 뒤에는 빌드하고 `install-web.sh`를 다시 부른다(4절).
  - `install-daemon.sh`·`install-web.sh`: 데몬·웹 서버를 LaunchAgent로 등록한다(로그인 때 시작, 죽으면 60초 뒤 다시, `--status`·`--remove`·`--print`). 등록 절차는 `launch-agent.sh` 한 벌을 같이 쓴다. 라벨은 `AH_DAEMON_LABEL`(기본 `com.lhs.ah.notes-runner`)·`AH_WEB_LABEL`(기본 `local.ah.web`), 웹 포트는 `AH_WEB_PORT`(기본 3000), 웹이 듣는 주소는 `AH_WEB_HOST`(기본 없음 — 모든 인터페이스 · `127.0.0.1`이면 이 컴퓨터만).
  - `restore-db.sh`(3.5) · `tune-db.sh`(2.3).
- **Windows(작업 스케줄러)** — `scripts/register-task.ps1`(데몬 등록) · `scripts/add-daemon-watchdog.ps1`(5분 감시 트리거) · `scripts/run-hidden.vbs`(창 없이 실행하며 로그를 남긴다). 2026-11-12 macOS로 옮기기 전의 것이고 그 뒤로 확인하지 않았다(설명의 "수확 6종"은 옛 말 — 지금 잡 목록은 `src/jobs/registry-meta.ts`).
- **리눅스(systemd)** — 저장소에 없다. 에이전트가 사용자 유닛 두 개(웹·데몬)를 위 규칙대로 만든다. 예: `WorkingDirectory=<프로젝트>`, `Restart=always`, `RestartSec=60`, 데몬은 `StandardOutput=append:<프로젝트>/logs/notes-run.log`.

저장소 관리자 운영 환경은 Cloudflare 터널로 바깥에서 접속한다(웹은 Cloudflare Access 뒤, MCP 전용 호스트만 공개). 필수가 아니다. 이 컴퓨터에서만 쓰면 `http://localhost:3000`으로 충분하다(단 웹은 같은 망에도 열린다 — 7절).

### 5.4 LLM 공급자

`/status/jobs`의 LLM 정책 카드에서 정한다.

- 주 공급자(claude · codex · agy)와 폴백 공급자(끔 또는 주가 아닌 공급자 — 주 공급자가 실패하거나 한도에 걸리면 그 공급자로 한 번 더)를 고른다. 주를 지금 폴백과 같은 공급자로 바꾸면 폴백이 옛 주로 자리를 바꾼다.
- 공급자별 모델·effort, 조용한 시간, 하루 총량을 정한다.
  - **종류마다 저장소 추천표가 전역 칸보다 위다.** 주 공급자만 고르면 종류마다 추천 모델이 붙고, 폴백 공급자의 추천이 폴백에 붙는다. 전역 모델·effort를 채워도 추천은 멈추지 않는다.
  - 읽는 순서는 종류 칸 → 그 종류가 설정을 물려받는 잡의 칸 → 추천표 → 전역 칸이다. 사람이 다르게 둔 종류 칸 · 잡 칸만 DB에 남고, 그 값이 추천표보다 먼저 쓰인다.
  - 전역 칸의 모델·effort는 추천이 없는 종류(지금은 기관 프로필 쓰기), 어려운 답이면 큰 모델로 다시 물을 때(그 종류가 도는 모델보다 클 때만 — 작은 모델로는 다시 묻지 않는다), 웹의 논문 질문이 쓴다. 잡의 "다르게"에서 한 칸만 채우면 빈 칸도 이 전역 칸을 쓴다(둘 다 비우면 추천값).
- 잡마다 켜고 끄는 스위치와 상한은 아래 잡 표에 있다.

LLM 공급자를 다룰 때 알아 둘 것:

- **주 공급자의 CLI가 아예 없으면** 폴백으로 넘어가지 않고 "… CLI 없음"으로 실패한다. 있는 CLI를 주 공급자로 둔다.
- **로그인**: `claude`를 한 번 실행해 로그인하거나 `codex login`을 한다.
- **서비스로 띄운 데몬에서 로그인이 안 보일 때**(macOS 키체인 등): `claude setup-token`으로 장기 토큰을 만들어 데몬 환경의 `CLAUDE_CODE_OAUTH_TOKEN`으로 준다. macOS에서는 `~/.claude-token`에 `export CLAUDE_CODE_OAUTH_TOKEN="sk-ant-…"` 한 줄을 두면 `env.sh`가 읽는다.

### 5.5 Claude에 MCP 커넥터로 붙이기(선택)

서재는 MCP 서버(`paper-observatory`)를 내장하고 있다. 도구는 셋이다: `capture_paper`(대화에서 다룬 논문을 서재에 넣는다), `search_library`, `paper_brief`.

1. `.env.local`에 `MCP_TOKEN`(6절)을 넣고(바깥 주소로 열면 `PUBLIC_BASE_URL`도) 웹 서버를 다시 띄운다.
2. 주소는 `<서재 주소>/api/mcp/<MCP_TOKEN>`이다.
3. **같은 컴퓨터의 Claude Code**:
   ```sh
   claude mcp add --transport http --scope user paper-observatory <서재 주소>/api/mcp/<토큰>
   ```
   서재 주소는 `PUBLIC_BASE_URL`과 같다(기본 `http://localhost:3000`).
4. **Claude 앱·claude.ai의 커넥터**는 Anthropic 클라우드에서 붙으므로 인터넷에서 HTTPS로 닿는 주소가 필요하다(Cloudflare Tunnel, Tailscale Funnel, ngrok 등).
   - 바깥에 열 때는 MCP 경로만 연다. 앱은 `MCP_HOST`(없으면 `mcp.`로 시작하는 호스트)로 들어온 요청에 `/api/mcp/…` 말고는 404를 준다.
   - 그러니 `mcp.<자기 도메인>` 같은 전용 호스트로 열고, 서재 화면은 인증 뒤에 두거나 열지 않는다.
5. 확인: 틀린 토큰으로 부르면 본문 없는 404, 맞는 토큰이면 Claude의 도구 목록에 세 도구가 보인다. Claude 설정을 바꾸지 않고 터미널로 보려면 아래 요청이 `event: message` 줄에 세 도구(`capture_paper`·`search_library`·`paper_brief`)를 돌려준다. `Accept` 머리가 빠지면 406이다.
   ```sh
   curl -s -X POST <서재 주소>/api/mcp/<토큰> -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```
6. 언제 부를지는 도구 설명에 들어 있다(`src/capture/mcp.ts` — 대화에서 논문 한 편을 실질적으로 다뤘을 때마다 확인 없이 `capture_paper`, 이유 `why`는 한국어 1~2문장, 같은 대화에서는 한 번). 그래서 Claude에게 따로 지침을 둘 필요는 없다. 더 확실히 하고 싶으면 `~/.claude/CLAUDE.md`에 "논문을 다루면 paper-observatory의 capture_paper를 호출한다" 한 줄을 둔다.

## 6. `.env.local` 변수

코드가 읽는 환경 변수 전부다(`src/`·`scripts/`에서 `process.env`를 모두 찾았다).

| 변수 | 필수 | 뜻 | 기본값·메모 |
|---|---|---|---|
| `DATABASE_URL` | 필수 | PostgreSQL 접속 주소. 웹·데몬·스크립트·`npm run db:migrate`가 쓴다 | 예: `postgres://paperwiki:paperwiki@localhost:5432/paperwiki` |
| `STORAGE_DIR` | 선택 | PDF 보관 폴더 | `<프로젝트>/storage/pdfs`. 파일 이름은 `<논문 id>.pdf` |
| `MCP_TOKEN` | 선택 | MCP 입구 `/api/mcp/<토큰>`의 비밀 경로 | 비어 있으면 MCP 입구가 404다. 만드는 법은 표 아래 |
| `MCP_HOST` | 선택 | MCP 전용 호스트 이름. 이 호스트로 들어온 요청은 `/api/mcp/…`만 통과한다 | 없으면 `mcp.`로 시작하는 호스트를 MCP 전용으로 본다. 로컬에서만 쓰면 비워 둔다 |
| `PUBLIC_BASE_URL` | 선택 | 서재 주소. MCP 답(`capture_paper`·`search_library`·`paper_brief`)에 실리는 논문 링크의 앞부분 | 비우면 `http://localhost:3000`. 다른 포트나 바깥 주소로 열 때 그 주소 |
| `S2_API_KEY` | 선택 | Semantic Scholar API 키 | 없으면 S2 거절(429)이 잦다 — s2·authors 잡이 "부분"으로 끝나는 일이 는다 |
| `GITHUB_TOKEN` | 선택 | GitHub API 토큰(권한 없는 토큰이면 된다) | 없으면 github 잡의 요율이 낮다 |
| `OLLAMA_EMBED_MODEL` | 선택 | 임베딩 모델 이름 | `mxbai-embed-large`. DB에 든 벡터가 이 모델 것이라 바꾸지 않는다 |
| `OLLAMA_BASE_URL` | 선택 | Ollama 주소 | `http://localhost:11434` |
| `SEED_CORPUS` | 선택 | `off`(또는 `0`·`false`·`no`)면 첫 웹 기동에 기본 코퍼스를 넣지 않는다 — 빈 서재로 시작 | 비우면 넣는다(서재가 비었을 때 한 번만). 설치 때 묻는다(2.2) · 나중에 넣기는 `npm run corpus:seed` |

`.env.local`에 적지 않지만 프로세스 환경에서 읽히는 것:

| 변수 | 뜻 |
|---|---|
| `NODE_ENV`, `NEXT_RUNTIME`, `NEXT_PHASE` | Next.js가 정한다. 같은 DB에 웹 서버를 하나 더 띄울 때만 그쪽에 `NEXT_PHASE=phase-production-build`를 손으로 준다(5.1) |
| `HOME` / `USERPROFILE`, `CODEX_HOME`, `LOCALAPPDATA` | codex CLI의 설정 폴더 찾기. `CODEX_HOME`이 있으면 그것, 없으면 `~/.codex`. Windows는 `LOCALAPPDATA` 밑의 Codex 데스크톱 앱 실행 파일도 찾는다 |
| `PATH` | `node`(24)·`claude`·`codex`가 여기서 찾아져야 한다. 서비스로 띄우면 PATH가 짧아지니 꼭 확인한다 |
| `CLAUDE_CODE_OAUTH_TOKEN` | 앱은 읽지 않고 claude CLI에 그대로 넘어간다(5.4) |
| `LANG` | 서버가 그리는 날짜·숫자 모양. `scripts/mac/env.sh`는 비어 있으면 `ko_KR.UTF-8`로 둔다 |
| `AH_DAEMON_LABEL` · `AH_WEB_LABEL` · `AH_WEB_PORT` · `AH_WEB_HOST` · `AH_NODE_BIN` · `PGBIN` | macOS 스크립트의 LaunchAgent 라벨(데몬·웹) · 웹 포트 · 웹이 듣는 주소(`127.0.0.1`이면 이 컴퓨터만) · Node 24 위치 · PostgreSQL 위치 |

`MCP_TOKEN` 만들기 — 값을 화면에 찍지 않고 `.env.local`에 바로 넣는다(macOS. 다른 OS는 `sh scripts/mac/run.sh` 없이 Node 24로):

```sh
echo "MCP_TOKEN=$(sh scripts/mac/run.sh node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))")" >> .env.local
```

토큰은 각자 새로 만든다. 새면 값을 바꾸고 웹 서버를 다시 띄우면 된다.

## 7. 함정

- **DB 시각은 UTC 벽시계다.** 시각 칸이 `timestamp`(시간대 없음)라 값의 뜻이 그 세션의 시간대에 달려 있다. 앱은 연결마다 UTC로 고정한다(`src/db/pg-options.ts`). 새 스크립트에서 `postgres(...)`를 부르면 반드시 `PG_CONNECTION`을 펼쳐 넣는다(`tests/db/pg-options.test.ts`가 지킨다).
- **`npm ci` 끝의 경고는 무시해도 된다.** npm 11은 패키지 설치 스크립트를 기본으로 막는다(`npm warn install-scripts` — esbuild·fsevents·sharp는 플랫폼 패키지로 그대로 돈다). deprecated 줄과 `N vulnerabilities`도 나온다. **`npm audit fix`는 하지 않는다** — `package-lock.json`이 바뀌어 저장소와 달라진다.
- **웹은 모든 네트워크 인터페이스에 열린다**(`next start` 기본 — 기동 출력의 `Network: http://<이 컴퓨터 IP>:3000`). 같은 Wi-Fi의 다른 기기에서도 로그인 없이 서재가 보인다. 이 컴퓨터에서만 쓰려면 LaunchAgent는 `AH_WEB_HOST=127.0.0.1 sh scripts/mac/install-web.sh`, 손으로 띄울 때는 `npm run start -- -H 127.0.0.1`로 띄운다(`http://localhost` 주소는 그대로 닿는다 — 2026-12-03 실측). macOS 방화벽(시스템 설정 → 네트워크 → 방화벽)을 켜도 된다.
- **웹·데몬이 도는 중에 `npm install`/`npm ci`를 하지 않는다.** 돌던 프로세스 밑에서 `node_modules`가 바뀌어 죽는다. 둘을 내리고 설치하고, 다시 빌드하고 띄운다.
- **데몬은 하나만 등록한다.** 잠금 덕에 일이 두 번 돌지는 않지만, 감시자 둘이 서로 다시 띄우는 소음이 생긴다.
- **웹 서버를 하나 더 띄우면 인입 워커도 하나 더 돈다.** 둘째에는 `NEXT_PHASE=phase-production-build`(5.1).
- **코드를 바꾸면 `npm run build`를 다시 한다.** `npm run start`는 마지막 빌드를 내준다.
- **`next.config.ts`의 `allowedDevOrigins`에는 저장소 관리자 운영 환경의 도메인이 들어 있다.** 개발 서버(`npm run dev`)를 그 도메인으로 볼 때만 쓰는 값이라 다른 설치본에는 영향이 없다.
- **S2 키가 없으면** s2·authors 잡이 자주 "부분"으로 끝난다. 부분 회차는 그날 안에 1·2·4·8·16시간 간격으로 다시 돌며 따라잡으니 고장이 아니다.
- **ProjectHub·Cloudflare** 이야기가 문서나 커밋에 나오면 저장소 관리자의 운영 환경이다. 따라 할 필요 없다(AGENTS.md §3의 ProjectHub 절차도 그 기기에만 해당한다).
- 설계 정본은 [`ARCHITECTURE.md`](ARCHITECTURE.md)다. 에이전트가 코드를 고치기 전에 먼저 읽는다.
