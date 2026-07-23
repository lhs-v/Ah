# SESSION HANDOFF — Paper Wiki (C:\Claude\Ah)

> 이전 CLI(Claude Code 터미널) 세션들을 앱에서 이어받기 위한 맥락 복원 문서.
> 작성: 2026-07-22 / 소스: `.claude/projects/C--Claude-Ah/*.jsonl`(메인 대화 25,758줄·508 프롬프트) 파싱·종합.
> **살아있는 진실 원천은 3곳: 이 문서 + `docs/superpowers/plans/ROADMAP.md`(가장 상세) + 스펙 4개.**
> ROADMAP은 완료 이력·현재 상태·백로그·검수 목록을 항목 단위로 갱신하고 있으니, 세부는 반드시 그쪽을 볼 것.

---

## 0. 30초 요약 (지금 어디에 있나)

- **무엇**: 개인/소규모용 "AI 논문 서재" 웹앱. PDF를 올리면 메타데이터·인용관계·CWC(paperswithcode.co)·GitHub/HF 자원을 자동 수집하고, 논문들의 관계를 **여러 종류의 인터랙티브 지도**로 보여준다. PDF 뷰어에서 하이라이트·메모·AI 질문도 한다. Karpathy식 LLM 위키 컨셉이 출발점.
- **스택**: Next.js 16 (App Router·Turbopack) · TypeScript strict ESM · Drizzle ORM + postgres-js · Docker `pgvector/pgvector:pg17`(컨테이너 `ah-db-1`) · 테스트는 PGlite 인메모리 · Vitest(현재 **869 테스트**) · react-force-graph-2d(Canvas 지도) · Ollama 로컬 LLM(`qwen3.5:9b` 위키/QA, `qwen3:14b` judge, `mxbai-embed-large` 1024차원 임베딩) · unpdf(PDF 추출) · pdfjs-dist 직접 의존(뷰어).
- **브랜치/커밋**: `master` 단독. **(07-23 갱신) G 시리즈 진행 중** — 최신 상태는 `docs/superpowers/specs/2026-07-22-g-series-design.md` §8 진행 기록이 진실 원천(이 문서의 시점 서술보다 우선).
- **마지막 상태(07-23)**: G-0(감사 26항목)~G-3 3라운드(IA 전면 재구성 — 진입 규약 3원칙·terms.ts 영어 Base·nav 5칸+Explore 허브·장면형 홈 2단·백링크 dedup)까지 master 병합, 909 테스트. 구 "유보 2건" 중 UX/IA 감사 후속은 **G 시리즈로 실행 완료**, PDF 요약 우회(§7 LLM 정리 노트)만 대형 트랙으로 대기.
- **다음**: 사용자가 방향을 지시할 때까지 대기. 후보는 §7 참고.

---

## 1. 프로젝트 개요·목적

사용자(한국어 전용, `dlgurtkd@gmail.com`, AI 리서치/개발 종사자)의 **개인 논문 서재**. 목적은 4가지로 반복 확정됨:

1. **비슷한 부류의 논문을 시각적으로 함께 보기**
2. **한 논문이 어디서 뻗어왔고(유래/인용) 어디로 뻗어가는지(파급/피인용) 확인**
3. **특정 회사·학교가 어떤 논문을 중심으로 내놓는지(조직/저자 온톨로지) 확인**
4. **원문을 보면서 그 논문만이 아니라 주변 논문으로 쉽게 확장** (참고문헌에서 바로 수집 등)

차별점(사용자 명시, 07-14): paperswithcode.co·huggingface.co/papers를 **벤치마킹하되 베끼지 않는다**. 그들만큼 전체 논문을 다룰 수 없으니, **"내가 계속 보고 저장하는 논문"으로 소스를 한정**하고, 거기에 ① PDF 뷰어 하이라이트 ② 내 중심 논문들의 관계 시각화 ③ 벤치마킹 사이트에서 못 얻는 인사이트를 얹는다.

---

## 2. 시간순 진행 흐름 (플랜 계보 A→D→E→F)

명명이 초기엔 숫자(플랜1~4), 이후 A/B/C, D, E, F로 이어짐. **07-14 사용자 지시로 "단순 일련(E, F…) + 한 스펙-한 플랜" 원칙 확립**(D2a/b/u/r식 파편화를 싫어함).

