# Ah — Paper Observatory

한 사람이 쓰는 논문 서재다. 분야를 가리지 않는다(arXiv에 없는 학회·저널 논문도 Semantic Scholar가 알면 들어온다). 화면 이름은 Paper Wiki다.
처음 설치하면 기본 코퍼스(AI·ML 대표 논문 — `src/corpus/entries.ts`)로 시작하거나 빈 서재로 시작한다(설치 때 고른다 — `SEED_CORPUS=off`).

- **모은다** — 논문을 넣는 길은 여러 가지다.
  - 홈 업로드 독: arXiv ID·링크 · PDF 올리기
  - Claude 대화에서 MCP로 포착(DOI·제목으로도 찾는다)
  - 참고문헌·지도·추천의 [+ 수집](S2 id·DOI·제목)
  - 들어오면 PDF에서 본문을 뽑고, Semantic Scholar · arXiv · GitHub · CWC에서 서지·인용·저자·코드를 모은다.
- **정리한다** — LLM(claude·codex·agy CLI)이 맡는 일이다.
  - 논문마다 정리 노트(요약·절·원문 앵커)를 쓴다.
  - 개념·태스크·벤치마크·저자·기관 페이지를 채운다.
  - 사람이 판단할 것은 인박스로 보낸다.
- **보여 준다** — 홈(서재 소식), 논문 페이지(PDF 리더 + 노트), 지도(인용 계보를 별자리로), 기관·저자, 인박스, 운영 상태.

**설치하려면** [`docs/INSTALL.md`](docs/INSTALL.md)를 따른다. 에이전트에게 맡기는 부탁 문장이 그 §0에 있다.

## 무엇을 할 수 있나

아래 그림은 실제로 돌고 있는 서재(논문 731편 · 2026-12-09)의 화면이다.

### 논문을 넣으면 원문 옆에 정리 노트가 붙는다

넣는 길은 셋이다: arXiv ID · 링크, PDF 올리기, Claude 대화(아래). 그다음은 서재가 알아서 한다.
- 원문(PDF) 옆에 한국어 정리 노트(요약 · 절 · 원문 앵커)를 쓴다.
- 저자 소속을 첫 쪽에서 읽는다.
- 개념 · 태스크 · 벤치마크에 잇고, 인용 수를 붙인다.

노트의 인용 칩을 누르면 원문의 그 자리로 간다.

![논문 페이지 — 왼쪽은 PDF 원문, 오른쪽은 저자 소속 · 태스크 · 개념 · 벤치마크 · 인용 수와 정리 노트](docs/images/readme/paper-reader.webp)

### Claude와 이야기하다 나온 논문이 맥락과 함께 들어온다

서재를 MCP 커넥터로 Claude(Claude Code · Claude 앱 · claude.ai)에 붙이면 된다(설정은 [`docs/INSTALL.md`](docs/INSTALL.md) 5.5). 그 뒤로는 따로 할 일이 없다.

- **언제 들어오나:** 대화에서 논문 한 편을 실질적으로 다룰 때마다 Claude가 확인 없이 넣는다. 그 논문을 묻거나, 답에서 요약 · 비교 · 근거로 쓸 때다. 지나가는 언급이나 목록 나열은 넣지 않는다. 언제 넣을지는 도구 설명에 들어 있어서 Claude에게 지침을 따로 둘 필요가 없다.
- **맥락:** 논문마다 "무엇을 하다가 이 논문이 나왔나"를 한두 문장으로 함께 적는다. 같은 논문이 다른 대화에서 다시 나오면 두 번 넣지 않고 그 맥락만 보탠다.
- **arXiv에 없어도:** DOI나 제목으로 Semantic Scholar에서 찾는다. 공개 PDF가 없으면 서지만 있는 논문으로 넣고, 어디서도 못 찾으면 인박스 카드로 남긴다.
- **맥락이 쓰이는 곳:**
  - 같은 대화에서 담긴 논문은 한 묶음이 된다(같은 앱에서 30분 안). 지도의 "질문 별자리"와 관측 일지(`/graph/journal`)에 "어떤 질문이 이 별들을 담아 왔나"로 선다.
  - 홈의 서재 소식에 그 맥락과 함께 뜬다.
  - 주간 추천의 관심 모델이 최근 8주 맥락을 읽는다.
