# Ah — Paper Observatory

한 사람이 쓰는 논문 서재다. 분야를 가리지 않는다(2026-11-26 기준 622편 — CHI 41 · NeurIPS 38 · ICML 27 · IMWUT 26 …, arXiv에 없는 논문 199편).
화면 이름은 Paper Wiki다.

- **모은다** — 논문을 넣는 길은 여러 가지다.
  - arXiv ID · DOI · 제목 · PDF 올리기
  - Claude 대화에서 MCP로 포착
  - 들어오면 PDF에서 본문을 뽑고, Semantic Scholar · arXiv · GitHub · CWC에서 서지·인용·저자·코드를 모은다.
- **정리한다** — LLM(claude·codex CLI)이 맡는 일이다.
  - 논문마다 정리 노트(요약·절·원문 앵커)를 쓴다.
  - 개념·태스크·벤치마크·저자·기관 페이지를 채운다.
  - 사람이 판단할 것은 인박스로 보낸다.
- **보여 준다** — 홈(서재 소식), 논문 페이지(PDF 리더 + 노트), 지도(인용 계보를 별자리로), 기관·저자, 인박스, 운영 상태.

처음 보는 사람·에이전트를 위한 읽는 순서는 다음과 같다.
1. 이 문서
2. 일하는 규칙 [`AGENTS.md`](AGENTS.md)
3. 구조 정본 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
4. 고칠 화면의 스펙(`docs/superpowers/specs/`, 목록은 [`docs/README.md`](docs/README.md))

## 화면

| 주소 | 무엇을 보나 |
|---|---|
| `/` | 홈 — 서재 소식(스포트라이트 카드)·이번 주 읽을거리·판단 대기 |
| `/library` | 서재 — 논문 목록(앵커·정렬·출처·검색) |
| `/papers/[id]` | 논문 — PDF 리더 + 정리 노트·관계·참고문헌·피인용·하이라이트 탭 |
| `/graph` | 지도 — 논문을 별로, 인용을 선으로(계보·출처 배치 · 별빛 띠 · 기관·저자로 찾기) · `/graph/journal` 관측 일지 |
| `/concepts` · `/tasks` · `/benchmarks` | 개념·분야·벤치마크 렌즈와 각 페이지 |
| `/authors` · `/institutions` · `/venues` | 저자·기관·출처 렌즈와 각 페이지 |
| `/anchors` | 앵커 — 지도와 목록이 논문을 나누는 기준 주제(사용자가 고른 개념·태스크) |
| `/inbox` | 사람이 판단해야 끝나는 일의 한 곳 — 수집 복구 · 저자 신원 · 소속 표기 · 인용 확인 · 출처 확정 · 개념 제안 |
| `/recommend` · `/spotlight` | 이번 주 추천의 점수 내역 · 홈 카드의 점수 내역 |
| `/status` · `/status/jobs` | 운영 상태("잘 돌고 있나") · 잡 관리(켜기·주기·LLM 공급자·모델·지금 실행) |
| `/api/mcp/<토큰>` | Claude MCP 커넥터 입구 — `capture_paper` · `search_library` · `paper_brief` |

## 어떻게 도나

```
 브라우저 ──▶ 웹 서버 (Next.js 16 · :3000) ──┐
                                            ├──▶ PostgreSQL 17 (DB 하나 · paperwiki)
 잡 데몬 (npm run notes:run · 상주 1개) ─────┘
   ├─ 인입 큐 — 논문 한 편의 단계를 차례로(아래)
   ├─ LLM 잡 — claude·codex CLI를 부른다(공급자·모델·effort는 DB 정책 — /status/jobs)
   └─ 수확 잡 — Semantic Scholar · GitHub · CWC · 학회 데이터
 Ollama(로컬) — 임베딩(mxbai-embed-large)
```

- 웹은 읽기와 사람의 결정(승인·편집·요청)만 한다. 오래 걸리는 일과 LLM 호출은 모두 데몬이 한다. 웹이 DB 표지를 세우면(예: "지금 실행", "갱신") 데몬이 집어 간다.
- 데몬은 DB 하나에 하나만 돈다(Postgres advisory lock 7101). 데몬을 다시 띄우면 돌던 잡이 끊긴다. 띄우기 전에 `job_runs`에서 `finished_at is null`을 본다.
- 실패한 단위는 대기 시간을 두 배씩 늘리며 다시 묻는다(최대 24시간). 사람이 `/status/jobs`의 [지금 실행]을 누르면 그 대기를 비운다.
- 공급자 한도에 걸리면 그 공급자만 쉰다(claude가 막혀도 codex 잡·수확은 돈다).

### 논문 한 편이 들어와 화면에 서기까지

1. **들어온다**: 입구(arXiv ID·DOI·제목·PDF·MCP 포착)가 `papers` 행과 첫 인입 단계를 만든다.
2. **인입 단계**(`ingest_jobs`, `src/ingest/steps.ts`):
   - 순서: PDF 받기 → 본문 추출 → 서지(S2·arXiv) → 임베딩·CWC → 피인용 맥락 → 참고문헌 → 서재 안 인용 쌍.
   - 끝나면 `status = ready`다. Semantic Scholar도 모르는 논문은 인박스 카드로 남는다.