| 시기 | 플랜 | 한 줄 |
|---|---|---|
| 07-04~07 | 1·2·2.1·3·4·4.1 | 기반(업로드·파이프라인)·PDF 뷰어+하이라이트·카파시 위키·그래프+타임라인·이정표 실물화 |
| 07-09~12 | A·B·C-1·C-2·C-3 | 코퍼스 96편 큐레이션·이정표 제안·관계 복구·MoE 레인 지도·**성장 나이테 지도** |
| 07-13~14 | D-1 | **결정론 인용 파이프라인**(3층 키·2티어·인용 확인 인박스) + 잉크 렌더 |
| 07-14 | D-2a/b/u/r | 수확(S2 계량)·확장 루프(참고문헌 탭·수집 버튼)·다크 통일·**서재 홈 + pdfjs 직접 리더**(react-pdf-highlighter 제거, Pdfreader 이식) |
| 07-15 | **E-1~E-4** | **CWC 연동**·**특이점 지도**(블랙홀 컨셉)·논문 허브/렌즈/**관제탑 홈**·인사이트+운영 루틴 |
| 07-15~16 | F-1 | **지도 멤버십**(온보딩·셸빙·방출 도크) |
| 07-17~18 | (E 후속 다수) | 리더 정비·카드 개편·GitHub 직접 측정·**멘션 추출 v2**·**venue 정본화**·**citations 단일 원천화**·**이정표 제안 시스템 완전 철거**·운영 자동화(weekly 크론·/status) |
| 07-19~20 | (출처 지도·카드) | **출처 지도(은하수)** + venue 확정 운영탭化·카드 스포트라이트/클릭 점화·**카드 시스템 재설계** |
| 07-20 | (감사) | 서비스 전체 6렌즈 감사 46건(`docs/audit-findings.md`) — **착수 유보** |

### 주요 방향 전환·결정(왜 그렇게 했는가)

- **pgvector 미사용, 임베딩은 jsonb + JS 코사인**: 테스트 DB(PGlite)가 pgvector 미지원. 수백 편 규모라 brute-force로 충분.
- **인용은 결정론 우선, LLM은 회색지대만**(D-1~): "인용에 그 논문인지는 결정론적이고, 직접/배경 종류만 LLM이 판단하는 게 효과적"이라는 사용자 통찰. 3층 키(arXiv ID→제목 지문→퍼지 국소화), 애매하면 **인용 확인 큐**로 사용자에게. LLM 과신을 실측으로 확인해 신호 우선 설계 유지.
- **엣지(edges) 캐시 폐지, citations 단일 원천화(07-18h)**: 지도·계보가 `citations` 테이블 직읽기. 판정하면 즉시 지도 반영, 파편화 0.
- **지도 컨셉의 긴 진화**: 타임라인 별도 → 나이테(시간=반지름) → MoE 레인 → **특이점/블랙홀 지도(E-2)**(중심=과거, 각도=분야, 회전) → **출처 은하수 지도(07-19)**. 매 단계 사용자가 "도표 같다/각도 이상하다/정보 시인성 나쁘다"고 브라우저 검수로 되돌림 → Obsidian·Connected Papers 등 실서비스 조사 후 재설계.
- **이정표(milestone) 제안 시스템 완전 철거(07-18i)**: qwen 제안 품질 과신 + "정적 승격" 개념이 목적과 안 맞음. **단, `papers.isMilestone` 수기 큐레이션·지도 표시는 존치.** 추천은 별도 방향으로 재논의(§7).
- **위키 스텝 동결**: 07-13 사용자가 "개념/엔티티 재설계" 위해 기존 생성 위키 삭제 후 위키 생성 스텝을 얼렸다. D-2c(="페이지=뷰"로 부활)에서 되살릴 예정. **현재 논문 요약은 S2 tldr만**(자체 LLM 생성 없음).
- **PowerShell/BOM 함정으로 커밋·소스 편집 규약 확립**(§6).

---

## 3. 현재 동작 상태

### ✅ 동작(병합 완료)
- **업로드→파이프라인**: PDF 직접 업로드 또는 참고문헌에서 S2 기반 수집. 파이프라인 `fetch_pdf→extract→metadata→embed→reception→references→graph→wiki(동결)→cwc`. 각 스텝 마지막 문장이 다음 스텝을 큐잉(retry-safety 불변식).
- **인용 파이프라인**: 결정론 3층 매칭·2티어(load/nominal)·멘션 추출 v2(멘션 0 비율 61.1%→14.0%)·인용 확인 인박스(`/reconcile`, 경로 A 신원확인 + 경로 B 성격판정).
- **venue 정본화**: `venues` 테이블·확정 운영탭(`/venues/confirm`)·정본 라벨("NeurIPS 2025 · oral"). 확정 즉시 지도 반영.
- **지도(5모드)**: 계보(특이점/블랙홀)·군집·행위자·개념 + **출처 은하수**. 점화(노드 클릭→직계 1단계 인용/피인용 잉크·금=조상·청=후손)·카드 스포트라이트·카메라 이동(venue는 고정).
- **카드 시스템**: 공통 기반 `card-shell.tsx` 위 계보 카드 + 출처 카드. 저자 메타·신호 체크리스트·자원 줄(GitHub★·HF 링크) 통일.
- **PDF 리더 2.0**: pdfjs 직접 구현. 하이라이트+메모+AI질문·인용 마킹(코퍼스 논문 밑줄)·목차/검색/미니맵·좌우 50:50 분할·다크 필터.
- **홈=장면형(G-3)**: 별밭 배경(클릭 무효)·상태 한 줄·Reading Queue(New 상시/Pinned/Later — 박스 없는 타이포 리스트)·우측 Next Read 추천 블록+회고 인용 블록·하단 신호 한 줄(소식·제안, 있을 때만). 구 관제탑 위젯(미니맵·Area 그리드·출처 이동·변경 소식 등)은 폐지 — 정면은 Explore·Status.
- **CWC/GitHub/HF 수집**: repos·tasks·methods·artifacts·리더보드·trending(GitHub star/hour 직접 측정).
- **운영 자동화**: weekly 크론(`scripts/weekly-run.ts` + `register-task.ps1`, 8스텝)·`/status` 라이브 대시보드(대기열·신선도·잡 이력·실패 논문·DB 관리 삭제).
- **논문 완전 삭제**(`corpus/delete-paper.ts`, 71 의존성 조사·파편 0 실증).
- **S2 수확 완료**(07-15): 코퍼스 전량 s2Id(Gemini 2312.11805만 S2 404 — 의도된 공백).

### ⚠️ 미완/동결/알려진 공백
- **위키 생성 스텝 동결** — D-2c에서 "페이지=뷰"로 부활 예정. 엣지 인사이트도 증거 문장 기반으로 부활 예정.
- **행위자(저자) 지도**: 다음 후보, 스펙 논의부터(간선 정의: 공저·지도-제자·1저자 이동 등). 데이터는 `paperAuthors`로 충분.
- **동시대 뷰**(특정 연도 링 직선 펼치기) — 사용자 예약, 백로그.
- 비계보 모드 Area 색 레전드 부재, semantic 링크 force 미배선(초기 로드만).
- 파이프라인 견고화 잔여: `fetch_pdf` 저장 후 크래시 틈, 영구 실패 논문 수동 업로드 진입점, 고아 PDF GC.
- **스케일 한계선**: ~300편까지 현 구조(전량 로드). 500편+에서 쿼리 범위화 필요.

### 🐛 자주 오해되는 "버그" (실은 함정)
- **계보 카드 500 / "…is not defined" / deps 경고**: 거의 항상 **stale HMR·좀비 Jest 워커**. 로직 무결, **dev 완전 재시작(캐시 무효화)으로 해소**. SSR 200이 클라이언트 stale 런타임 에러를 놓치므로 dev 로그 확인 필수.

### 대기 중인 사람 몫 작업
- 인용 확인 31+건 일괄 처리(`/reconcile` — 준비 완료), 분류 인박스 42건 트리아지, venue 미게재 40편 정본 연결, needsLlm 저확신 37건 성격 판정.

---

## 4. 남은 할 일·다음 단계 (§7 "논의 대기"와 함께)

1. **(→ 07-22~23 G 시리즈로 실행 완료 — 아래는 이력)** 서비스 UX/IA 감사 후속: `docs/audit-findings.md` 46건(디자인8·UX8·IA7·언어8·배치7·흐름8) 검토 후 착수. 종합 최우선: 반응형 백링크(`?from=`)·빠른 개선 묶음(reconcile 무스타일 버튼·"← 서재" 통일·⌘K 누락·nav 뱃지 합산).
2. **(유보됨) PDF 요약 우회**: 방향 확정 — Claude Code **headless**(`claude -p "…" --allowedTools … --bare`)를 Windows 작업 스케줄러로 배치 실행 → `needsSummary` 큐 소진 → `docker exec psql`로 UPDATE. 비용은 Claude Code 구독 포함(API 결제 0, 단 사용량 한도 있음). Agent SDK(API 결제)·Routines(로컬 docker 접근 불가)는 부적합. 가벼운 건 Ollama·무거운 건 Claude Code 배치. **구현 미착수.**
3. 행위자 지도 스펙 논의, 위키 2.0(D-2c) 부활, 추천 시스템 방향, 플랜 5(공유·Auth·Tunnel).

---

## 5. 중요 파일·디렉터리 지도 (`src/` 아래)

> 코드 구조 세부는 코드가 진실. 여기선 "무엇이 어디에 있나" 길잡이만.

- **`db/schema.ts`** — 전체 스키마(마이그레이션 0000~0025). 핵심 테이블: `papers`(kind·mapStatus·venueId·tldr·CWC 컬럼)·`authors`/`paperAuthors`·`ingestJobs`(step enum·runAfter)·`citations`(1급 진실: tier·signals·grade·status)·`citationMentions`·`paperReferences`·`paperReception`·`edges`(무방향·CHECK src<=dst)·`embeddings`(jsonb)·`highlights`/`highlight_answers`·`wikiPages`/`wikiLinks`·`venues`/`conferenceSyncs`·`areas`/`tasks`/`paperTasks`/`methods`·`myAreas`/`taskAreaMap`/`classifyInbox`·`benchEvals`·`repoStats`·`attentionCross`·`paperEvents`.
- **`ingest/`** — 파이프라인. `steps.ts`(makeSteps)·`queue.ts`(runNextJob·백오프·CHAIN_NEXT)·`semantic-scholar.ts`(s2Get·makeRateGate 1100ms 전역 게이트)·`harvest.ts`·`harvest-cwc.ts`·`cwc.ts`·`fetch-pdf.ts`·`attach-pdf.ts`·`authors.ts`·`collect.ts`·`arxiv-date.ts`.
- **`citations/`** — 결정론 인용: `detect.ts`(3층 키)·`structure.ts`(참고문헌 위치·섹션·문장)·`markers.ts`(멘션 수집)·`tier.ts`(load/nominal·삼각형 할인)·`build.ts`(buildCitationsForCorpus)·`mention-strategy.ts`·`llm-judge.ts`·`references-view.ts`·`gaps.ts`.
- **`graph/`** — 지도 데이터·기하: `query2.ts`(loadGraph2 — citations 직읽기·저자 조인)·`view3.ts`(convexHull·lineageChain·fireLinkKind·fireEdges·LANE_HUE)·`singularity.ts`(특이점/은하수 순수 함수: radialScale·seriateAreas·buildSectors·venueLayout·venueStreamEdgeYAt)·`venue-lanes.ts`·`lineage.ts`(loadLineage)·`lanes.ts`·`node-alias.ts`·`authors-format.ts`·`force-config.ts`.
- **`app/graph/`** — 지도 UI: **`graph3-client.tsx`(~3180줄, 거대·모든 모드 렌더·개조 누적)**·`card-shell.tsx`(카드 공통 기반)·`lineage-card.tsx`·`venue-card.tsx`.
- **`app/papers/[id]/`** — 리더/허브: `reader.tsx`(pdfjs 스크롤 리더·ensurePageEls)·`reader-shell.tsx`(50:50 분할)·`annotation-layer.tsx`(하이라이트/메모/AI)·`link-layer.tsx`(인용 마킹)·`paper-tabs.tsx`(개요·참고문헌·피인용·하이라이트)·`page.tsx`.
- **`viewer/`** — 리더 순수 모듈(TDD): `pdf-doc.ts`·`textmap.ts`·`annotations.ts`·`toc.ts`·`search.ts`·`export-md.ts`·`reading-store.ts`.
- **`llm/`** — 프로바이더 추상화: `index.ts`(getProvider(task) 라우팅)·`ollama.ts`(**num_ctx:32768 필수** — 기본 4096이 프롬프트 앞부분을 조용히 잘라냄)·`claude.ts`·`insight.ts`.
- **`classify/`** — 내 Area 분류: `my-areas.ts`(MY_AREA_SEED 8종)·`evolution.ts`(분화/병합).
- **`ops/`** — 운영 자동화: `schedule.ts`·`job-runs.ts`·`weekly-steps.ts`·`run-weekly.ts`·`status-data.ts`·`venue-confirm.ts`.
- **`insights/`** — `cross-attention.ts`·`next-read.ts`·`venue-card.ts`.
- **`onboarding/`** — `readiness.ts`(paperReadiness 6항). **`corpus/`** — `entries.ts`(96 큐레이션)·`seed.ts`·`dedupe.ts`·`cleanup.ts`·`delete-paper.ts`.
- **`app/`(기타 화면)** — `page.tsx`(장면형 홈)·`home/`(reading-queue·next-read-block·revisit-quote·sky-field·arrival-card·home-data)·`status/`·`venues/`·`reconcile/`·`inbox/`·`tasks/`·`concepts/`·`gaps/`·`authors/`·`nav.tsx`·`command-palette.tsx`·`ui.tsx`.
- **`instrumentation.ts`** — 부팅 워커(2초 setInterval drain)·시드·백필. **핫리로드 안 됨 — 스텝 코드 변경 시 dev 재시작.**

**참조 전용(읽기만)**: `C:\Claude\Pdfreader`(리더 로직 원천: links·textmap·annotate·toc·search). **문서**: `docs/superpowers/specs/`(살아있는 스펙 — **2026-07-22-g-series-design.md가 최신 진실 원천**, 그 외 E benchmark-redesign·venue-galaxy·card 2종)·`docs/superpowers/plans/ROADMAP.md`(가장 상세한 살아있는 문서)·`docs/archive/`(완료 스펙 6·플랜 18)·`docs/audit-findings.md`(감사 46건, untracked).

---

## 6. 코딩 컨벤션·운영 함정·환경 (엄수)

### 빌드/실행/테스트
```
npm run dev          # next dev (Turbopack)
npm run build        # next build  ※ dev와 동시 실행 금지(.next 충돌)
npm run test         # vitest run (869 tests, TZ=UTC)
npm run db:generate  # drizzle-kit generate
npm run db:migrate   # drizzle-kit migrate
npm run ops:weekly   # tsx --env-file=.env.local scripts/weekly-run.ts
```
- **서버 켜기**(사용자가 "서버 켜줘" 자주 요청): Docker Desktop 실행(`Start-Process "C:\Program Files\Docker\Docker\Docker Desktop.exe"`) → `docker info` 폴링 → `docker start ah-db-1` → `npm run dev`(백그라운드) → `localhost:3000` 200 확인.
- **DB 접속**: `docker exec ah-db-1 psql -U paperwiki -d paperwiki`. DATABASE_URL은 `paperwiki/paperwiki@localhost:5432/paperwiki`.

### 운영 함정 7종 (실사고로 확립 — 반드시 지킬 것)
1. **커밋 BOM**: `git commit -m` **금지**(한글 깨짐). Write 도구로 `.git/CM`(또는 `.git/COMMITMSG`) 작성 → `head -c1 … | od -An -tu1`로 **첫 바이트 검사(239=BOM=중단·재작성, 102/116 등 ASCII=정상)** → `git commit -F .git/CM` → `rm`(bash). PowerShell `Set-Content`/`Out-File`은 BOM을 붙인다.
2. **dev 서버 종료 = 트리 킬**: `taskkill //F //T`(포트 3000으로 PID 검색). 래퍼만 죽이면 고아 워커가 구 코드로 큐를 계속 폴링(실사고).
3. **drizzle migrate 정합**: 서브에이전트가 테이블을 직접 생성하면 `__drizzle_migrations` 기록 불일치 → "already exists" 사망. 신규 테이블은 `.sql` + `_journal.json` + snapshot **셋 다 커밋**.
4. **HMR 풀 누수**: `db/client.ts`는 `globalThis` 싱글턴(max 8·idle_timeout 30). stale 캐시성 에러는 dev 재시작으로 해소.
5. **instrumentation 워커는 핫리로드 안 됨** — 스텝/워커 코드 변경 시 dev 재시작.
6. **dev·build 동시 금지**(.next 충돌).
7. **소스 일괄 치환에 PowerShell `Get/Set-Content` 금지** — PS 5.1이 UTF-8을 ANSI로 읽어 한글 파손. **Edit(replace_all) 또는 python(encoding='utf-8')만.**

### 기타 규약
- **커밋 트레일러**: 직접 작업 = `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>` / 서브에이전트 작업 = `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **개발 방식**: subagent-driven development(구현자 → 스펙 리뷰 → 품질 리뷰, 리뷰 지적은 검증 후 수용/반려). 모델: 순수 함수·기계적=haiku/sonnet, 통합·핵심 판단=opus. TDD 지향. 각 플랜은 병합(master, no-ff 또는 fast-forward) + 브랜치 삭제.
- **jsonb 함정**: postgres-js에 `JSON.stringify` 문자열 넘기면 이중 인코딩 — 원시 배열/`sql.json`만.
- **drizzle 함정**: `desc()`는 NULLS FIRST → 필요 시 `sql\`… desc nulls last\`` 명시.
- **NUL 리터럴 금지**: 도구 호출에 U+0000 직접 타이핑하면 파일/bash 파손 — python `b"\x00"` 스크립트로 우회.
- **응답 언어**: 항상 한국어.

### 보안·비밀 제약
- `.env.local`은 gitignored. `S2_API_KEY`(사용자가 직접 넣음, 1rps 누적 게이트)·기타 비밀 **값 절대 출력 금지**.
- `ANTHROPIC_API_KEY`는 **미설정**(로컬 Ollama가 기본). Claude API는 키 있을 때만.

### 사용자 선호(메모리 기록)
- **OpenAlex 재언급 금지** — 사용자가 먼저 꺼내기 전까지.
- **문서 파편화 싫어함** — 살아있는 스펙 1개 지향, 주기적 통합 정리, 단순 일련 명명(E, F…).
- **메모리 파일은 기존 파일 통합**(신규 파일 남발 금지).

---

## 7. 미해결 질문·논의 중이던 사항 (사용자와 정할 것)

1. **F 후보**: mentions 신호원(본문 용어 감지 — 2편+ 교차 등장 ∧ 기존 concepts/methods 부재만, 결정론 추출·임베딩 중복판정·인박스 승인)·데이터셋 DB화("언제 1위" 자체 관측)·LLM 룰 제안 파이프라인·빗변 오판 잔존 처리·OpenReview feeder·GITHUB_TOKEN 등록.
2. **추천 시스템**(이정표 후속): 무엇을 추천할지(수집 후보/다음 읽기/재방문)와 근거(신호 vs LLM — 과신 실측 감안). 기존 자산: next-read·gaps·venue 하중.
3. **플랜 5(공유)**: Auth.js Google 로그인 + 초대 화이트리스트 + Cloudflare Tunnel.
4. **행위자(저자) 지도**: 스펙 논의부터. 간선 정의(공저·지도-제자·1저자 이동)가 핵심.
5. **위키 2.0(D-2c)**: 동결된 위키/인사이트를 "페이지=뷰"·증거 문장 기반으로 부활.
6. **직전 두 유보 항목**(§4의 감사 후속·PDF 요약).

**사용자 육안 E2E 검수 잔여**: ROADMAP 하단 "사용자 육안 E2E 잔여" 섹션에 리더·E-2 지도·E-3 허브/렌즈/홈별 체크리스트가 상세히 있음.

---

## 8. 재개 시 첫 행동 권장

1. `git status`/`git log --oneline -5`로 상태 재확인(이 문서 작성 후 변화 없었는지).
2. "서버 켜줘" 요청이 오면 §6 순서대로(Docker → ah-db-1 → dev, 좀비 포트 체크).
3. **새 작업을 임의로 시작하지 말 것** — 사용자가 §7 후보 중 방향을 지시할 때까지 대기(직전 세션의 명시적 유보 상태).
4. 코드를 만지기 전 관련 스펙/ROADMAP 해당 항목을 먼저 읽고, 지도·카드는 브라우저 검수 사이클(dev 재시작 → 로그 에러 0 확인)을 전제로.