- **반대로 Claude가 서재를 쓴다:** 이미 있는 논문이나 관련 논문을 찾고(`search_library`), 정리 노트를 답에 쓴다(`paper_brief`).

담긴 맥락은 개인 기록이라 이 문서에는 그 화면을 싣지 않는다.

### 앵커를 고르면 서재가 그 주제로 나뉜다

앵커는 내 서재를 읽는 기준 주제다. 개념이든 태스크든 최대 6개까지 고른다.
- **나뉘는 것:** 앵커를 고르면 지도의 칸과 색, 서재 목록의 탭이 그 주제로 나뉜다. 순서가 곧 색이고(▲▼로 바꾼다), 하늘의 자리는 앵커끼리 서로 인용한 만큼 이웃하게 정한다.
- **잔여:** 어느 앵커에도 들지 않은 논문은 "잔여"로 모인다. 앵커 화면은 잔여에 많이 든 태스크를 승격 후보로 보인다.
- **알림:** 두 앵커가 거의 같은 주제면 알리고, 두 앵커 사이에 걸친 별도 따로 보인다.

개념 · 태스크 페이지의 [앵커로 올리기]로도 고른다.

![앵커 — 지금 앵커 6개와 색 순서 · 승격 후보 · 잔여 구성 · 거의 같은 앵커 알림](docs/images/readme/anchors.webp)

### 지도에서 계보를 본다

논문은 별, 인용은 선이다. 한 편을 고르면 그 논문이 이어받은 과거와 이어 간 미래가 별자리로 켜진다. 아래 띠에는 그 뒤로 인용이 해마다 어떻게 이어졌는지가 보인다. 오른쪽 카드에는 요약과 "무엇이 무엇을 이어받았나"가 원문 문장과 함께 선다. 둘레의 칸과 색이 앵커다.

![지도 — Attention Is All You Need를 고른 모습: 계보 별자리 · 해마다 인용 띠 · 정리 노트 요약과 관계 카드](docs/images/readme/graph-lineage.webp)

### 사람이 판단할 것만 인박스로

서지가 이 PDF의 것인지, 같은 저자인지, 인용이 맞는지, 어느 학회에 실렸는지처럼 기계가 확신하지 못한 것만 카드로 선다. 사람은 맞음 · 다름만 누르면 된다.

![인박스 — 흐름별 대기 수와 "이 서지가 이 PDF의 논문인가?" 카드](docs/images/readme/inbox.webp)

### 어떤 모델로 돌릴지 화면에서 고른다

claude · codex · agy(Gemini) CLI 가운데 주 공급자와 폴백 공급자, 모델을 고른다. 종류마다 비교로 고른 추천 모델이 기본값이다. 잡마다 켜고 끄고, [지금 실행]으로 바로 돌린다.

![잡 관리 — 전역 LLM 정책(주 · 폴백 공급자 · 모델)과 잡 표](docs/images/readme/llm-policy.webp)

처음 보는 사람·에이전트가 코드를 읽을 때의 순서는 다음과 같다.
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
   ├─ LLM 잡 — claude·codex·agy CLI를 부른다(공급자·모델·effort는 DB 정책 — /status/jobs)
   └─ 수확 잡 — Semantic Scholar · GitHub · CWC · 학회 데이터
 Ollama(로컬) — 임베딩(mxbai-embed-large)