3. **잡이 이어받는다**:
   - 정리 노트 → 연결 제안(개념·태스크·벤치마크)
   - 첫 쪽 소속 읽기 → 기관·저자 검증
   - 출처 검증 · 인용 검증 · 페이지 절 보강 · 스포트라이트 · 추천
4. **화면**이 DB를 읽는다. 판단이 필요한 것은 인박스에 카드로 선다.

### 잡

이름·설명의 정본은 `src/jobs/registry-meta.ts`(화면 ⓘ와 같은 글)다.

| 잡 | 무엇 |
|---|---|
| `note` 정리 노트 | 논문 본문 전체로 노트(요약·절·원문 앵커)를 쓰고 이어서 연결 제안을 붙인다. 한국어가 아닌 절은 저장하지 않는다(`src/notes/language.ts`). |
| `suggest` 연결 제안 | 저장된 노트로 개념·태스크·벤치마크 연결을 다시 뽑는다 — 기존 어휘는 자동 연결, 새 이름은 인박스 |
| `enrich` 절 보강 | 개념·태스크·벤치마크 페이지의 절(정의·역사·쓰임·관련)을 연결 논문의 노트 발췌로 보강한다 |
| `affiliations` 첫 쪽 소속 | 논문 첫 쪽에서 저자마다 적힌 소속을 읽는다(논문 기관 = 첫 쪽 소속) |
| `verify.author` · `verify.institution` | 저자·기관 신원과 프로필을 S2·웹으로 확인한다 · 소속 표기를 기관으로 승격한다 |
| `verify.venue` · `verify.citation` · `verify.benchmark` | 출처(학회·저널)와 실린 해 · 규칙이 못 정한 인용 쌍 · 새 벤치마크 제안 |
| `curate` 개념 큐레이션 | 개념 목록의 병합·개명·제안 |
| `recommend` 추천 | 서재 밖 논문을 관심 모델과 인용 구조로 점수 매겨 이번 주 5편 |
| `s2` · `authors` · `citations.snapshot` | Semantic Scholar 계량·참고문헌·피인용 맥락 · 저자 프로필 · 인용 수 이력 |
| `github` · `cwc` · `conferences` | 저장소 스타 · CWC 리더보드·태스크 · 학회 라벨 |
| `rebuild` 인용 재구축 | 서재 안 인용 쌍 전부를 저장된 본문·신호로 다시 계산(외부 호출 없음) |
| `spotlight` 스포트라이트 | 홈 카드를 다시 모은다(LLM·외부 호출 없음) |

## 저장소 지도

| 자리 | 무엇 |
|---|---|
| `src/app/` | 화면(Next.js App Router)과 API(`src/app/api/`) — 화면은 읽기·조인만, 쓰기는 API를 거친다 |
| `src/db/schema.ts` | 표 정의 한 벌(Drizzle) — 칸마다 뜻·규칙을 주석으로 |
| `drizzle/` | 마이그레이션(번호순 SQL — 자동 생성분 뒤에 손으로 쓴 데이터 백필이 붙기도 한다) |
| `src/ingest/` · `src/corpus/` · `src/citations/` · `src/papers/` · `src/embeddings/` · `src/events/` | 코퍼스 — 논문이 서재에 존재하게 하는 것(입구·단계·수확·인용 쌍·임베딩·변경 소식) |
| `src/capture/` · `src/proxy.ts` | 대화에서 서재로 — MCP 포착(`capture_paper` 등)과 MCP 전용 호스트 거르기 |
| `src/viewer/` · `src/highlights/` · `src/qa/` | 리더 — PDF 글자 지도·하이라이트·질문 |
| `src/notes/` · `src/classify/` · `src/verify/` · `src/curate/` | 지식 파이프라인 — LLM 패스(노트·제안·보강·검증)와 그 인입 |
| `src/institutions/` · `src/authors/` · `src/anchors/` · `src/entity-map/` | 엔티티 — 기관·저자(자리 한 벌)·앵커·사람 보기 재료 |
| `src/graph/` | 지도 — 배치·별·인용선·찾기·카드 재료 |
| `src/jobs/` | 잡 데몬 — 레지스트리·정책(`llm_policy`·`job_policy`)·스케줄·LLM 호출 |
| `src/spotlight/` · `src/recommend/` · `src/inbox/` · `src/insights/` | 홈 카드 · 추천 · 인박스 흐름 · 다음 읽기·주목 교차 |
| `src/journal/` · `src/journey/` | 관측 일지(서재가 언제 어떤 질문으로 자랐나) · 논문 여정 카드 |
| `src/ops/` · `src/instrumentation.ts` | 운영 상태 재료(데몬 로그 꼬리 등) · 웹 부팅 시드 |
| `src/lib/` | 순수 도구(날짜·비교·첫 문장 등) · `src/wiki/`는 동결된 옛 위키의 잔존 모듈 |
| `tests/` | Vitest — DB 테스트는 PGlite(실 Postgres 없이 메모리 DB) |
| `scripts/` | 데몬 진입점·한 번 돌리는 백필·운영 스크립트 — [`scripts/README.md`](scripts/README.md) |
| `docs/` | 설계 정본·화면 스펙·넘겨주기 안내서 — [`docs/README.md`](docs/README.md) |
| `storage/` · `reports/` · `logs/` | git 밖 — PDF 보관 · 결과물(실측 화면·조사) · 로그 |

