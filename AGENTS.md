# 이 저장소에서 일하기 — 사람·에이전트 공용 규칙

Claude Code는 `CLAUDE.md`가 이 파일을 불러온다. 다른 에이전트(Codex 등)는 이 파일을 바로 읽는다. 규칙은 여기 한 곳에만 둔다.

**읽는 순서**
1. [`README.md`](README.md) — 무엇이고 어떻게 도나
2. 이 문서
3. [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 도메인 경계·통합 계약·최근 변경 기록
4. 고칠 화면의 스펙(`docs/superpowers/specs/` — 목록 [`docs/README.md`](docs/README.md))

설치·운영(새로 설치하기·서재 옮기기·최신으로 올리기)은 [`docs/INSTALL.md`](docs/INSTALL.md)에 있다.

## 1. 소유자가 정한 원칙

- **한 규칙은 한 자리.** 같은 사실(예: "서재 인용", 논문 기관 이름, 저자의 지금 소속)을 두 곳에서 따로 계산하지 않는다.
  - 먼저 이미 있는 함수·로더·입구를 찾아 쓴다. 새 입구나 평행 경로를 만들지 않는다.
  - 화면마다 같은 낱말이 다른 뜻이 되면 그것이 버그다.
- **사람의 관리 부담을 늘리지 않는다.** 사람이 손으로 맞춰야 하는 설정·문서 문구를 만들지 않는다. 상태와 무관하게 맞는 말로 쓴다.
- **쉬운 말과 절대 날짜.** 화면 글·문서·커밋에 "어제·최근" 대신 `2026-11-26`처럼 쓴다. 내부 분류어(잡·러너·S2 등)는 화면 글에 쓰지 않는다. 사람·기관·때의 화면 말은 `src/institutions/position-words.ts`가 용어집이다.
- **UX는 근거와 실제 경로 시안으로.**
  - 배치·블록마다 레퍼런스 근거를 붙인다. 근거 없는 문구·자리표시자·가짜 수는 쓰지 않는다.
  - 고를 것이 있으면 실제 주소에 시안 토글(예: `?card=`)을 두고 사람이 고른 뒤 걷는다.
  - 화면을 바꾸면 **1440 · 821 · 460** 세 폭을 실화면으로 확인한 뒤 보고한다.
- **테스트 먼저.** 실패하는 테스트를 보고 고친다. 끝나면 전체 테스트를 돌리고 결과를 그대로 보고한다(실패도).
- **기록은 한 자리에.**
  - 구조·계약은 `docs/ARCHITECTURE.md`에 쓴다.
  - 화면 규칙과 그 근거는 해당 스펙 절에 쓴다.
  - "왜 바꿨나"는 커밋 메시지에 쓴다(사용자 말 인용 · 실측 수).
  - 결과물(실측 화면·조사·보고)은 `reports/<주제>/YYYY-MM-DD-<slug>/`에 `result.json`과 함께 둔다(git 밖).

## 2. 명령

```sh
npm run dev                         # 개발 서버 :3000
npx tsc --noEmit                    # 타입 검사
npx vitest run --maxWorkers=2       # 전체 테스트(tests/ 아래만 — vitest.config.ts include · 15~20분 · DB 테스트는 PGlite라 실 Postgres 불필요)
npx vitest run tests/<경로>          # 일부
npm run db:generate -- --name <이름> # 마이그레이션 생성(schema.ts를 고친 뒤)
npm run db:migrate                  # 적용 — .env.local의 DATABASE_URL을 읽는다(2026-12-02부터 · 환경 변수가 있으면 그것이 먼저)
npm run notes:run                   # 잡 데몬(DB 하나에 하나)
```

- **macOS**: 명령 앞에 `sh scripts/mac/run.sh`를 붙인다(Node 24 PATH·`LANG`·claude 장기 토큰을 얹는다 — `.env.local`은 각 명령이 스스로 읽는다).
- **실DB 읽기 전용 확인**: `tsx --tsconfig tsconfig.json --env-file=.env.local <스크립트>`로 로더를 그대로 불러 잰다.
  - 쓰기는 마이그레이션·API·잡을 거친다.
  - 손으로 고친 운영 데이터는 커밋 메시지·ARCHITECTURE에 무엇을 왜 고쳤는지 남긴다.

## 3. 데이터·운영 안전

- **비밀**: `.env.local`, `~/.claude-token`의 값은 출력하지도 커밋하지도 않는다.
  - push 전에는 비밀 검사를 한다 — 저장소가 공개라 push가 곧 공개다. 방법은 `scripts/make-handoff.sh`의 검사와 같다: master에서 닿는 객체 전부 × `.env.local` 비밀 값·토큰 · 키 모양.
  - 개인 기록(대화에서 남긴 이유·질문·방문 등)이 보이는 화면 캡처나 결과물을 커밋하지 않는다 — 결과물은 `reports/`(git 밖)에 둔다.
  - DB 덤프에는 개인 기록이 들어 있다. 공개 자리에 두지 않는다.
- **웹 서버**: 저장소 관리자의 운영 기기(`~/Claude/ProjectHub`가 있는 기기)에서는 ProjectHub가 관리한다. 그 기기에서는 직접 죽이거나 따로 띄우지 않는다.
  - 다시 띄우기: `node ~/Claude/ProjectHub/bin/hubctl.mjs stop ah` → `start ah`
  - 그 밖의 설치본은 `docs/INSTALL.md` 5.1대로 띄운다(로그인 때 자동 시작은 `scripts/mac/install-web.sh` — 코드를 받은 뒤에는 빌드하고 다시 부른다).
  - 새 API 경로·화면은 다시 띄워야 반영된다.
- **잡 데몬**: 다시 띄우면 돌던 잡이 끊긴다.
  - 먼저 `select job from job_runs where finished_at is null`로 돌던 잡을 확인한다.
  - macOS에서는 `sh scripts/mac/install-daemon.sh --remove` 뒤 `install-daemon.sh`를 하고, `logs/notes-run.log`의 "데몬 시작" 줄을 본다.
  - 데몬 코드(`src/jobs`·`src/notes`·`src/verify`·`src/classify` 등)를 고쳤으면 다시 띄워야 반영된다.
- **시각**: DB timestamp 칸은 UTC다(KST = +9). 화면·문서에는 날짜를 절대로 적는다.
- **브라우저로 실측할 때**: 실제 방문·노출 기록을 오염시키지 않는다. `localStorage["po:nolog"]="1"`을 두고, 방문 비콘(`/api/visits`)은 가로채 끊는다.
- **외부 API**: Semantic Scholar는 요청 관문 하나(`src/ingest/s2-gate.ts`)를 지나고 429가 잦다. 새 호출을 더하면 회차 크기 계산을 본다.

## 4. 마이그레이션

1. `src/db/schema.ts`를 고친다. 칸마다 뜻·규칙을 주석으로 단다.
2. `npm run db:generate -- --name <이름>`으로 SQL을 만든다.
3. 데이터 보정(백필)이 필요하면 그 SQL 끝에 손으로 붙인다. 예: `drizzle/0080_reception_usage.sql`.
4. 테스트로 확인한다. PGlite가 전량을 처음부터 적용하므로 `tests/spotlight/migration-0080.test.ts`처럼 백필을 핀하는 테스트를 둔다.
5. `npm run db:migrate`로 적용하고, 웹과 데몬을 다시 띄운다.

다른 설치본은 `git pull` 뒤 `npm run db:migrate`만 하면 같아진다(`docs/INSTALL.md` §4). DB를 손으로 고치는 단계는 만들지 않는다.

## 5. LLM

- 공급자(claude·codex·agy CLI — agy는 Gemini · 셋은 같은 줄이라 전역 · 종류 · 잡 칸 어디서나 고르고, 폴백 짝은 칸과 추천표가 정한다)·모델·effort는 env가 아니라 DB 정책이 정한다. 호출 종류(무엇을 묻나)마다 종류 칸(`llm_kind_policy`) → 그 종류의 집 잡 칸(`job_policy`) → 저장소 추천표(`src/jobs/model-recommendations.json`) → 전역 칸(`llm_policy`) 순으로 풀고, 해석은 `src/jobs/policy.ts` 한 곳이다(규칙 전문: `docs/ARCHITECTURE.md` 잡과 호출 종류 · `docs/superpowers/specs/2026-12-05-llm-call-kinds-design.md` §5). 화면은 `/status/jobs`, 허용 어휘는 `src/jobs/llm-vocab.ts`(codex 모델 목록의 근거는 `~/.codex/models_cache.json`)다.
- **큰 모델로 다시**: 그 공급자의 전역 모델이 호출 종류의 주 모델보다 클 때만(빠른 모델로 도는 종류 — 크기 순서는 `src/jobs/llm-vocab.ts`, 전역 칸이 비면 CLI 기본으로 견준다) 답이 애매·없음·못 읽음일 때 그 공급자의 전역 칸(큰 모델)으로 한 번 더 묻는다. 작은 모델에는 다시 묻지 않는다. 장치는 `trackLlm.callStrong` 한 자리, 조건은 종류마다 파서 옆이다(실행 구조 스펙 §4). 새 호출 종류를 빠른 모델로 둘 때도 이 조건을 먼저 정한다.
- **프롬프트 버전 상수**(`NOTE_PROMPT_VERSION`·`SUGGEST_PROMPT_VERSION`·`ENRICH_PROMPT_VERSION`)를 올리면 그 산출물이 **전량** 다시 만들어진다(비싸다). 트립와이어 테스트 `tests/notes/prompts.test.ts`의 체크리스트를 먼저 읽는다. 문구만 고칠 때는 버전을 올리지 않는다.
- **출력 언어**: 설명은 한국어다(연구 용어는 영어 원형). codex 출력이 일본어·중국어로 새는 일이 실측됐다(2026-11-26: 노트 359편 중 69편). 노트 저장(`ingestNote`)과 페이지 절 저장(`applySectionProposals`)이 `src/notes/language.ts` 검사로 막는다.
- **LLM 산출물을 다시 만들 때**: 버전 칸만 낡게 표시하고 잡에 맡긴다(예: `paper_notes.prompt_version`). 기존 산출물은 새것이 저장될 때까지 그대로 둔다.

## 6. 검증

- **타입·테스트**: `npx tsc --noEmit`과 전체 테스트를 돌린다. 테스트는 실패를 먼저 본다. 고친 뒤에는 일부러 망가뜨려 테스트가 잡는지도 확인한다.
- **화면**: 세 폭(1440 · 821 · 460)에서 본다. 460과 821은 폴드 레이아웃이다(지도는 아래 시트 — peek·half·full).
- **헤드리스 Chrome(CDP)으로 잴 때의 함정**:
  - `Runtime.evaluate`의 합성 `click()`은 Next 라우터 이동이 커밋되지 않을 수 있다. 진짜 입력(`Input.dispatchMouseEvent`)으로 누른다.
  - `captureBeyondViewport` 전체 찍기는 `content-visibility: auto` 행을 빈칸으로 찍는다. 뷰포트 찍기와 스크롤로 찍는다.
  - 논문 원문 접힘의 정본은 브라우저 저장소다(쿠키는 첫 그림용 사본).
- **실데이터 확인**: 규칙을 바꾸면 실DB 전량에 대 보고, 정의대로 다시 센 값과 같은지 잰다(예: 서재 인용 503명·133곳 전부 일치).

## 7. 실제로 겪은 함정

- **zsh**는 따옴표 없는 `$var`를 낱말로 나누지 않는다. 인자 여럿은 따로 적는다.
- **"use client" 모듈의 함수**는 서버 컴포넌트(페이지)에서 부를 수 없다. 공용 값·파서는 순수 모듈(`src/graph/…`, `src/lib/…`)에 둔다.
- **카드 칸 머리**(`CardSection` label)는 대문자로 바뀐다. 기관·저자 이름이 든 글은 칸 안 첫 줄에 둔다(`OpenAI`가 `OPENAI`로).
- **폴드 시트**는 목록과 카드가 같은 스크롤 칸을 쓴다. 카드가 바뀌면 맨 위로 돌린다.
- **같은 밀리초 시각**: 저장을 두 번 하고 "뒤 시각 > 앞 시각"을 단언하는 테스트는 사이에 2ms를 둔다.
- **정의 칸의 범위를 섞지 않는다.** 한 줄에 서는 숫자들은 같은 범위(그 앵커 / 그 엔티티 전체)로 세거나, 범위를 낱말로 밝힌다(`이 앵커 2편 · 전체 5편`).
- **한 문장에 실을 수 있는 값은 65,533개다**(postgres.js — Postgres 통신 규약의 값 개수 칸이 16비트). 서재와 함께 자라는 여러 행 저장은 나눠 넣는다 — 스포트라이트 카드 1,000장(`src/spotlight/store.ts` `UPSERT_CHUNK`) · 저자 500명(`src/ingest/paper-authors.ts`). 2026-11-27 카드 4,681장에서 스포트라이트 회차가 통째로 실패했다.
- **긴 목록을 서버가 줄마다 요소로 그리지 않는다.** React 서버 렌더가 3,200자마다 요소를 떼어 보내, 같은 구획 안 이동(예: `/status` → `/status/events`)이 끝나지 않은 일이 있었다(2026-11-26). 재료(문자열·수)를 넘기고 클라 부품이 그린다 — 서재·지도·`src/app/status/change-log.tsx`.
- **목록 줄 링크는 `RowLink`(`src/app/row-link.tsx` — 미리 받기 끔).** next/link 기본은 화면에 드는 링크마다 미리 받아, 목록을 넘기면 수천 건이 나갔다. 새 목록 부품은 `tests/home/row-link.test.ts` 목록에 더한다.
- **좁은 폭은 칸 폭으로 접는다.** 넓은 화면용 고정 칸을 좁은 칸에 그대로 세우면 핵심 칸이 잘리고 페이지가 넘친다(460에서 문서 폭이 넘치면 폰이 화면을 줄여 누른 자리가 어긋난다). 컨테이너 질의로 두 줄로 접거나 덜 중요한 칸을 숨긴다.

## 8. 커밋·저장소

- 기준 브랜치는 `master`다. 커밋 메시지는 한국어로, 무엇을·왜(사용자 말 인용·실측 수)를 적는다.
- push와 저장소 공개 여부 변경은 요청이 있을 때만 한다. 저장소 `lhs-v/Ah`는 2026-12-03부터 공개다(MIT — `LICENSE`).
- `reports/`·`storage/`·`.claude/`·`logs/`는 git 밖이다(`.gitignore`).