```

- 웹은 읽기와 사람의 결정(승인·편집·요청)만 한다. 오래 걸리는 일과 LLM 호출은 모두 데몬이 한다. 웹이 DB 표지를 세우면(예: "지금 실행", "갱신") 데몬이 집어 간다.
- 데몬은 DB 하나에 하나만 돈다(Postgres advisory lock 7101). 데몬을 다시 띄우면 돌던 잡이 끊긴다. 띄우기 전에 `job_runs`에서 `finished_at is null`을 본다.
- 실패한 단위는 대기 시간을 두 배씩 늘리며 다시 묻는다(최대 24시간). 사람이 `/status/jobs`의 [지금 실행]을 누르면 그 대기를 비운다.
- 공급자 한도에 걸리면 그 공급자만 쉰다(claude가 막혀도 codex · agy 잡과 수확은 돈다).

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
| `docs/` | 설계 정본·화면 스펙·설치 안내서 — [`docs/README.md`](docs/README.md) · 이 문서의 그림(`docs/images/readme/` — 개인 기록(포착 이유·질문·방문)이 보이지 않는 화면만) |
| `storage/` · `reports/` · `logs/` | git 밖 — PDF 보관 · 결과물(실측 화면·조사) · 로그 |

도메인(코퍼스·리더·지식 파이프라인·엔티티·지도·운영)의 경계와 계약은 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §0–§2가 정본이다.

## 개발

명령·검증·함정은 [`AGENTS.md`](AGENTS.md) §2·§6·§7 한 곳에 있다(테스트·타입 검사·마이그레이션 만들기). macOS에서는 명령 앞에 `sh scripts/mac/run.sh`를 붙인다 — Node 24 PATH·`LANG`·claude 장기 토큰을 얹는다(`.env.local`은 각 명령이 스스로 읽는다).

## 설치 · 서재 옮기기 · 최신으로 올리기

[`docs/INSTALL.md`](docs/INSTALL.md)가 정본이다.

- **새로 설치**(2절): 준비물 → 코드 → `.env.local`(기본 코퍼스로 시작할지 묻는다) → DB 만들기 → `npm run db:migrate` → 웹(서재가 비어 있으면 첫 기동에 기본 코퍼스가 들어온다 — `SEED_CORPUS=off`면 넣지 않는다) → 잡 데몬. 단계마다 확인 명령이 있고, 에이전트가 사용자에게 물어볼 것(시드·LLM 공급자·웹과 데몬 자동 시작·MCP)이 0절에 있다.
- **서재 옮기기**(3절): 다른 설치본에서 `sh scripts/make-handoff.sh`로 만든 꾸러미(코드 번들 · DB 덤프 · 안내서 · 체크섬)로 복원한다. DB와 PDF·비밀(`.env.local`)은 저장소에 없다.
- **최신으로 올리기**(4절): `git pull` → `npm ci`(바뀌었을 때) → `npm run db:migrate` → 빌드 → 웹·데몬 다시 띄우기. DB를 손으로 고칠 일은 없다 — 표 바꿈과 데이터 보정은 모두 `drizzle/` 마이그레이션에 있다.

에이전트에게 맡길 때:

```
이 저장소(Ah)를 docs/INSTALL.md 1~2절대로 이 컴퓨터에 설치해 줘.
단계마다 '확인'이 맞는지 보고 다음으로 가고, 막히면 그 단계와 출력 끝 20줄을 보여 줘.
.env.local·토큰 같은 비밀 값은 화면에 찍지 마.
```

웹·데몬을 띄우고 다시 띄우는 법은 [`docs/INSTALL.md`](docs/INSTALL.md) 5절에 있다(저장소 관리자 운영 기기의 ProjectHub 절차는 [`AGENTS.md`](AGENTS.md) §3).

## 문서

| 문서 | 무엇 |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 이 저장소에서 일하는 규칙·명령·검증·함정(사람·에이전트 공용 — `CLAUDE.md`가 이것을 불러온다) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 구조 정본 — 도메인 지도·통합 계약·최근 변경 기록(코드를 고치기 전에 읽는다) |
| [`docs/README.md`](docs/README.md) | 문서 목록 — 화면·기능별 스펙, 검토 기록 |
| [`docs/INSTALL.md`](docs/INSTALL.md) | 설치·운영 안내서(정본) — 새로 설치하기 · 서재 옮기기 · 최신으로 올리기 · 에이전트에게 맡기기 |
| [`scripts/README.md`](scripts/README.md) | 스크립트 목록 |

## 라이선스

MIT — [`LICENSE`](LICENSE). 저장소의 코드와 문서에 적용된다.

- `docs/diagrams/architecture-2026-09-25.html`에 들어 있는 JetBrains Mono 글꼴은 SIL Open Font License 1.1을 따른다(전문은 그 파일 안에 있다).
- 의존 패키지는 각자의 라이선스를 따른다(`npm ci`로 받는다 — 저장소에는 없다).
- 서재가 받는 논문 PDF와 서지는 각 논문·출처의 조건을 따르고, 저장소에 들어 있지 않다. 기본 코퍼스(`src/corpus/entries.ts`)는 논문의 서지 정보와 선정 사유뿐이다.