도메인(코퍼스·리더·지식 파이프라인·엔티티·지도·운영)의 경계와 계약은 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §0–§2가 정본이다.

## 개발

```sh
npm ci                                   # Node 24
cp .env.example .env.local               # DATABASE_URL 등 — 변수 설명은 .env.example 주석과 안내서 5절
npm run db:migrate                       # drizzle-kit — .env.local을 읽지 않으니 DATABASE_URL을 환경으로 넘긴다
npm run dev                              # 개발 서버 :3000 (운영은 npm run build && npm run start)
npm run notes:run                        # 잡 데몬(DB 하나에 하나)
npx tsc --noEmit                         # 타입 검사
npx vitest run --maxWorkers=2            # 전체 테스트(약 540개 파일 · 10분대) — 파일 하나: npx vitest run tests/<경로>
npm run db:generate -- --name <이름>      # schema.ts를 고친 뒤 마이그레이션 생성(데이터 백필은 그 SQL 뒤에 손으로 붙인다)
```

macOS 운영 기기에서는 명령 앞에 `sh scripts/mac/run.sh`를 붙인다. Node 24 경로·로케일·`.env.local`을 같은 환경으로 맞춰 준다(예: `sh scripts/mac/run.sh npx tsc --noEmit`).

## 설치 · 최신으로 올리기

- **새로 설치**: [`docs/2026-11-18-ah-handoff/README.md`](docs/2026-11-18-ah-handoff/README.md)가 정본이다. 준비물, 설치 순서, 환경 변수, 웹·데몬 띄우기, OS별 자동 실행, LLM 공급자, PDF 다시 받기, MCP 커넥터, 함정이 거기 있다.
- **이전 서재를 통째로 옮기기**: 꾸러미 `sh scripts/make-handoff.sh`를 쓴다. 코드 번들 · DB 덤프 · 안내서 · 체크섬 · 비밀 검사가 들어 있다. DB와 PDF·비밀(`.env.local`)은 저장소에 없다.
- **이미 설치된 곳을 최신으로**(안내서 13절):

```sh
git pull
npm ci                                   # package-lock이 바뀌었을 때
npm run db:migrate                       # 새 마이그레이션(표·칸·데이터 백필)을 적용 — 이미 최신이면 아무것도 안 한다
# 웹 서버와 잡 데몬을 다시 띄운다(데몬은 돌던 잡이 없을 때)
```

DB를 손으로 고칠 일은 없다. 표 바꿈과 데이터 보정은 모두 `drizzle/` 마이그레이션에 들어 있다. 노트·페이지처럼 LLM이 만든 것은 잡이 규칙(프롬프트 버전·원문 해시)을 보고 다시 만든다.

## 이 Mac에서 운영(이전 주인의 기기)

- **웹 서버**는 ProjectHub(`~/Claude/ProjectHub`)가 운영 모드로 관리한다. 직접 죽이거나 따로 띄우지 않는다.
  - 다시 띄우기: `node bin/hubctl.mjs stop ah` → `start ah`
  - 로그: `ProjectHub/logs/ah.log`
  - 터널: `ah.lhs-v.com`(Cloudflare Access) · `mcp.lhs-v.com`(MCP)
- **잡 데몬**은 launchd가 관리한다. 다시 띄우기는 `sh scripts/mac/install-daemon.sh --remove` 뒤 `sh scripts/mac/install-daemon.sh`이고, 로그는 `logs/notes-run.log`다. 띄운 뒤 "데몬 시작" 줄이 보이면 된다.
- **DB**는 Homebrew `postgresql@17`, DB 이름 `paperwiki`다. 시각 칸은 UTC다(KST = +9시간).
- **GitHub 저장소** `lhs-v/Ah`는 평소 비공개다. 사내망에서 받을 때만 잠시 공개한다. 비밀 값은 추적 파일에 넣지 않는다.

## 문서

| 문서 | 무엇 |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 이 저장소에서 일하는 규칙·명령·검증·함정(사람·에이전트 공용 — `CLAUDE.md`가 이것을 불러온다) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 구조 정본 — 도메인 지도·통합 계약·최근 변경 기록(코드를 고치기 전에 읽는다) |
| [`docs/README.md`](docs/README.md) | 문서 목록 — 화면·기능별 스펙, 플랜, 검토 기록 |
| [`docs/2026-11-18-ah-handoff/README.md`](docs/2026-11-18-ah-handoff/README.md) | 설치·운영 안내서(정본) |
| [`scripts/README.md`](scripts/README.md) | 스크립트 목록 |
