# Paper Wiki 아키텍처 — 도메인 지도·통합 계약 (살아있는 정본)

2026-08-21 작성(같은 날 v2 — 직렬 레이어 단일 축을 도메인 축 중심으로 재정립). 8개 서브시스템 병렬
실코드 판독(모듈 130여·계약 103건·위험 49건) + 도메인 간 import 간선 실측 기반.
**이 문서가 구조의 정본이다** — 사이클이 경계·소유권을 바꾸면 그 사이클의 마지막 태스크가 여기를 갱신한다.
(구 `SESSION_HANDOFF.md`(2026-07-22)·`plans/ROADMAP.md`(2026-07-15)는 이 문서가 대체해 2026-09-24 삭제 — 옛 내용은 git 이력. specs/·plans/의 사이클 문서는 역사 기록. 다음 사이클 후보는 §5 "추천 순서" 한 줄이 정본.)

## 0. 두 축

- **도메인(세로)** = 함께 변하는 기능 영역 = **세션 관리 단위**. 한 작업 세션은 한 도메인 안에서 돌고,
  다른 도메인과는 아래 §2의 통합 계약(경계)으로만 만난다. 확장이 오면 "어느 도메인 칸인가"부터 정한다.
- **레이어(가로)** = 역할 규율(어디에 어떤 종류의 코드가 사는가). 모든 도메인이 같은 레이어 규율을 따른다:
  **상태(L0 스키마) / 원천·파이프라인(쓰기) / 로더·인터페이스(읽기 단일 관문) / 화면(조인 전용·쓰기는 API 경유)**.

```
          C 코퍼스      R 리더        K 지식 파이프라인   E 엔티티·렌즈    M 지도       O 운영
          (논문 실물)   (논문 안 경험)  (LLM 패스·검증)    (개념·페이지)    (관계 시각화)  (제어·관측)
화면      library·gaps  papers/[id]   (없음 — 헤드리스)  tasks·concepts  graph·sky    status
          reconcile·venues 리더·하이라이트                benchmarks·authors·institutions·inbox
로더/경계  venueLabel†   (자체 소비)    loadEntitySections lens-queries   query2·      status-data
          buildPaperContext             승인 API          entity-history  singularity   job_runs
파이프라인 ingest 9스텝  highlights    Pass A·B·V·D      (쓰기 없음 —    (쓰기 없음 —  단일 실행기·잡 13
          수확 잡 6      service·qa    러너·승인·dedup     K가 씀)         읽기 전용)    정책·스케줄
상태 소유  papers 계열   highlights·   paper_notes·inbox· (엔티티 테이블 — ―(무상태)    llm_policy·job_policy
          citations·venue answers      entity_sections    쓰기는 C시드·K)               job_runs
                 └──────────────┴─────────── 공유 커널: src/db(schema)·terms·nav-back·events ───────────┘
```

## 1. 도메인 지도 — 소유·경계·세션 독립성

각 도메인 절이 곧 **그 도메인 작업 세션의 브리프 재료**다(소유 코드·상태·경계·금기).

### C — 코퍼스 (논문 실물이 서재에 존재하게 하는 모든 것)

- **소유 코드**: src/ingest·citations·corpus·events·embeddings·papers·
  instrumentation.ts | 화면: app/library·gaps·reconcile·venues(+confirm) | API: papers(업로드·수집·
  삭제·retry)·harvest·reconcile·citations·venues
- **소유 상태**: papers(+50컬럼 허브)·paper_authors/references/reception·citations·citation_mentions·
  authors·venues·conference_syncs·repo_stats·ingest_jobs·paper_events·embeddings·edges(그래프 재료)
- **수출 경계**(다른 도메인이 소비하는 것): papers 계열 테이블(읽기), buildPaperContext(R·K의 프롬프트
  재료), BenchEval(type — papers.benchEvals 컬럼 형상·화면은 type-only import), venueSlug(O의
  venue-confirm이 소비), paper_events(O 피드), **저자 결정론 층**(s2AuthorPapers·toAuthorPaperSnap·harvestAuthorProfiles·authorHarvestDeps — K 저자 검증기 select의 스냅샷 전제)·s2AuthorDetails(K 러너가 VerifierDeps.s2AuthorExists 기본값으로 수입). *(표시 헬퍼 venueLabel·parseLeaderboard는 S 사이클에서
  src/app/display-helpers.ts로 이사 — 더는 C 소속 아님)*
- **수입**: 없음(최상류). 커널만.
- **세션 독립성**: **높음** — E·K·M을 몰라도 작업 가능. 계약: 멱등 전량 교체·fetchedAt 완주 후·
  source/manual 불가침·applyVenue 단일 관문·스텝 말단 인큐.
- **주의**: harvest-cwc가 엔티티 테이블(tasks·methods·benchmarks)에 **시드 쓰기**를 함 — E 상태에 대한
  명시적 예외 경로(§2 소유권 표). entity_sections은 절대 불가침(계약 실재). authors는 C 정본이되 K 저자 검증기가 정체성·프로필 층을 쓴다(§2 표 명시 예외) — C의 resolveAuthor가 s2_id_aliases 조회로 K 교정을 존중한다(테스트 "교정은 재수확을 이긴다"). harvest 6종(cwc·github·conferences·s2·authors·rebuild)의 스텝 본문은 실행 구조 리뉴얼(L) 사이클에서 `src/jobs/runners/harvest.ts`로 물리 이사했다(§2 규약 4 "경계 위반 파일만 점진" 적용 사례 — 수동 수확 라우트 `api/harvest`도 deps를 이 러너에서 받는다) — 무엇을·어떻게 수확하는지는 여전히 C가 정본이고, O(잡 레지스트리)는 언제 돌릴지만 정한다.

### R — 리더 (한 논문 페이지 안에서 일어나는 모든 경험)

- **소유 코드**: app/papers/[id] 전체(reader-shell·annotation-layer·link-layer·reader+rails·
  탭 부품군)·src/viewer(순수 로직 탈출처)·src/highlights·src/qa | API: highlights·
  answers·ask/explain·pdf·attach·lineage
- **소유 상태**: highlights·highlight_answers
- **수출 경계**: 없음(아무도 R에 기대지 않음 — 실측).
- **수입**: papers·paper_references·citations(C 읽기), paper_notes 앵커·노트 뷰(K 읽기), O 공급자 모듈(`src/qa/llm.ts`가 `@/jobs/policy` globalCallPolicy·pauseProvider·`@/jobs/scheduler` routeProvider·`@/jobs/loop` routedPolicy·`@/jobs/llm-call` createLlmCaller·`@/jobs/llm-exec`를 수입 — 09-24 LLM 스택 통합, 구 커널 `src/llm` 삭제),
  표시 헬퍼†(C).
- **세션 독립성**: **최고** — 이미 리더 2.0 개편이 독립 사이클로 실증됨. K의 앵커 형식(paper_notes.
  sections jsonb)만 계약으로 고정되면 나머지는 자유.
- **주의**: 렌더 테스트 0(순수부만 테스트) — 개편 시 육안 검증 비용이 큰 도메인.

### K — 지식 파이프라인 (LLM이 서재를 읽고 쓰는 모든 경로 · 헤드리스)

- **소유 코드**: src/notes(llm-provider·llm-fallback 포함)·src/verify(author/ 저자 검증기 7조각(select·prompt·parse·apply·local-evidence·identity-guards·factory)·http-check · institution/ 기관 검증기 5조각(select·prompt·parse·apply·factory) 추가)·**src/institutions**(normalize 순수 씨앗·seed 씨앗 적용·rebuild·movement·trajectory·snapshot·slug·hierarchy-guards(깊이·순환 가드 — apply·API 공용): 파생 전량 재구축·별칭 키·slug·계층 가드의 단일 원천)·src/classify 중 enrich 계열(enrich-targets·
  enrich-excerpts·section-write(절 인입 공용 — D·V 저자 공유))·notes/run-enrich·notes/ingest-enrich(구 ingest/run-pass-d)·**notes/llm-provider.ts·notes/llm-fallback.ts**(LLM 공급자 이중화 — claude-args는 llm-provider가 import)·scripts/note-run | API: classify(승인 디스패치)·
  entity-sections(절 저장 — 사용자 편집 경로)·authors/[id]/{refresh,identity,identity-revert,reverify}(저자 갱신·정체성 — actor user 경로)·institutions/[id]/refresh·institutions/aliases/{[raw],[raw]/revert,repromote}(기관 갱신·별칭 재지정·되돌리기·재승격 — actor user 경로 · raw는 encodeURIComponent 왕복) | CLI: scripts/institutions-seed(씨앗 적용+재구축 — LLM 0)
- **소유 상태**: paper_notes·classify_inbox·entity_sections·entity_revisions +
  엔티티 테이블 쓰기(승인 생성·V 검증 생성·D links·**V 저자 검증기의 authors 예외 쓰기** — §2 표)·author_identity_revisions·**institutions·institution_aliases·institution_alias_revisions·paper_institutions**(기관 4종은 C 시드가 없는 **K 단독 소유** — 씨앗은 C 컬럼을 읽기만 하고 정본 행은 K가 만든다)
- **수출 경계**: loadEntitySections(절 읽기 유일 관문)·entity-history 로더·버전 상수(PASS_*_VERSION)·
  paper_notes 앵커 형식(R이 소비)·classify_inbox kind 어휘(E 인박스 화면이 소비)·Verifier<T,V> 계약
  (E3에서 멤버 확장: auto 인입 2·로그 훅 3·VerifyOutcome — 검문 ② 통보분)·NOTE_CHANNELS(E 로더가
  로드 kind 파생)·entity-kind-tables(K·E 공용 디스패치 — 사실상 커널급, EntityKind 축의 서버 정본)·AUTHOR_LINK_KINDS·ENRICH_SCHEDULE/PeriodicKind(Pass D 주기 정책 — tsc 강제)·countAuthorVerifyTargets(O status-data 소비)·latestLlmReview(E 페이지 상태기)·computeOverlap(E lens-queries authorDetail 소비 — 화면 k/N과 검증기 evidence 단일 원천)·s2IdTakenByOther(identity-guards 단일 거처 — API author-identity가 재수출)·Verifier 옵셔널 훅 2(noteAttempt·targetNote)·VerifierDeps.s2AuthorExists·INSTITUTION_LINK_KINDS·countInstitutionVerifyTargets(O status-data 소비)·rebuildPaperInstitutions(C 주간 재수확 스텝 끝이 호출 — 파생 재구축 단일 원천)·aliasDisplayName/loadAliasMap(**M query2 extractOrgs가 normalizeOrg 대신 소비** — 별칭 규칙 한 벌)·institutionMovements/collapseToParent/institutionTrajectory(E 기관 페이지 소비)
- **수입**: papers·fullText(C 읽기)·buildPaperContext(C)·paper_references(V 로컬 증거)·authors 결정론 층(profile_snapshot·s2_affiliations — C 수확물 읽기)·s2AuthorDetails(C — 러너 기본값)·**기관 씨앗 3층 읽기 전용**(authors.current_affiliation·paper_authors.affiliation·papers.org — C 컬럼 무변, 쓰기 0: 기관 사이클은 이 세 열을 단 한 줄도 고치지 않는다)
- **세션 독립성**: **높음**(화면 없음 — 이번 V 사이클이 실증). 계약 밀도가 가장 높은 도메인: 수렴
  (기준선·카드 전이·fetchedAt류)·근거 필수·결정론 검증·버전 게이트.
- **주의**: kind 확장(저자·기관)은 K 단독이 아니라 **K+E 공동 사이클**(아래) — 저자 사이클(2026-09)이 첫 실적: K+E 공동 + C 위탁 태스크 1 + O 접촉 2. 기관 사이클(2026-09)이 둘째 실적이자 **C 위탁 0**의 첫 사례: 씨앗을 C가 이미 수확해 둔 컬럼에서 읽기만 해 K가 홀로 닫았다(대신 M 접촉 1 — normalizeOrg 흡수).

### E — 엔티티·렌즈 (개념·태스크·벤치마크·저자·기관이 페이지로 서는 곳)

- **소유 코드**: src/classify 중 lens-queries·entity-description·entity-history·section-edit |
  화면: app/tasks·concepts·benchmarks·authors(목록+[slug]·AuthorLinkCards)·institutions(목록+[slug]·movement-graph 정적 SVG·trajectory-bars·alias-table)·inbox(여정 큐 — journey-queue-client)·review(목록 — 하이라이트·메모·AI 답변 회수 피드, R 상태 **읽기 전용** · nav 탭 없이 보조 진입 3곳, §5 P2)·entity-sections-view 묶음·entity-link-cards(EntityLinkCards — 벤치마크·저자 카드는 래퍼)·**EntityRefreshButton/entity-refresh-state/entity-refresh-client**(저자 전용이던 것을 kind 매개변수화 — AuthorRefreshButton·author-client는 래퍼로 존속, 저자 페이지 동작 바이트 동일)·lens-markdown | 다음 행동 규칙 insights/paper-next-action(순수 — R 허브가 소비하고 `/inbox?paper=`·`/review?paper=`를 목적지로 부른다)
- **소유 상태**: areas·tasks·methods·benchmarks·paper_* 링크·**anchors**(앵커 ≤6 — 2026-09 N 사이클이 my_areas·task_area_map을 대체 · 코드 `src/anchors` · 쓰기 경로는 §2 소유권 표) — 단 **쓰기는
  3경로가 전부 타 도메인**(C 시드·K 승인/절·사용자 편집 API) → E는 "상태의 주인이되 읽기 전용 화면".
- **수출 경계**: lens-queries(M·O가 일부 소비)·엔티티 어휘(slug·aliases — K dedup이 소비)
- **수입**: loadEntitySections·entity-history(K 경계)·terms·nav-back(커널)
- **세션 독립성**: **중간** — 화면만 다듬는 사이클은 독립(B-Task 6 실증). **kind 확장 사이클은 K와
  공동**(지난 두 사이클 실증: 스키마→패스→페이지가 한 흐름 — 저자 사이클(2026-09)에서 §2 체크리스트 첫 적용, 기관 사이클(2026-09)에서 둘째 적용으로 재실증. 기관에서 얻은 추가 관례: 두 번째 kind가 같은 버튼을 필요로 하면 그때 일반화한다(EntityRefreshButton — 선제 일반화가 아니라 둘째 소비자 발생이 조건, defaultHttpCheck 승격과 같은 규칙)).
- **주의**: kind 삼항 사슬 ~10곳(위험 R5)이 이 도메인과 K에 걸쳐 있음 — 디스패치 전환(제안 E1)이
  이 경계를 tsc 강제로 바꿈.

### M — 지도 (관계성의 시각화 · 읽기 전용)

- **소유 코드**: src/graph(16파일·2,200줄 — query2·singularity·배치·인코딩 순수 모듈 — actor 배치는 09-25 삭제)·**src/entity-map**(8파일·1,032줄 — 엔티티 지도 순수 조립: vocab·types·edges·time-layout·force-layout·hull·build + load)·app/graph(graph3-client 3,309 + entity-map-client/legend/card/ui)·api/graph(cluster·stats·**entity**)·api/sky
- **소유 상태**: 없음(무상태 — edges·papers·venues·anchors·embeddings·citations·paper_institutions·paper_authors를 읽기만. 엔티티 지도는 `GET /api/graph/entity`가 요청당 조립(두 배치 동봉). 앵커 소속·색은 저장이 아니라 `loadPaperAnchors`가 요청당 1회 계산한다 — query2 노드 `anchor*` 칸·cluster 극점 배치 `src/anchors/layout.ts`).
- **수출 경계**: 없음. **수입**: C·E 상태 읽기, insights(venue-constants·주목 교차).
- **세션 독립성**: **최고** — E-2·G-2 지도 사이클들로 실증. 데이터 계약(edges·papers 컬럼)만 고정되면
  내부는 완전 자유.
- **주의**: graph3-client 단일 3,309줄(09-25 실측) — "손댈 때 모드 단위 분할" 원칙(§3 R-a).

### O — 운영·제어 (잡 레지스트리·단일 실행기·정책·이력·콘솔)

- **소유 코드**: src/jobs(ids·registry-meta·registry·scheduler·rate-window·backoff·signals·daemon-guards·policy·policy-bounds·llm-vocab·llm-call·llm-exec·status-vocab·state·run-record·loop·view·summary·manual-request·runners/*)·src/ops(job-runs·schedule·status-data·queue-cycle·venue-confirm)·app/status/jobs(상단 띠·전역 정책 카드·잡 표·이력 표)·api/jobs·api/ops/queue·
  scripts/register-task(-Job notes만 남음)·run-hidden·scripts/note-run(잠금·LISTEN·틱 골격 유지, 루프 본체는 잡 레지스트리 배선) | app/status(축소 —
  신선도·대기열·이력 요약 + "잡 관리 →" 링크) *(L 사이클 은퇴: `scripts/weekly-run.ts`·`src/ops/{weekly-steps,weekly-handler,run-weekly}`·`api/ops/run`·`api/notes/{policy,curate-now}`·`npm run ops:weekly`·정책 순수 모듈(run-policy·policy-store·policy-client·run-opts·stage-mode) — 잡 진입은 `/api/jobs/*`와 신호(`paper_ready:<id>`·`run:<jobId>`·`resume:<provider>`·`tick`)뿐)*
- **소유 상태**: job_runs(JobId 어휘 + 과거 값·status +partial·unit_count·provider/model)·llm_policy(전역 1행)·job_policy(잡별 — 0051 신설, 구 note_run_policy는 백필 후 0052에서 DROP) | 쓰기는 O의 정책 API·소비는 단일 실행기 · **명시 예외**: K의 저자·기관 갱신/재검증 API가 `requestJobRun(tx, "verify.<kind>")`를 호출해 `job_policy.manual_requested_at`을 세우고 NOTIFY `run:<jobId>`를 보낸다(구 runNowRequested true-only 규칙과 동형). 요청 취소는 갱신 플래그만 내린다(동일).
- **수출 경계**: 기록 계층(`src/jobs/run-record.ts` 한 벌 — 구 recordRun은 L 최종 리뷰 M3에서 은퇴)·요약 계약(K·C 생산자가 satisfies — **소비면 문법 2종**: 숫자 키는
  SummarizableKey(keyof)·비숫자 키는 `Partial<형상>` 캐스트, 새 키는 이 둘 중 하나에 얹을 것)·
  status-data 로더 · 공급자 모듈(`policy.ts` globalCallPolicy·pauseProvider·`scheduler.ts` routeProvider·`loop.ts` routedPolicy·`llm-call.ts` createLlmCaller·`llm-exec.ts` — R `src/qa/llm.ts`가 수입, 09-24 LLM 스택 통합). K 경계 소비: selectEnrichTargetsWithStats(기준선 오염·D 대기 동시 산출)·countAuthorVerifyTargets("저자 검증 대기" 카드 — 저자 사이클 O 접촉)·countInstitutionVerifyTargets("기관 검증 대기" 카드 — 기관 사이클 O 접촉. 반환은 `{promote, profile}` 두 칸: 단위가 표기와 기관으로 달라 로더가 합치지 않고 화면이 합을 보이며 hint가 가른다).
  **스텝 은퇴 절차**: 레지스트리·CHAIN_NEXT 삭제 + RETIRED_STEPS 등재 + enum 존치(과거 원장 행 보호).
- **수입**: 전 도메인의 잔량 로더(관측이 본업 — 유일하게 전 도메인을 읽는 것이 정당한 도메인).
- **세션 독립성**: **중간** — 관측 대상이 늘 때마다 같이 자람. 단 계약(요약 키 satisfies)이 통합을 지킴.

### 공유 커널 (모든 도메인이 기대는 것 — 변경은 특별 취급)

src/db/schema.ts(데이터 사전 겸 계약 문서)·src/db/client·terms.ts·nav-back.ts·
**display-helpers.ts**(화면 공용 표시 헬퍼 — S 사이클 신설, 머리주석의 입회 규칙 준수)·
label-from-slug·src/events·src/insights(venue-constants가 사실상 커널
상수 — 재배치 검토 대상)·tests/helpers(구 `src/llm`은 09-24 삭제 — LLM 경계는 O 공급자 모듈 `src/jobs/llm-{vocab,call,exec}.ts`·`src/notes/llm-provider.ts`, 웹 qa는 `src/qa/llm.ts`). **커널 변경 규칙**: 사이클의 독립 첫 태스크로 분리하고 전량
스위트로 검증(엔티티 kind enum·요약 키·SECTION_KEYS처럼 여러 도메인이 tsc로 묶이는 것이 의도).

## 2. 통합 계약 — "한쪽에서 끝낸 작업을 최소·강건하게 합치는" 규칙

**원칙: 도메인 간 결합 채널은 ① DB 테이블(소유권 표) ② 명시된 경계 모듈 ③ 커널, 셋뿐이다.**
(실측 위반 2건 — 화면→ingest 표시 헬퍼·ops→app/api/cron 역수입 — 은 **S 사이클에서 수리 완료, 현 위반 0**.)

### 상태 소유권 표 (쓰기 도메인은 표의 주인 — 새 쓰기 경로는 여기 등재가 곧 승인)

| 상태 | 쓰기 | 읽기 | 비고 |
|---|---|---|---|
| papers·서지·인용·venue·잡 계열 | **C** | 전 도메인 | applyVenue 단일 관문·source 격리 · **명시 예외(2026-09-19 J)**: 여정 확인 컬럼(meta_source·meta_confirmed_at·why_note — triage_confirmed_at은 09-20 분류 단계 폐지로 미사용·역사)는 사용자 확인 API(meta-confirm·retry override·PATCH why·업로드 whyNote)가 쓴다 — 수집 스텝이 쓰는 meta_source를 제외하면 전부 actor user 경로 · map_status 자동 입장(pending_entry→active)은 수집 큐 말단(runNextJob, ready만) |
| highlights·answers | **R** | R · O(insights/cross-attention) · E(app/review — loadReviewFeed 1경로) | **쓰기만 R 봉인** · 읽기 3경로 계약(새 읽기 경로는 여기 등재가 곧 승인 — 로더 1개씩) |
| paper_notes | **K**(note 잡) | R(앵커·노트 뷰)·E·O | 앵커 형식이 R과의 계약 |
| classify_inbox | **K**(적립·전이)·사용자(API) | E(인박스 화면)·O(잔량) | kind 어휘 **3종**(note 링크 채널 — 정본 `NOTE_INBOX_KINDS`, enum과 동일성 핀) · 구 5종(unmapped_task·unclassified_paper·split/merge_proposal·note_area_suggest)은 N 사이클에서 은퇴 — 0053이 행째 지우고 0054 커밋(T9)이 TS enum을 좁혔다 |
| anchors | **E**(사용자 — `POST /api/anchors`·`DELETE /api/anchors/[id]`·`PATCH /api/anchors/order`, 화면은 엔티티 페이지 토글·/graph 범례(읽기 `GET /api/anchors`))·**K**(명시 예외 2: 큐레이터 병합·폐기 적용이 병합 성공 직후 같은 트랜잭션에서 `moveAnchorEntity`/`dropAnchorEntity`로 따라간다 — 되돌리기 복원 포함 · 큐레이션 회차 ①이 task 앵커 `def_vector`·`def_model`을 채운다) | E(토글·/tasks·서재·허브·저자·기관)·M(범례·cluster 배치·노드 색)·K(큐레이터) | ≤6행 — 상한은 **API 검증**(DB 제약 아님) · **소속·색·유사도는 저장하지 않는다**(가드레일 ① — 순수 `assignAnchors` + 로더 `loadPaperAnchors` 한 벌, 요청당 1회) · `entity_id`에 FK 없음(병합 이전이 먼저 도는 순서 — A10·R1, 없는 엔티티는 로더가 `noMaterial`로 표시) · 색 = `position` 순 팔레트(`src/anchors/palette.ts` — 새 색 발명 금지) · paper_notes의 "앵커"(노트 인용 좌표)와 **이름만 같은 별개 개념** |
| entity_sections/revisions | **K**(D·V)·사용자(절 편집 API) | E(로더 경유만)·O | 읽기 1경로 계약 · author kind는 V 저자 검증기가 쓴다(D 아님 — ENRICH_SCHEDULE on_demand) · passDVersion = 그 절을 만든 프롬프트 버전(PASS_D_VERSION 또는 AUTHOR_PROFILE_VERSION) |
| 엔티티 6종(+authors 프로필 층 · institutions 전체)·paper_* 링크 | **C**(시드 · 서지 정체성 s2_author_id/slug 생성/aliases 축적(resolveAuthor) · 지표·s2_affiliations·s2_homepage·author_fetched_at·profile_snapshot 주간 수확)·**K**(승인·V·D links · **V 저자 검증기의 authors 예외 쓰기**: s2_author_id 재지정·s2_id_aliases·name 정규화·aliases·current_affiliation·links·identity_verdict/checked_at·verify_attempts·profile_refresh_requested_at 소비·profile_snapshot_at_refresh 복사 — 교정은 author_identity_revisions before/after 동반 필수 · 교정·되돌리기는 C 컬럼(지표·스냅샷·s2 프로필 층)을 **null로만** 만든다)·사용자(되돌리기·재검증·setS2·갱신 요청 API = K 경로 actor user) | E·M·O | 쓰기 3경로가 명시 예외 · s2_author_id는 C 정본이되 K 교정을 C(resolveAuthor)가 s2_id_aliases 조회로 존중한다 — C·K 두 도메인 계약(테스트 "교정은 재수확을 이긴다") |
| author_identity_revisions | **K**(V apply)·사용자(revert/setS2 API) | E(페이지 이력 블록) | 행 단위 되돌리기 원장 |
| institutions·paper_institutions | **K**(V 기관 검증기 승격·프로필 apply · 별칭 API · 시드 CLI)·사용자(재지정·되돌리기·갱신 요청 API = K 경로 actor user) | E(목록·상세·궤적·이동)·M(query2 표시 이름) | **C 시드 경로 없음**(씨앗 3층은 C 컬럼 읽기만 — authors.current_affiliation·paper_authors.affiliation·papers.org 무변) · paper_institutions는 **파생 전용**: 증분 갱신 금지, 별칭이 바뀌는 모든 경로가 같은 트랜잭션에서 rebuildPaperInstitutions로 통째 재생성 · 깊이 ≤ 2·순환 금지는 DB 제약이 아니라 apply·API 가드 |
| institution_aliases / institution_alias_revisions | **K**(규칙 INSERT·V 승격 apply)·사용자(재지정·되돌리기·재승격 API) | E(별칭 표)·K(재구축)·M(query2 aliasDisplayName — K 수출 loadAliasMap 경유) | 표기→기관 결정의 **단일 원장**(재구축은 읽기만 — 사용자 결정을 덮는 경로가 구조적으로 없다) · 행 삭제 금지(UPDATE + revisions 행) · 되돌리기는 최신 행만(author_identity_revisions 규칙 동형) · source=manual은 규칙·LLM이 덮지 않는다 |
| llm_policy | **O**(정책 API `/api/jobs/policy`·재개 API `/api/jobs/resume`)·단일 실행기(한도 감지 시 `pausedClaudeUntil`/`pausedCodexUntil`, 명시 예외) | O(단일 실행기·`/status/jobs`)·K(저자·기관 페이지의 공급자 정지 안내 — `providerPausedFor`) | 전역 1행(0051 신설) — provider·fallback·공급자별 model/effort 4칸·조용한 시간(start==end = 하루 종일)·일일 총량·정지 2컬럼(null = 정지 아님, 시각이 지나면 판정이 스스로 통과). 구 `note_run_policy`를 대체(백필 → 0052에서 DROP) |
| job_policy | **O**(정책 API `/api/jobs/[id]/policy`·수동 실행 `/api/jobs/[id]/run`)·K(저자·기관 갱신/재검증 API — `manualRequestedAt`만, 명시 예외) | O(단일 실행기) | 잡별 1행(0051 신설, pk = JobId) — enabled·perHour/intervalDays·provider/model/effort 덮어쓰기(null = 전역 상속)·수동 실행 표지(데몬이 소비하며 지운다 — NOTIFY 유실은 30초 안전망이 표지로 회수). 행 없으면 레지스트리 기본값 |
| job_runs | **O**(단일 실행기 — `src/jobs/run-record.ts`, 구 recordRun 은퇴) | O | 요약 키 satisfies · 요약 키 +3(llmClaude·llmCodex·llmFallbacks)·model=공급자 라벨 · +status(0048 — ok/failed/blocked/aborted · **진실 한 칸**: 성공 = status ok ∧ finished_at(`isOkRun`), 0056 기본값 제거 — 09-25 감사 A33 · 구 ok boolean은 읽는 소비자 0·쓰기만 동기, DROP은 다음 사이클) · +status partial(0051 — 일부 단위 실패·한도 전 중단, 1단계 백오프 1h = 틱 리듬)·unit_count·provider/model(잡이 실제로 응답받은 값 — 구 judge 행은 ollama) · job 어휘 = JobId 13종 ∪ 과거 값(weekly·evolution·notes·judge — 과거 행 보호, 신규 기록은 JobId만) · 즉시·배치 잡은 60분 버킷 1행에 누적(`run-record.ts` — 행 폭증 방지), 주기 잡은 회차 1행 · 요약 문장은 `src/jobs/summary.ts` 한 벌 |
| `src/journey/*`(stage·card-data·queue) | **상태 없음** — 쓰기 0 | E(/inbox 큐·Home 정리 블록)·R(/papers/[id] 카드)·O(뱃지 loadOpsQueueCounts) | **파생 경계 모듈**(2026-09-19 J 사이클 신설): 여정 단계는 새 표가 아니라 **papers 컬럼 4**(status·pdf_path·meta_source·meta_confirmed_at)의 **투영**이다 — `classify_inbox` pending은 09-20 개념 층 K 사이클 이후 단계 재료가 아니다(자동 승인 뒤 사람이 기다리는 카드가 없어 입력에서 `pendingSuggestionCount`가 빠졌다 · 그 행들은 이제 **계보 원장**이다) · 단계 규칙 단일 원천(`getJourneyStage` — `paper-next-action.ts`가 호출해 repair/confirm_meta를 얻는다, 규칙 이중 기술 금지) · **도메인 R/E 경계**: 소유는 E(엔티티·렌즈 화면)이되 R(논문 페이지)이 같은 카드를 소비하므로 새 소비자는 로더 1개씩 여기 등재 |
| `src/app/journey/*`(JourneyCard 2종(repair·meta)·journey-keys) | **E**(화면) | E(/inbox)·R(/papers/[id] collapsed)·Home(inline) | 카드 컴포넌트 **한 벌**(variant inline/focus/collapsed로만 갈린다 — 화면별 사본 금지) · 쓰기는 전부 API 경유(§3 화면 규율) · 처리 API는 논문 단위 한 트랜잭션·재처리 409 |

### 세션 운영 규약

1. **한 세션 = 한 도메인.** 브리프에 그 도메인의 §1 절(소유·경계·금기)을 싣는다. 예외 두 가지만 공동
   사이클: **kind 확장 = K+E**, **새 원천 추가 = C 단독이되 엔티티 시드가 생기면 소유권 표 갱신**. 실측(저자 사이클 2026-09): 저자 사이클 = K+E 공동(체크리스트 첫 적용) + C 위탁 태스크 1(스냅샷 수확·resolveAuthor 별칭 조회) + O 접촉 2(status-data 카드·note_run_policy 예외). 통합 검문 ③에서 K→authors 쓰기는 표의 명시 예외로 통과. 실측(기관 사이클 2026-09): K+E 공동 + **C 위탁 0**(씨앗은 기존 C 컬럼 읽기만) + O 접촉 1(status-data 카드) + **M 접촉 1**(map-stats normalizeOrg 삭제 → query2가 K의 별칭 원장을 읽는다) — "규칙 두 벌 금지"가 도메인 경계를 넘는 첫 사례이며, M은 읽기 전용 도메인이라 K 수출 경계 함수를 수입하는 형태로만 닿는다.
2. **다른 도메인 파일을 열게 되면** 그 파일이 상대 도메인의 수출 경계인지 §1에서 확인 — 아니면 그
   수정은 상대 도메인 몫(계약 위반 신호이므로 코디네이터에 보고).
3. **사이클 종료 = 통합 검문 4항**: ① 커널 diff 유무(있으면 전량 스위트 필수 — 어차피 관례) ② 수출
   경계 모듈의 시그니처·의미 diff 유무(있으면 소비 도메인 명시 통보 = 본 문서 갱신) ③ 소유 밖 테이블
   쓰기 grep 0 ④ 이 문서의 해당 도메인 절 갱신.
4. **물리 이동 최소주의**: 디렉터리 대개편은 하지 않는다(이 문서의 소유권 선언이 경계다). 이동은 경계
   위반 파일만 점진(venueLabel류 표시 헬퍼·verify의 벤치마크 형상·insights의 커널 상수).

### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측 2026-08-23 · 저자 사이클 첫 적용 2026-09 · 기관 사이클 **둘째 적용 실측** 2026-09 · 실행 구조 리뉴얼(L) 사이클 **여섯째 확장 유형**(잡) 2026-09)

E 사이클이 확장 비용을 "grep 규율"에서 "tsc 강제"로 바꿨다. 아래 이분 목록이 실측 원본이다 —
**tsc가 잡는 자리는 컴파일러를 따라가면 되고, 수동 자리만 사람이 기억하면 된다.**

**새 엔티티 kind(E1, 커밋 33bf46e·519738f · 저자 적용 2026-09 · **기관 적용(둘째 실측) 2026-09** — 목록은 이제 예측이 아니라 두 번 통과한 실측이다)**
- tsc 강제(schema enum에 kind 추가 시 빨강): 정의 **10자리** — `entity-kind-tables.ts`의 ENTITY_KIND_TABLES(테이블·컬럼 좌표 — link.quotes는 `AnyPgColumn | null`: 링크 테이블에 quotes가 없는 kind(paper_authors)를 null로 표면화)·ENTITY_NOT_FOUND·ENRICH_ALLOWED_TOOLS(구 PASS_D_ALLOWED_TOOLS)·**ENRICH_SCHEDULE**(Pass D 주기 정책 — on_demand kind는 PeriodicKind 좁힘으로 주간 D에서 tsc 배제, 저자 사이클 신설) / `entity-kind-ui.ts`의 ENTITY_PAGE_HREF·ENTITY_MARKDOWN / `prompts.ts`의 ENRICH_NOUN·ENRICH_SECTION_LABELS(구 PASS_D_NOUN·PASS_D_SECTION_LABELS — 2026-09-19 이름 정리) / `entity-labels.ts`의 **SECTION_LABEL_BY_KIND**(절 제목 — 저자 사이클에서 수동 자리였던 것을 tsc 자리로 전환) / `entity-kind-tables.ts`의 **PROMPT_SECTION_KEYS**(개념 층 K 사이클 신설, 커밋 c9443cb — `Record<EntityKind, readonly SectionKey[]>`, kind → `ENRICH_SECTION_KEYS`(=SECTION_KEYS 4절)|`PROFILE_SECTION_KEYS`(definition·usage 2절) 중 하나를 **반드시** 고른다. 다음 kind 확장이 놓치면 TS2739/TS2741 — "절 어휘"와 "그 kind에게 실제로 묻는 절"을 가른 자리라 새 kind는 여기서 둘 중 하나를 답해야 한다). 인덱싱 소비처는 저자 실측 **10자리**(TS7053 — enrich-excerpts 1·enrich-targets 2·entity-description 1·entity-history 2·section-edit 1·note-channels 3)이며 테이블을 채우면 자동 소멸. 두 enum(entity_sections/revisions) 동기는 별도 트립와이어. **기관 재실측(2026-09)**: 정의 9자리·인덱싱 10자리 **그대로 재현** — 컴파일 실험 (a) `entity_kind` enum에 `'institution'`만 넣으면 정의 **9자리**가 빨강 + 부수 1줄(`entity-kind-ui.ts` TS7006 — 9자리를 채우면 같이 사라진다), 10자리는 표를 다 채우자 전량 자동 소멸. 트립와이어 재실험 (c): `_entityKindEnumSync`를 지우면 빨강 **9건 = 트립와이어 1 + drizzle insert/where 오버로드 부수 TS2769 8**(다음 사이클이 "1건"으로 읽지 않도록 적는다 — 트립와이어가 없으면 enum 불일치가 무관해 보이는 오버로드 오류 8개로 흩어진다는 것이 그 자리의 존재 이유다). 표에서 처음 나온 형태 둘: `link.quotes: null`에 이어 **`aliases: null`**(별칭이 컬럼이 아니라 **원장 테이블**인 kind — dedup 경로가 컬럼 aliases를 전제하지 않는다는 것이 여기서 처음 증명됐다)·`cwcDescription: null`.
- 수동: schema enum 2곳+마이그레이션 · paper_X 링크 테이블 실물 · 페이지 라우트 2(목록·상세) · terms.ts 라벨(G-3 사용자 확정) · 벤치마크류 전용 프롬프트 게이트(isBenchmark·parsePassDOutput) · 시드 경로 · 허브(paper-hub-data 쿼리+필드+레인 호출+**래퍼 조건 수동 열거 page.tsx:239** — 빠뜨리면 그 레인만 있는 논문에서 블록 전체 무성 생략) · **레인이 아닌 kind는 허브 항목 면제**(저자 실측: position 순서가 의미인 서지 축은 헤더 저자 줄 링크만 — paper-hub-data·EntityLaneChips·래퍼 조건 무변) · Pass D 밖 kind(on_demand)는 프롬프트 게이트·시드 경로 대신 **검증기 select가 편입 조건**(저자: paper_authors ≥ AUTHOR_ENTITY_MIN_PAPERS · 기관: paper_institutions ≥ INSTITUTION_ENTITY_MIN_PAPERS — 별도 플래그 없음) · terms.ts 라벨은 기존 항목이 있으면 추가 0(저자 실측)이되 **없으면 1줄 추가**(기관 실측: `institutions: {en:"Institutions", ko:"기관"}`).

**기관 적용 실측표(2026-09 · 5번째 kind `institution`)** — 체크리스트 자리별로 실제 무엇을 했는가(다음 kind의 브리프 재료):

| 자리 | 기관에서 실제로 한 일 |
|---|---|
| schema enum 2곳 + 마이그레이션 | `entity_sections.entity_kind`·`entity_revisions.entity_kind`에 `'institution'` · `drizzle/0047_institution_entity.sql`(테이블 4·인덱스 2·자기참조 FK 3(institutions 2 + revisions 1) — 이름 63자 절단 NOTICE는 0045와 같은 무해) |
| ENTITY_KIND_TABLES | entity `institutions(id/slug/name)` · link `paper_institutions(paperId/institutionId)` · **quotes null**(paper_authors 동형 — 발췌 폴백 미도달) · **cwcDescription null** · **aliases null**(별칭은 컬럼이 아니라 원장 테이블 — 새 형태) |
| ENTITY_NOT_FOUND | "해당 기관이 없습니다" |
| PASS_D_ALLOWED_TOOLS | `undefined`(on_demand — 도구는 검증기 팩토리가 답한다: `["WebSearch"]`) |
| ENRICH_SCHEDULE | `on_demand` — PeriodicKind 좁힘이 주간 D 경로에서 institution을 tsc로 배제(저자에서 신설한 자리의 둘째 사용) |
| ENTITY_PAGE_HREF · ENTITY_MARKDOWN | `/institutions/${slug}` · ConceptMarkdown(기본) |
| PASS_D_NOUN · PASS_D_SECTION_LABELS · SECTION_LABEL_BY_KIND | "기관" · 절 라벨은 **두 층**(프롬프트 `INSTITUTION_SECTION_LABEL`(prompts.ts — 긴 형, PASS_D_SECTION_LABELS.institution) / 화면 `SECTION_LABEL_BY_KIND.institution`(entity-labels.ts — 짧은 형: 어떤 곳인가 / 서재에서의 궤적)) — 저자 `AUTHOR_SECTION_LABEL` 관례 그대로다. 같은 층 안에서 두 벌을 만들지 않는 것이 규율이지, 프롬프트와 화면이 한 상수를 공유하라는 뜻이 아니다 |
| paper_X 링크 테이블 실물 | `paper_institutions`(via·author_count) — **파생 전용**(증분 금지·전량 재구축) |
| 페이지 라우트 2 | `/institutions`(목록+이동 소형 그래프) · `/institutions/[slug]`(절·궤적·논문·저자·유입유출·별칭 표) |
| terms.ts | `institutions` **신규 1줄**(저자와 달리 기존 항목 없음 — 작업 트리 타 세션 파일이라 코디네이터가 커밋) |
| 시드 경로 | CWC 시드 없음 — `scripts/institutions-seed.ts`(씨앗표 적용 + 재구축, LLM 0, 코디네이터 실행) |
| 허브 | **면제**(레인이 아닌 kind — 저자에서 세운 규칙의 둘째 적용. 논문 페이지 소속 칩은 타 세션 파일이라 §13 이월) |
| 검증기 팩토리 | `VERIFIER_FACTORIES` +1(셋째 — benchmark → author → institution이 곧 예산 우선순위) |
| outcome 어휘 | +`promoted` → **6자리**(OUTCOME_KEY·라벨 Record·job-runs 키·summarizeRun pick·passVDoneLine 칸(L 최종 리뷰 M3에서 은퇴 — 지금 확장은 5자리)·트립와이어 테스트) |
| 새 노트 채널 | 해당 없음 |
| O 접촉 | /status "기관 검증 대기" 카드 1장(`{promote, profile}` 두 칸 — 표기 수/기관 수) |
| M 접촉 | `normalizeOrg` 삭제 → query2 extractOrgs가 별칭 원장을 읽는다(**규칙 한 벌** — 도메인 경계를 넘는 첫 SSOT 흡수) |

**새 노트 채널(E2, 커밋 c2357e9·c131cad)** — 채널 +1 = `note-channels.ts` 기술자 1개 + 계약 테스트.
- tsc 강제: NOTE_CHANNELS 전수성·BY_INBOX_KIND satisfies·classify_inbox enum 소비 4곳(spread). NoteChannel<K>가 key↔inboxKind 짝 강제.
- 수동: SystemPackage 키·프롬프트 어휘 · **화면 표시 배선**(inbox-data·paper-suggestions-data의 kind별 필터→명명 필드 — 로드는 NOTE_CHANNELS 파생이지만 표시 배선은 수동. 놓치면 "적립되나 화면 0곳·뱃지만 세는" W2-2 데드엔드) · 엔티티 kind 축 선행.

**새 검증기(E3, 커밋 d383328·cfd0ef6 · 저자 검증기 등록 2026-09 · **기관 검증기 등록(셋째) 2026-09**)** — **팩토리 1줄 등록이 전부**(러너·집계·로그·count 자동 수용 — 빈 스텁 실측 → 저자·기관 검증기가 실증). 수렴 마커는 카드 status 전이 **또는 엔티티 행 마커**(authors.identity_checked_at·profile_refresh_requested_at · institutions.profile_checked_at·profile_refresh_requested_at — apply 첫 문장 가드 UPDATE) **또는 원장 행 상태 전이**(institution_aliases.source `pending`→`llm` — 기관 승격에서 처음 나온 셋째 형태: 대상이 엔티티가 아니라 **표기 묶음**이다) + 재시도 상한(verify_attempts < 3, noteAttempt 훅 — 묶음이면 raw 전부 +1). **[L 사이클 후기 2026-09-23]** 검증기 3종이 잡 3개(`verify.benchmark|author|institution`)로 갈라져, 새 검증기는 팩토리 등록에 더해 `src/jobs/ids.ts` 잡 id·`registry-meta.ts` 메타·`registry.ts` 러너 배선(`createVerifyRunners(kind)`)이 필요하다(§2 L1 체크리스트).
- tsc 강제: Verifier 계약 멤버(TS2741)·outcome 어휘(VerifyOutcomeKind TS2322)·어휘 확장 시 정확히 2자리(OUTCOME_KEY satisfies·라벨 Record) + 요약 키를 분리하면 job-runs NoteRunSummary·summarizeRun pick·트립와이어 테스트(저자: +3키 vProfiled·vCorrected·vAmbiguous · 기관: +1키 vPromoted — **기관 프로필은 저자와 같은 vProfiled를 공유**한다: 로그 ref `institution/<slug>`가 kind를 말하므로 칸을 또 나누지 않는다. 승격만 단위가 달라(묶음 1 = 표기 N) 분리). **tsc가 못 잡는 자리 1곳**(테스트가 유일한 핀 — T3 실측. 회차 합계 줄 passVDoneLine은 L 최종 리뷰 M3에서 은퇴해 2곳 → 1곳): 잡 러너 counters의 `...tally` 전개(초과 속성 검사 미적용). 옵셔널 훅 2(`noteAttempt`·`targetNote`)는 미구현 = 무동작(벤치마크 바이트 불변).
- 수동(저자 사이클에서 이월 4건 해소): 요약 키는 검증기별 분리(failedV·vUnparsed는 공용 유지 — 로그 ref `author/<slug>`가 kind를 말한다) · 예산 목록 순서 기아는 단일 노브 유지 + 러너 로그 2줄("예산 소진 — … 건너뜀"·선별 줄 name) + /status "저자 검증 대기" 카드 + 초기 소진 CLI(`--verify-limit N`) · defaultHttpCheck는 `src/verify/http-check.ts`로 승격(둘째 소비자 발생 = 조건 충족) · local-evidence spellings 관례는 저자 미사용(저자 로컬 증거 = `verify/author/local-evidence.ts` overlap k/N — V 스펙 §4 "재사용 가능 유일 조각" 예측은 빗나감, 정직 기록). **기관 추가 실측(2026-09)**: 예산 기아가 3순위에서 현실이 됐다 — 대응은 여전히 단일 노브 + /status 카드 + 초기 소진 CLI(구조 변경 없음) · 로컬 증거는 **또 재사용되지 않았다**(기관 증거 = 편수·연도×영역 궤적·상위 저자·유입유출 — 세 검증기 모두 자기 증거 모듈을 가진다: "검증기의 로컬 증거는 공용화 대상이 아니다"가 이제 3회 실측이다) · 한 검증기가 **두 mode**(promote 묶음 / initial·refresh 기관)를 갖는 첫 사례이며, select가 버킷을 이어 붙이고 target 유니온이 mode를 나르는 형태로 Verifier 계약 변경 **0**. **L 사이클 후기(2026-09)**: 예산 기아는 구조로 해소됐다 — 검증기마다 잡 1개(`verify.benchmark`·`verify.author`·`verify.institution`, `VERIFIER_FACTORIES` 이름과 1:1)가 시간당 상한을 따로 갖고 라운드로빈으로 교대하므로 "단일 노브 + 초기 소진 CLI"(`--verify-limit`)는 은퇴했다. 새 검증기 = 팩토리 1줄 + 아래 "새 잡(L1)" 1건. **[L 후기]** 예산은 잡별 시간당 상한(`job_policy.per_hour`)이라 검증기 목록 순서는 더 이상 우선순위가 아니다(라운드로빈).

**새 허브 레인(E4, 커밋 d539ed8)** — props 한 벌(라벨=terms.ts tKo·href=ENTITY_PAGE_HREF·비대칭은 title/dot/variant 필드). 수동: 위 허브 항목과 동일(래퍼 조건·데이터 쿼리).

**절 키 확장(공용 SECTION_KEYS, 개념 층 K 사이클 — 커밋 c9443cb·ff467d7)** — E1~E4(kind·채널·검증기·레인)와 다른 **다섯째 확장 유형**: kind 축이 아니라 **다섯 kind가 공유하는 배열 자체**가 넓어진다(`schema.ts`의 `SECTION_KEYS`: definition·usage 2개 → definition·**history**·usage·**related** 4개). tsc 강제: 정의 **9자리** — 컴파일 실험(2026-09-20: `SECTION_KEYS`를 2개로 되돌리고 `npx tsc --noEmit` → 빨강 **25건 / 9파일**, 소스 12건·4파일 + 테스트 13건·5파일). 그 9자리는 `prompts.ts`의 `ENRICH_SECTION_LABEL`·`ENRICH_BENCHMARK_SECTION_LABEL`·`AUTHOR_SECTION_LABEL`·`INSTITUTION_SECTION_LABEL` **4**(각각 `Record<SectionKey, string>`. `ENRICH_SECTION_LABELS`(`Record<EntityKind, …>`)는 이 넷을 **가리키기만** 해 빨개지지 않는다 — 5 kind가 표 4벌을 공유하므로 "kind마다 한 자리"가 아니다) / `entity-labels.ts`의 `COMMON_SECTION_LABEL` + `SECTION_LABEL_BY_KIND`의 author·institution **인라인 리터럴 2** = **3**(method·task·benchmark는 COMMON 공유) / `notes/types.ts` `parseEnrichOutput`의 `EnrichOutput` 리터럴 **2**(`empty`·반환). 소비 자리 **3**(TS2345/TS2367 — `prompts.ts`의 `openKeys.includes("history")`·`("related")` 2 · `concept-wiki.tsx` `renderText`의 `key === "related"` 1)은 정의를 채우면 자동 소멸한다. 수동 **5**: ① `PROMPT_SECTION_KEYS`에서 kind마다 4절(`ENRICH_SECTION_KEYS`)/2절(`PROFILE_SECTION_KEYS`) 중 선택 — 위 E1의 10번째 tsc 자리와 같은 상수다 ② 절 파서의 관용(`EnrichOutput`을 `Partial`로 — 없는 키는 "보장이 아니라 천장", 커밋 4f4c198. 컴파일러가 못 잡는다) ③ 새 절의 프롬프트 규칙 문장(history=출처 표기 `ENRICH_HISTORY_RULE` · related=후보 목록 밖 slug 금지 `ENRICH_RELATED_RULE` + `enrich-neighbors.ts` 후보 블록 — 커밋 1cfc0d3) ④ 이력 2차 정렬을 사전순이 아니라 **절 어휘 순서**로(커밋 dbec1e6 — 2절일 땐 우연히 같았고 4절이면 갈린다) ⑤ enrich 대상 정렬 `pending_first`(절 0개·링크 3편 도달 개념 우선, 커밋 058f1b9). 이 다섯은 kind마다 반복하는 자리가 아니라 **한 번만** 손댄다는 점이 E1의 "kind마다 10자리"와 다르다. `ENRICH_PROMPT_VERSION`은 `d2-0`으로 올려 전량 재보강을 열었다(커밋 df33e91).

**새 잡(L1, 커밋 a68a530~236f4ca — 실행 구조 리뉴얼 사이클, master ff 병합 2026-09-23)** — E1~E4(kind·채널·검증기·레인)·절 키 확장과 다른 **여섯째 확장 유형**: kind 축이 아니라 **실행 단위(잡 레지스트리)**가 늘어난다. 잡 1개 추가 = `src/jobs/ids.ts`의 `JOB_IDS` 1값 + `src/jobs/registry-meta.ts`의 `JOB_META` 1항 + `src/jobs/registry.ts`의 `RUNNERS` 1항 + `src/jobs/summary.ts`의 `SUMMARY_RULES` 1항(`JOB_REGISTRY`는 `JOB_META`·`RUNNERS`를 `Object.fromEntries`로 합친 캐스트라 스스로 빨개지지 않는다). `job_policy.job_id`·`job_runs.job` text enum·신호 파서 `run:<jobId>`·API `[id]` 가드(`isJobId`)는 `JOB_IDS` 파생이라 자리 0.
- tsc 강제 — 컴파일 실험(L 사이클 2026-09-23 실측, 커밋 흔적 0): ① **추가**(`JOB_IDS`에 가짜 id 1개) → 빨강 **3건 / 3파일**, 전부 TS2741 — `registry-meta.ts` `JOB_META: Record<JobId, JobMeta>` · `registry.ts` `RUNNERS: Record<JobId, JobRunners>` · `summary.ts` `SUMMARY_RULES: Record<JobRunName, SummaryRule>`. 이 셋이 곧 정의 자리다(엔티티 kind enum 확장 시 자리가 빨개지는 것과 동형 메커니즘). ② **제거**(`judge` 1건 제외) → 빨강 **55건 / 17파일** — 소스 6건·5파일(정의 4: `JOB_META`·`RUNNERS`·`SUMMARY_RULES` 초과 속성 TS2353 + `JOB_ORDER` 원소 TS2322 / 소비 2: `status/page.tsx` `jobName("judge")` TS2345 · `runners/judge.ts` `JOB_META.judge` TS2339) + 테스트 49건·12파일(scheduler 14·judge 러너 7·summary 6·view 6·policy 4 등 — 리터럴 id를 쓰는 핀). 되돌리면 오류 0(추적 밖 `.next/types` 낡은 산출물 2줄 제외)으로 복귀 확인.
- 수동(추가 때 tsc가 못 잡는 자리): 화면 순서 `JOB_ORDER`에 넣기(`readonly JobId[]`라 빠져도 조용하다 — `tests/jobs/registry-meta.test.ts`가 "JOB_IDS의 순열·LLM 그룹이 앞"으로 핀) · `describe`(what/when/why) 3줄(ⓘ 호버가 그대로 보여준다 — 빈 문자열 금지, when은 기본 주기·창·모드와 같은 말이어야 한다: 같은 테스트가 대조) · `group`/`mode`(immediate·batch·periodic)/`usesProvider`/`usesWindow`/`cheapBacklog`(웹 표가 렌더마다 hasWork를 불러도 싼가)/`unit` 판단 — 규칙 표가 `registry-meta.test.ts`·`registry.test.ts`에 핀돼 있어 함께 고친다 · 실행 입구: **runRound가 있으면 회차, 없으면 runOne**(예: curate는 periodic이면서 LLM 회차 러너 — mode가 아니라 러너 형상이 가른다) — 스케줄러가 아니라 사람이 고른다 · `hasWork`: harvest 중 cwc·github·conferences·rebuild와 curate는 주기만 본다(상수 1 — 대상이 외부 목록·전량 재구축·임베딩 동반이라 판정마다 셀 수 없다), s2·authors는 대상 수를 실제로 센다(`s2Backlog`·`authorProfileTargets`), 즉시·검증 잡은 큐를 센다(note·suggest `countPaperQueue` · verify.*는 검증기 select 재사용) — 의존은 선언하지 않고 hasWork의 데이터 조건으로 대체한다 · `job_policy` 행은 없어도 된다(레지스트리 기본값, 저장 시 upsert — 코드 자리 없음) · 새 verify.* 잡은 `VERIFIER_FACTORIES` 이름과 1:1(`registry.test.ts` ③).

## 3. 레이어 규율 (가로축 — 전 도메인 공통)

- **L0 상태**: schema.ts 단일 정본·주석=계약·text-enum(DDL 불변)·source/actor 컬럼으로 사람 판단 격리.
- **파이프라인(쓰기)**: 멱등·전량 교체·완주 후 마킹·단일 출구·트랜잭션·수렴 계약(재시도 경로+예산 상한).
- **로더(읽기)**: 다형·민감 상태는 단일 관문 로더만(loadEntitySections·status-data·lens-queries).
- **화면**: 조인 전용(파생 사본 금지 — src/app DB 쓰기 0건 실측)·쓰기는 API 경유·API는 route 얇게+
  logic.ts 분리 **또는** 도메인 모듈(src/*) 위임+tests/api(신규 필수·기존 인라인 6종은 손댈 때 전환).
- **횡단 관례**: 주석=계약+트립와이어+무력화 실측 / 버전 상수 게이트 / 결정론 우선(LLM은 회색지대만 — 회색지대 = 하중 신호 3종도, 명목 증거 3종(빗변·S2 `background`·intro/related 한정 언급 — 2026-09-24 후자 둘 추가, `tier.ts decideTier`)도 없는 진공. **진공은 LLM에 묻지 않는다** — 2026-09-24 judge 잡(Ollama qwen3:14b) 은퇴: 판정 50건 중 기본값 nominal과 다른 결과가 1건뿐이라 nominal·auto로 두고 `needsLlm` 표지(뜻은 이제 "규칙 미판정")를 /reconcile 인용 중요도 덱이 골라 사람이 load로 올린다. 구 판정 이력(`signals.llmJudged`)은 rebuild 보존 분기가 존중) /
  외부 API는 게이트+백오프/순수 매핑/API 함수 3층 동형 / 새 색·상수 발명 금지(SSOT 파생) / **LLM 호출은 공급자 모듈 경유** — claude 인자·프롬프트 바이트 불변 · codex는 allowedTools→`--search` 번역 · 폴백 사유는 가용성(throw·빈 응답)만, 파싱 실패 비대상 · 실행 파일 탐색(PATH `where` → win32는 Codex 데스크톱 번들 glob) · 러너 인자는 `--once`·`--job <id>`뿐(구 `--provider`·`--no-fallback`·`--verify-limit` 등은 L 사이클에서 은퇴 — 모르는 인자는 거부, 공급자·폴백·예산은 정책 2표(`llm_policy`·`job_policy` 덮어쓰기)만 정한다) / **별칭 규칙은 한 벌만**(기관 사이클 — 표기→정본 매핑의 단일 원천은 `institution_aliases` 원장이다: 규칙·LLM·사용자 결정이 같은 표에 행으로 산다. 코드에 박힌 둘째 벌은 금지 — `map-stats.ts normalizeOrg`(부분 문자열 포함 사슬)를 **삭제**하고 M의 query2 extractOrgs가 원장 조회(`aliasDisplayName`)를 쓰도록 흡수했다. 새 규칙이 필요하면 씨앗표(`SEED_ALIASES`, 순수·테스트 핀)에 넣지 함수를 또 만들지 않는다).
- **R-a 거대 클라 파일**(graph3-client·리더 묶음): 선제 분할하지 않는다 —
  손댈 때 모드/레이어 단위 분할+순수부 탈출(src/graph·src/viewer 관례).
- **R-d 프로세스 경계**: S2 게이트는 프로세스 내 싱글턴이다 — 실행 구조 리뉴얼(L) 사이클부터 harvest 잡(s2·authors 등)도 note·enrich·verify와 같은 단일 실행기 프로세스(`scripts/note-run.ts`) 안에서 돌아 "주간 러너"라는 별도 프로세스는 없다. 웹의 수동 수확(`api/harvest` — deps는 같은 `runners/harvest.ts`에서 받는다)은 dev 서버 프로세스라 데몬과 게이트를 공유하지 않는다(겹치면 S2 요율이 합산된다 — 구 "주간 러너는 dev 서버 정지 상태에서" 규칙의 후신). 동시 기동은 advisory lock 7101이 막는다(구 note-run-guard는 J 사이클에서 폐지). 공급자 호출의 좌초 창은 **fallback이면 호출당 ×2**(주·보조 각 timeout) 규칙 유지.

## 4. 설계 점검 — 위험 대장 (49건 실측 요약)

### 🔴 활성 결함 (4) — **전부 S 사이클에서 해소(2026-08-22)**
| # | 내용 | 해소 |
|---|---|---|
| ~~R1~~ | 병합 시 절·이력 미이관 | 이관+트립와이어(19cfedf) — to 우선·잠금 보존·이력 전량. 사용자 잠금 코너·이력 그림자는 수용 명문(530819b) |
| ~~R2~~ | 수확 조립 2곳 중복 표류 | 조립 단일 원천화·filter 표류 수리(f81da49) — 배치 진입점 2곳 한정(스텝 deps는 makeSteps 관할) |
| ~~R3~~ | wiki 죽은 스텝 | 제거 + RETIRED_STEPS 은퇴 명부(f81da49·07cae91) — 명부 밖 미등록 스텝은 failed 신호 |
| ~~R4~~ | harvest 예산 누수 | 식별자 필터 대칭·remaining 수렴(f81da49) + CWC 정렬 핀(07cae91) |

### 🟠 확장 마찰 (7 → 잔여 1) — **E 사이클에서 해소(2026-08-23)**
~~R5~~ kind 삼항 → Record 디스패치(33bf46e — 폴스루 소멸·selectEnrichTargets는 ENTITY_KINDS 파생) ·
~~R6~~ Pass B 3중 복제 → 채널 디스크립터(c2357e9 — 차이는 필드로 표면화·task 무게이트는 실측 존중
dedup:null) · ~~R7~~ V 범용화 8항목 이행(d383328 — 팩토리 목록·auto 계약 승격·VerifyOutcome) ·
~~R8~~ 레인 칩 3벌 → 1컴포넌트(d539ed8 — HTML 바이트 등가 실증) · ~~R9~~ 벤치마크 형상 benchmark/
이사 완료 · ~~R11~~ baselinePaperIds 개명. **잔여: R10 다형 FK 부재**(무결성=로더 규율 — kind 4종째
때 재평가 → **저자(4종째) 재평가 2026-09: 유지**. authors 행에 hard delete 경로가 없어(src/corpus/delete-paper.ts는 paper_authors 링크만 정리·authors 행 무접촉 — `grep -rn "delete(authors)" src/` 0건 실측) entity_sections/revisions(author)·author_identity_revisions(FK cascade) 고아가 생길 경로가 없다. 무결성은 여전히 로더 규율(ENTITY_KIND_TABLES 조인). 덧: 0045의 author_identity_revisions 자기참조 FK는 이름이 63자를 넘어 Postgres가 절단했다(NOTICE truncate_identifier — 동작 무영향·drizzle 스냅샷 이름과 상이). 위 확장 체크리스트가 위험 완화의 실측 지도).

### 🟡 성장 비용 (8) — 코퍼스·이력 증가에 선형
R12 /status의 fullText 전량+해시 2회·revisions payload 전량(처방 DISTINCT ON+인덱스가 **3파일 주석
사본** — 본 표가 이제 단일 원천) · R13 인박스 jsonb 전량 스캔 2곳(payload paperId 컬럼 승격이 처방) ·
R14 V 명부 전 행 스캔·프롬프트 어휘 전량(수백 종부터) · R15 createTestDb 마이그레이션 선형(90본이면
스위트 2배 — 스쿼시 의식적 결정 필요) · R16 papers 허브 비대(관심사 7~8개 50컬럼 — ALTER 관성) ·
R17 이력 단조 증가 무카운터 · R18 홈 papers 이중 로드·수집 후보 corpus 전량 · R19 S2 게이트 프로세스
경계(§3 R-d로 수용)

### ⚪ 표류·잔재 (16 → 잔여 2) — **대부분 S 사이클에서 해소**
해소: 죽은·중복 API 4 삭제 · backfill 로그·register-task 간격·"35분" UI 사본 5곳 정정 ·
note-run-guard STALE_MS 예산 산출화(2h~24h 클램프) · 상수 SSOT(MISC 색 — 정본 my-areas 파생 5곳 — 현 정본 `src/anchors/palette.ts`·
venue 좌표 export·요약 키 satisfies 전 잡 확장 — 소비면 2문법) · retry Db=any 수리 · **버전 3종 동반
상향 트립와이어**(prompts.test 체크리스트) · **기준선 오염 카운터**(/status 노출 — selectEnrichTargetsWithStats).
잔여 2: lens-queries 동결발 loadEntitySections 이중 로드 3곳(동결 트레이드오프 — E 사이클 판단) ·
동결 테이블 잔재 3종(의도된 잔존) · ~~graph3-client·view3의 MISC 클라 의도 사본~~(09-25 감사 — 사본 없음: graph3 `MISC_TASK`는 태스크 키, view3 `LANE_HUE`는 palette 파생 뒤 B1 삭제).

### 🔵 비대·무테스트 (6)
graph3-client · 리더 클라(렌더 테스트 0) · 인라인 무테스트 API 6종
(palette는 삭제 콘솔 검색 소스 겸직) · 렌더 테스트 기법 4파일 미확산 · types.ts 클라 번들 규율
주석뿐 · win32 shell:true 전제 의존

**총평**: 계층·계약·테스트는 기준 이상으로 건강(계층 위반 실측 2건). 부채의 중심은 ① 동형 코드 복제
관성 ② 성장 축 무관측 ③ 거대 클라 파일. 도메인 경계는 이미 사실상 존재(결합이 DB 경유) — 이 문서가
그것을 명시 계약으로 승격한 것이 이번 재정립의 본체다.

## 5. 실행 제안

> **단계 이름 대응표**: 구 Pass A/B/D/V = `note`·`suggest`·`enrich`·`verify`(2026-09-19 이름 정리 — 본문의 옛 표기는 이 표로 읽는다). 코드 심볼·컬럼·CLI(`--job <jobId>`·`--once` — 실행 구조 리뉴얼(L) 사이클에서 구 `--stage`를 대체, 값은 잡 id 13종 — 09-24 judge 은퇴)·화면 문구는 신 이름만 쓰고, 아래 배너·§2 실측표의 옛 표기는 그 사이클의 역사 기록이라 존치한다. **Pass C → 앵커 묶음(N)**: 구 Pass C는 잡·단계로 구현된 적이 없고 N 사이클의 **읽기 시 계산**(`src/anchors/assign.ts` 소속 · `layout.ts` cluster 극점 배치)으로 흡수됐다 — 잡 레지스트리에 cluster 잡은 없다. 옛 "내 Area"(my_areas)는 "앵커"로 읽는다.

### ~~S — 수리 사이클~~ **완료(2026-08-22 · repair-s 병합)** — S1~S9 전부 이행
커밋 6개(태스크 3 × 본체+리뷰 라운드): 19cfedf·530819b(K·O) / f81da49·07cae91(C) / 40bebd8·25fc673
(API·상수·경계). 테스트 1638→**1680**(+42) · 리뷰 확정 2건(createdAt 보존 무핀·unrecognizedStyle 소비면
사슬 구멍) + minor 19건 전부 수정 · 경계 위반 0.

### ~~E — 확장 준비 사이클~~ **완료(2026-08-23 · ext-ready 병합)** — E1~E5 전부 이행
커밋 8개(태스크 4 × 본체+리뷰 라운드): 33bf46e·519738f(kind 디스패치) / c2357e9·c131cad(채널
디스크립터) / d383328·cfd0ef6(V 범용화) / d539ed8(레인 칩 — 리뷰 무수정 APPROVE). 테스트 1680→**1689**
· 전 구간 순수 리팩터(바이트 불변을 차등 하니스·213케이스 프롬프트 실측·HTML 등가 4픽스처로 증명) ·
확장 강제력은 §2 확장 체크리스트(컴파일 실험 실측)로 정본화. 스펙 문언 정정 2건: task 채널은 원래
무게이트(dedup:null로 표면화)·ENTITY_NOUN은 terms.ts G-3 소유와 충돌해 미도입.

### ~~A — 저자 엔티티 사이클~~ **완료(2026-09-17 · author-entity 병합)** — T1~T8 전부 이행
커밋 33개(태스크 8 × 본체+리뷰 라운드 · 수정 라운드 T2·T5 각 1 · 최종 리뷰 fix wave 1 + scoped fix 1): d12ae69·583105f(T1 커널)
/ 21ecc4b·5f2b935·e5793c0·41649bc(T2 C 위탁) / 1a5a489(T3 V 계약) / 0974d2e(T4 절 인입 추출) / 84cd456..8ce554f(T5 검증기)
/ 16667f6..ef96542(T6 API) / bef00a4..1298e74(T7 화면) / edfc2d7·9309ca8(T8) / 18f2e4c·6f9b9e7(최종 수정). 테스트 1689→**1886**
· tsc 0 · 0045 적용(slug 4,050/4,050 · 자기참조 FK 이름 63자 절단 NOTICE 무해). **초기 소진 실측(30·30·30·41)**: 3편+ 110명
전원 검증 — 프로필(confirmed) **97**·교정 **0**·모호 **13**(전부 Gemini 1.5/2.5류 초다저자 논문의 S2 파편·병합 프로필 —
검증기 거부 정당, 탈출구는 수동 S2 id 지정·재검증) · links 82명/172항목(HTTP 실측 통과) · 표시명 정규화 92 · 소속 93 ·
절 definition 97/usage 110 · 원장 110행 · 1종 ≈ 85초 · 세션 한도로 죽은 회차의 환경 실패는 attempts 원복 후 재선정으로 자기 회복.
판정 기록: 스펙 §15(14건)·플랜 §0 D1~D20·SDD 원장 Ruling. 이월: 되돌리기 스택 깊이 §5.3 문서화·evidence[] PII 게이트 밖·
countAuthorVerifyTargets 상관 count 비용(R 대장)·decodeURIComponent [slug] 4곳 스윕·S2 429 백오프(선충전 110명 = 52분).

### ~~P — LLM 공급자 이중화~~ **완료(2026-09-17 · llm-provider 병합)** — T1~T5
커밋 8개(T1 정책·스키마 / T2 공급자 모듈 / T3 폴백 규칙 + 리뷰 라운드 1 / T4 러너 배선 + 리뷰 라운드 1 / 마감 문서 / T5 실측):
5362f28(T1) / d0c71a9(T2) / 8b9d145·2f4f4be(T3) / 17f4afc·ac7ae28(T4) / f9aa4b9(마감 문서 — 각주·관례·배너) + 이 커밋(T5 — stderr pipe·사유 뒤 300자 한 줄·배너 수치).
테스트 1886→**1911** · tsc 0 · 0046 적용(note_run_policy +provider·fallback·codexModel).
사전 실측 2건(공급자 모듈 경유 — 러너 밖 직접 호출): codex exec **10.5s** · `--search` **14.5s** 정확.
T5 실측(러너 경유, 저자 refresh 1종씩): `--provider codex` **13.5s**(JSON 파싱·refresh 적용·요약 llmCodex 1·model codex:gpt-6-astra·%TEMP% 잔류 0) · 폴백(`CODEX_HOME=C:\nope`) codex 즉시 실패 → claude **71s** 응답(요약 llmClaude 1·llmFallbacks 1). 실측이 낳은 수정 2: codex exec가 stderr에 **프롬프트 전문**을 되뿌려(호출당 80줄+) stderr도 pipe · 사유는 stderr **뒤** 300자를 한 줄로(codex는 Error 줄 앞에 WARNING을 먼저 찍는다).
이월: timeout 문맥 · effort 공백(정책 effort 비움 = codex 헤더 "reasoning effort: none") · win32 고아 timeout · ~~Node DEP0190~~(09-24 이월 묶음 d — win32는 명령줄 한 문자열 `buildShellCommandLine`으로 넘겨 경고 없음).

### ~~I — 기관 엔티티 사이클~~ **완료(2026-09-19 · institution-entity 병합)** — T1~T7 전부 이행
커밋 53개(태스크 7 × 본체+리뷰 라운드 1회씩 + 코디네이터 4): T1 16b5341·b0d03ae / T2 27d15c6..dface4c / T3 6afb6dd..78ebeb8 / 한 줄 커밋 fe160f5 / T4 221cc2f..e78206b / T5 8a6303a..e3fd8ab / 스펙 정정 f22a775 / T6 45fa534..1a680c2 / T7 5fc6bac·142857b·fd757d8 / 최종 리뷰 수정 0f8de8d + 이 커밋(배너·T7 마이너 4). 테스트 1911→**2137** · tsc 0 ·
0047 적용(기관 75곳 · 별칭 104행 · paper_institutions 163행 · 원장 57행) ·
**5번째 kind 'institution'**(§2 체크리스트 둘째 적용 — 정의 9자리·인덱싱 10자리 재현, `aliases: null` 첫 사례) ·
**셋째 검증기 institution**(팩토리 1줄 + mode 2(promote 묶음/profile) + outcome 어휘 +`promoted` 6자리 + 요약 키 +1 vPromoted) ·
정규화 원장(institution_aliases — 규칙·LLM·사용자 결정 한 표, 되돌리기 최신 행만) · normalizeOrg 흡수(별칭 규칙 한 벌) ·
/institutions 궤적·이동 페이지 · **초기 소진 실측**: 씨앗 적용(31기관·rule 49) 후 pending 55표기 → 승격 회차 3회(묶음 20·20·15) →
기존 11·신규 44·기관 아님 0 · 되돌리기 실기 1건(재지정→되돌리기→revert의 revert 409·`%` raw 404) · 프로필 대상 14곳 → 절 작성 14곳(파싱실패 1 → 재선정 1회로 수렴) ·
1묶음 ≈ 38~62초 · 1프로필 ≈ 45~80초(claude, WebSearch). 이월: 스펙 §13 + 리뷰 잔여 5건 — rebuild 읽기가 tx 밖(호출자 tx 전제) ·
movement 동년·동 title 3차 키 없음 · new 기관 parent가 흡수 기관일 때 apply 가드 없음(API는 409로 막는다) ·
/institutions "미귀속 표기" 절 페이지네이션 없음 · ~~aliasRawParam 생산 소비자 0~~(09-25 감사 B1에서 삭제). **잔무 3건 반영(09-19)**: 재지정·되돌리기 별칭 조회 FOR UPDATE(러너 가드와 직렬화) · 승격 existing이 흡수 기관이면 흡수처 해소(`흡수 해소 n`) · 목록·이동 배치 정렬 코드유닛. 잔여 이월: 승격 `new`가 mergedInto를 단 신규 기관을 INSERT하면 별칭·원장이 그 흡수된 행을 가리킴(existing과 같은 처리 필요) · 기관 드롭다운(institution-labels)은 사람 목록이라 localeCompare 유지. **§13 후속 3건 완료(2026-09-24, master 68789f6 — 브랜치 institution-followup 4커밋, 테스트 3330→3346)**: ① 논문 허브 4번째 레인 "기관"(`paper_institutions` ⋈ `institutions`, authorCount desc, via paper_org 칩은 "논문 소속(org)" 툴팁, 빈 레인 생략 — 기관 없는 논문 10/96은 S2 소속·org·현재 소속 전부 0이라 그대로: 첫 페이지 소속 추출기는 별건 후보) ② ⌘K 기관 검색(`src/app/api/palette/institutions.ts` — 흡수 기관 제외, 흡수된 기관의 slug·name·별칭은 흡수처 alias로 접음, "기관 · N편", 정적 /institutions) ③ **S2 affiliations 전체**(`paper_authors.affiliations` jsonb, 0055 생성+백필 [affiliation] — 실DB 181/181 · `toPaperMeta` affiliations 배열·`affiliation` 첫 항목 유지 · 인입·재수확 3곳 · 재구축 ①·씨앗·기관 목록 저자 수·상세 소속 저자·스냅샷·승격 프롬프트 편수가 배열 전부(저자당 기관 1회) · movement는 주 소속 궤적이라 첫 소속 유지). 리뷰 라운드 1(M1: 배열 소비처 4곳 누락). 실측: 칩 10(최다 링크 논문)·팔레트 기관 61 · 겸직 2소속 행은 재수확 뒤 채워짐(수동 s2 1회차 개시).

### P2 — 개인 루프(2026-09-05 작업 · 2026-09-19 커밋)
다른 세션이 09-05에 작업 트리에 남긴 미커밋 네 묶음을 감사·마무리해 커밋 5개로 정리(묶음 4 + 이 문서). 사이클이 아니라 **개인 연구 루프(읽기→하이라이트→분류→회수)의 배선 보강**이라 도메인 경계·소유권 변경은 없다.
**A 기억 회수 `/review`** — src/review/review-feed(정렬 순수 함수)·review-data(loadReviewFeed)·app/review/page. 하이라이트·메모(highlights.comment)·AI 답변을 최신순 한 피드로 모으고 각 항목이 `/papers/{id}#hl-{id}`로 원문 복귀(?from에 `/review?paper=` 보존). **진입로 3곳뿐·nav 탭 없음**: 팔레트(api/palette)·홈 회수 인용(home/revisit-quote)·논문 다음 행동 — nav-tabs 규약 2(목적지당 nav 1곳)에 대한 **의식적 예외**로, /review는 정면 목적지가 아니라 다른 화면에서 파생되는 보조 회수로다. highlights·answers를 R 밖에서 읽는 둘째 경로(첫째는 insights/cross-attention)라 **소유권 표에 등재됨** — 쓰기만 R 봉인이고 읽기는 3경로 계약, /review 몫은 로더 1곳(loadReviewFeed)뿐이다.
**B 논문 다음 행동** — insights/paper-next-action(순수 규칙: 복구→분류→이어읽기→회수→탐색 5단 우선순위 · 회수 단계 안에서만 신호별로 목적지가 갈린다 — 하이라이트 `/review?paper=` → 미처리 제안 `/inbox?paper=` → 노트는 **링크가 아니라 `anchor`+revealNoteSection 브리지**(다음 행동은 탭 바 위 헤더라 모든 탭에서 보이는데 노트 절은 개요 탭 패널 안에만 렌더된다 — 같은 라우트+해시는 개요 밖에서 조용히 무동작이라 탭 전환·요소 폴링이 필요하다), 그리고 그 단계의 조건은 노트 행 유무가 아니라 **요약 실재**(`getNoteSummary != null` — note-view와 같은 술어)다, 리뷰 라운드 1·2)·app/papers/[id]/paper-next-action(클라 — localStorage 진행률로 서버 초기값을 덮어씀)·reader-shell의 `?resume=1` 스크롤 복원(`#hl-` 딥링크가 있으면 그쪽이 우선). **"이어 읽기" 라벨은 이제 두 곳**(library-progress 홈 배너 · 다음 행동 버튼) — 문구를 바꾸면 둘 다 바꾼다.
**C 인박스 논문 필터** — app/inbox/inbox-filter(`?paper=` 순수 필터)·page·inbox-client. 그룹 라벨(운영·코퍼스 처리 / 개인 연구 작업)이 섹션마다 반복되던 것을 섹션을 그룹 순서로 모아 **그룹당 1회**로 고쳤다(그룹 안 상대 순서는 불변 — 미매핑·진화 제안·재개 대기 / 미분류 논문·정리 노트 제안). 필터 상태엔 "전체 인박스 보기" 해제 링크(?from 보존)와 빈 그룹 라벨 생략.
**D 그래프 모드 카피** — graph/mode-copy(GRAPH_MODE_COPY 단일 원천)·세그먼트 아래 모드 설명문(패널 240px에서 2~3줄로 접힌다 — "1줄"이 아니다). 하단 힌트는 카드 호버 강조와 허브 열기를 **둘 다** 싣되 2줄 이내로 축약한다(`점화 클릭 · Esc/배경 해제 · 카드 호버=강조 · 허브=읽기`)(교체가 아니라 병기 — 호버 강조 동작이 살아 있으므로). 테스트 2141→**2146**(신규 5 — review-data PGlite 2·inbox-client-render 3) · tsc 0 · 마이그레이션 0.

### ~~J — 인박스 여정 사이클~~ **완료(2026-09-19 · inbox-journey 병합)** — T1~T10 전부 이행
커밋 46개(태스크 10 × 본체+리뷰 라운드 + 코디네이터 조치 포함 — 상세 목록은 `git log --oneline master..inbox-journey`): 플랜 커밋 50aee57 뒤 46커밋, 마지막 b037e62. 테스트 2153→**2433**(253 files) · tsc 0 · 0048 적용(실DB 전량 비운 뒤 첫 마이그레이션 — 백필 0, drizzle 기록 49) ·
**여정 파생**(`src/journey/stage.ts` 순수 `getJourneyStage`: **repair → confirm_meta → done**(09-19 J 사이클이 classify를, 09-20 개념 층 K 사이클이 suggest를 폐지한 **현행** 단계열 — 아래 서술의 `→ suggest →`는 J 사이클 시점의 역사 기록이다) — 09-20 결정으로 **classify 단계 폐지**: 주 태스크는 CWC → (노트 뒤) LLM 연결 제안 첫 태스크로 자동(원천 우선순위 manual > cwc > note_auto, 배지 `primarySourceBadge`, 논문 페이지에서 바꾸기·빼기 `POST /api/papers/[id]/primary-task`), 입장은 수집 말단 자동, "왜 보는가"는 업로드 독·헤더 편집 — **새 표 없이** papers 컬럼(status·pdf_path·meta_source·meta_confirmed_at)에서만 계산(구 "+ classify_inbox pending 3 kind"는 K 사이클에서 빠졌다 — 그 행들은 이제 계보 원장이다) · `paper-next-action.ts`가 같은 함수를 호출해 규칙 이중 기술 0 · 표시 전용 보조 상태 `awaiting_notes`는 남은 수에 안 센다) ·
**카드 4종 = 한 컴포넌트**(`JourneyCard` variant inline/focus/collapsed + `loadJourneyCardData` 한 로더 — 복구·메타 확인·분류·정리 · 처리 API는 전부 논문 단위 한 트랜잭션, 이미 처리된 행은 409, 실패는 카드 안 오류 한 줄) ·
**/inbox = 여정 큐**(단계 순 → 도착 순 목록 + `?mode=focus` 한 편 모드(j·k·Enter·Esc) + `?paper=` 계약 유지 · nav 뱃지는 카드 수가 아니라 **논문 수** · 폐지: 미매핑·분화·병합 절과 주간 `evolution` 스텝 — 내 Area 층은 **생산·표시만 끊고** 표·소비자 26파일 무접촉 동결(사이클 2 이월)) ·
**Home 3블록**(정리 1장 + 읽기 + 회수 · New 절 폐지(여정 큐가 흡수) · 별지도 compact · 흡수 알림 `absorbed_duplicate` 한 줄 + [닫기] → acknowledged_at) ·
**러너 = 상주 데몬**(`pg_try_advisory_lock` 하나 + `LISTEN note_runner`(paper_ready·run_now·resume) + 30초 안전망 · note→suggest는 **시간 창 무시 즉시 처리**·논문당 순차(동시 1편), enrich·verify는 정책 창 안 예산대로 · 기동 시 미완 job_runs를 `aborted`로 종결 · note-run-guard·NOTE_RUN_STALE_MS 폐지(연결 끊기면 잠금 자동 해제) · 수동 실행은 잠금 실패 시 `NOTIFY 'run_now'` 후 종료 = 데몬을 깨우는 손잡이 · 웹 서버는 여전히 LLM을 부르지 않는다(runNextJob의 NOTIFY만)) ·
**한도 = `blocked ≠ failed`**(`classifyProviderFailure` 순수 판정(429·키워드표·epoch 추출, 없으면 null — 지어내지 않음) → `LimitError` → note_run_policy paused 3컬럼 일시정지 · **자동 백오프·자동 재개 없음** · /status 카드 [재개] → `POST /api/notes/policy { resume: true }` → `NOTIFY 'resume'`) ·
**이름 정리**(note·suggest·enrich·verify — 파일·심볼·컬럼(`pass_b_version`→`suggest_version`)·CLI(`--pass`→`--stage`)·화면 문구 전량, `git mv`로 이력 보존 + 소스 전역 구 심볼 38종 + `--pass`(T7 Step 15 `FORBIDDEN` 목록이 정본) 0건 트립와이어 · 다른 태스크와 파일이 겹쳐 **단독 태스크로 뒤에** 돌렸다) ·
**초기 실측**(비운 서재의 첫 논문 "Deep Contextualized Word Representations"): 업로드 1편 → 큐 도착·분류 카드 → 확인 → NOTIFY로 note 시작까지 2분 48초(옛 60분 틱 대비) → suggest(연결 제안) 26초 → 정리 카드 제안 6건(개념 3·벤치마크 3 = 상한 3 적용, 자동연결 0) → done(batch 승인 2 + 표시명 override 1 + 거절 1 → 남은 3 승인 → 논문 페이지 "정리 노트 보기" 배지) · Home "정리할 것 없음" 0편 · **한도 경로는 미실측**(`--once`로 강제 재현이 불가 — `classifyProviderFailure` 단위 테스트가 유일한 핀) ·
잔무: 정상 종료 대기(스펙 §7.6 선택 — 미구현, 강제 종료 안전성은 D11에 기댄다) · `job_runs.ok` boolean 병존(status와 동기 유지, 소비자 이관 뒤 다음 사이클 삭제) · classify_inbox 구 kind 4종(unmapped_task·split_proposal·merge_proposal·note_area_suggest) 생산·표시만 끊고 enum·행 존치 · **운영 함정 실측 발견**: Postgres 17 서비스 시간대가 Asia/Seoul이라 `timestamp`(tz 없음) 컬럼의 `defaultNow()`는 서울 시각인데 JS `new Date()` 비교값은 UTC 리터럴로 캐스팅되어 `ingest_jobs.run_after`가 9시간 뒤로 보여 수집 워커가 잡을 못 집었다(도커 UTC 시절엔 일치 — 도커 제거 39d0ac4 이후 잠복) → `ALTER DATABASE paperwiki SET timezone='UTC'` + 당일 행 -9h 보정 + dev·데몬 재기동으로 조치, 세션 tz는 코드로 고정(`src/db/pg-options.ts` PG_CONNECTION timezone UTC — 모든 postgres() 호출부, 최종 수정 물결 1d070cd), timestamptz 전환은 이월 · 리뷰 잔여 0건(최종 수정 물결 ee71d3d까지 반영) · 파킹 1건: 데몬에서 정책 "끔"일 때 [지금 실행]이 노트 라운드를 시작하지 않고 요청이 소비됨(run_now 라운드는 enabled 게이트를 무시하도록 1줄 후속).
이월: 스펙 §13 — ~~앵커 ≤6(임베딩 중심)~~·~~잔여 자동 군집~~(A3 기각 — 잔여는 상태 하나)·~~/graph 승격 제안~~·~~앵커 설명 한 줄~~(A5 — 정의 절이 곧 설명)·suggest 컨텍스트에 앵커 주입(A11 이월)·~~Pass C 대체 `cluster`~~·~~my_areas/task_area_map/구 kind 4종 삭제~~(+note_area_suggest — 0053 행 삭제·0054 DROP)·~~그래프 색 "상위 6 + 회색"~~ **(N 앵커 묶음 사이클에서 처리)**·멘탈 모델 최상위 계층·읽기 이력 취향 신호·"왜" 축 묶음·백업 PDF 중복 검토·job_runs.ok 삭제. 문서·산출물 이월 2건: `docs/diagrams/architecture-2026-09-19.{html,archify.json,visual-check.json}`의 "주간 일 03:00 · 노트 60분 틱" 문구(낡은 문구 7종, visual-check 16곳 포함 — 09-25 감사 B3 A63)는 상주 데몬 전환으로 사실이 아니게 됐다 — **데몬 실측 뒤 archify로 재생성**한다(archify 산출물이라 수기 편집 금지) · ~~아래 §5 "추천 순서"의 "→ Pass C" 한 줄은 구현된 적 없는 단계이므로 **사이클 2의 `cluster`로 흡수**한다(스펙 §13)~~ (N에서 처리) · 실측 관찰 이월 5건(① classify 카드·노트 즉시 처리가 metadata 스텝 직후(ready)에 시작돼 CWC·references 전 — "그 논문의 pending 잡 0" 조건 검토 ② processing 논문이 "노트 대기" 절에 나열됨(awaitingNotes에 status ready 조건) ③ 빈 서재는 tasks 어휘가 없어 분류 [확인]이 CWC 수확 전엔 비활성(건너뛰기만) ④ 헤딩 "Inbox(분류 인박스)" 라벨 구식 ⑤ 스펙 §13 이월 그대로) · dev 재기동 시 `seedCorpus`가 코퍼스(96편)를 재시드하는 것은 설계된 부팅 동작이다(빈 서재 실측은 그 위에서 진행됨). **09-20 후속 반영**: 실측 관찰 ①(노트 대상·백로그에 "pending/running 잡 없음" 조건 — classify 카드 부분은 이월)·②·④는 최종 수정 물결(2532aee·ee71d3d)에서 닫힘 · **메타 해소 폴백 사슬**(브랜치 meta-fallback): S2 실패 → arXiv Atom API(`src/ingest/arxiv-api.ts`, 3초 스로틀) → PDF 추정 제목(`guessTitle`, arXiv 스탬프 줄 제외) 순으로 **사람 개입 없이 ready**, `meta_source` `arxiv_api`·`pdf_only` 추가(텍스트 enum) · needs_review는 첫 페이지 제목 추정 불가 시만 · 주간 s2 스텝 앞 `fillS2ForFallbackPapers`(s2Id null ∧ arxivId, `s2FetchedAt` 회전)가 S2 색인 뒤 계량을 채우고 `meta_source`를 `arxiv_id`로(pdf_only였으면 제목·초록·저자도 교체) · 배지 `metaSourceBadge`(논문 헤더·서재 행) · 발단: Gemini 보고서(2312.11805)가 S2 404로 needs_review에 갇힘. **09-20 후속 반영 2(개념 층 K 사이클)**: 위 여정 단계열(`repair → confirm_meta → suggest → done`)·"카드 4종"의 "정리"·초기 실측의 "정리 카드"는 K 사이클 이후 사실이 아니다 — **`suggest`(정리) 단계가 폐지되어 `repair → confirm_meta → done`(카드 2종)**이 됐고, `SuggestCard`·`suggest-body`·`/api/classify/batch`·`JOURNEY_SUGGEST_KINDS`는 삭제, 해제 손잡이는 `POST /api/concepts/[id]/unlink`·`POST /api/tasks/[id]/unlink`로 이전됐다(§5 "K — 개념 층 사이클" 배너 참고). 노트 러너 파이프라인의 `--stage suggest`(연결 제안 **생성**, `src/notes/stage-mode.ts`)는 이름만 같은 별개 개념이라 **유지**된다(→ 이후 L 사이클에서 `--job suggest` 잡으로 대체, stage-mode.ts 삭제) — 위 "러너 = 상주 데몬" 줄이 말하는 "note→suggest는 시간 창 무시 즉시 처리"의 그 suggest다.

### ~~K — 개념 층 사이클~~ **완료(2026-09-20 · 브랜치 concept-layer)** — T1~T9 전부 이행
**어휘·스키마**(`drizzle/0049_concept_layer.sql`): `methods` 계보 5컬럼(`created_at` 신설·`created_by` 기본 'cwc'·`first_paper_id`·`created_reason`·`merged_into_id`) · 표 2개 신설 `method_embeddings`(method_id PK·model·vector jsonb·text_hash) · `method_revisions`(action 5 merge/rename/split/discard/revert · status 4 applied/proposed/dismissed/reverted · actor · before/after/evidence jsonb · reverted_by) · enum 확장 origin +`auto`(3) · status +`discarded`(4) · `job_runs.job` +`curate` · 백필 2문: ① `origin='promoted'` → `created_by='user'`(멘션 승격은 사람의 /inbox 승인) ② `first_paper_id` = 그 slug의 인박스 approved 최초 행의 논문 — **`payload.approvedAs.slug` 우선**(교정 승인 경로), uuid 형식·실재 논문·기존값 null 조건, **`origin='cwc'` 시드 제외**(시드는 인박스가 만든 것이 아니다) ·
**인입 3갈래**(`src/notes/auto-approve.ts` `autoApproveConcept` — ① 논문명 거절(`looksLikePaperName` → 인박스 행 `rejected`) → ② 규칙 fold(`topSimilarConcept` 1위 Jaccard ≥ `AUTO_FOLD_MIN_SCORE` **0.6** → 기존 개념에 `note_auto` 링크) → ③ 생성(`origin='auto'` + 계보 3컬럼) 순서로 **카드 없이 즉시** 처리 · 4번째 변종 `skipped{why:"slug_taken"}`은 비활성(merged·pending) 개념이 slug를 점유한 코너라 사람에게 남긴다 · **인박스 행 자체가 계보 원장**: status만 갈리고 reason·quotes·paperId가 남아 계보 블록과 재상정 가드가 그것을 읽는다 · `folded.ledgered=false`는 멱등 재현(이미 있는 approved 원장을 되읽었을 뿐 — 호출부 카운터가 쓰지도 않은 행을 세지 않게) ·
**계보**(`loadConceptLineage` — 승인 인박스 최초 행의 논문·근거 인용을 먼저 보고 없으면 `methods` 계보 컬럼으로 폴백 · 개념 페이지 헤더 배지 + "계보" 블록) · **1편 개념 배지**("이 논문에서만" — `paper_methods` 링크 1개에서 파생, 새 스키마 없이 /concepts 필터·그래프 허브 흐림·페이지 헤더 셋이 같은 사실을 쓴다) ·
**큐레이터**(`src/curate/*` 10모듈 — 임베딩(mxbai, `method_embeddings`, `text_hash` 비교로 재임베딩을 아끼고 **모델명이 다른 벡터는 쌍 비교에서 뺀다**: 좌표계가 다르면 코사인 0.86이 같은 뜻이 아니다. 모델명 단일 원천 `embedModelName()`) → 규칙 후보 3갈래(`collectCandidates`: fresh=**한 번도 카드에 안 실림**(`methods.curated_at is null`·오래된 것부터)·single=논문 1편 ∧ 이미 실림(`curated_at` 오름차순 — 가장 오래 안 보인 것부터)·pairs=코사인 ≥ `CURATE_PAIR_MIN_SIM` **0.86** ∧ **distinct 기억 제외**(`curate_pair_verdicts` — 판정 시점 `text_hash` 둘이 **다 그대로일 때만** 믿는다), 상한 `CURATE_BATCH_MAX` **30**은 **묶음별**(구 합산 상한 폐지 — 09-20 실측에서 쌍·단일이 30을 다 먹어 새 개념이 굶었다)이고 쌍 카드에 선 개념은 같은 회차의 뒤 묶음에서 빠진다, 후보 카드당 근거 논문 ≤ `CURATE_PAPERS_PER_CANDIDATE` **10**) → 후보 0이면 호출 0 → **묶음마다 LLM 판정 1회(≤3 · pairs→fresh→single)** → 호출 성공 뒤 카드에 실린 개념 `curated_at=now()` · 쌍 묶음은 merge에 안 걸린 쌍을 distinct로 upsert → 파서 문지기(`parseCurateOutput`: 미지 개념 id·미지 논문 id·자기 병합·순환은 **둘 다**·근거(reason) 없음·회차 중복을 드롭, 드롭은 상한 칸을 먹지 않는다) → 적용(`applyCurateDecision`: **되돌릴 수 있는 것만 자동으로** — merge·rename은 즉시 적용, split·discard는 **언제나** `status='proposed'`. 자동→제안 강등 4: `userTouched`(잠긴 절 ∨ `entity_revisions.user_edit` ∨ `method_revisions.actor='user'` 3조건, merge는 **사라지는 from만** 본다)·cwc 쌍(외부 어휘는 우리 것이 아니다)·회차 병합 체인 차단(이번 회차에 to였던 id가 from으로 오면 `round_duplicate`)·`already_proposed` 중복 적재 차단) → 원장 `method_revisions`(형상 R8: merge `before{fromName,fromSlug,toName}`/`after{to,toName}` · rename `before/after{name,aliases}` · split `after{into[{name,paperIds}]}` · discard `after{}` · `after.mergedIntoId`는 **금지 키**) → 되돌리기(`revertMethodRevision` + `POST /api/concepts/[id]/revert` — merge 역연산 4갈래(링크·별칭·절·status)와 rename 복원, **최신 applied 1행만**, 행 잠금(`for update`)으로 동시 요청을 가른다. 409 6종: revert의 revert·비 applied·분리/폐기·더 최신 applied 존재·연쇄 병합 뒤 복원 불가·복원 값 부재. `entity_revisions`는 **옮기지 않는다** — 인과는 되쓰지 않는다) · /status **"큐레이터 제안" 덱**(제안 4종 merge/rename/split/discard · guard 문구 2종 `user_touched`·`cwc_pair` · 행마다 [적용]/[무시](`POST /api/concepts/proposals/[revisionId]`) · [지금 큐레이션] 202)) ·
**주기 — 주간 스텝 없음**(R5): 데몬이 `job_runs`에서 직접 잰다. `curateDue`(`ops/schedule.ts`: 마지막 **ok** curate가 없거나 `JOB_INTERVAL_DAYS.curate`=**7일** 경과 ∧ 실패 백오프 **1h × 2^(n-1) 상한 24h**(`failureWaitMs` — 논문 실패 억제와 같은 함수) 통과) → `planNextWork`가 `tick ∧ inWindow ∧ curateDue`일 때 `drain_curate`를 배치보다 **먼저** 짜 넣는다(배치는 다음 틱) · 즉시 신호 `curate`(`NOTIFY note_runner` ← `POST /api/notes/curate-now` 202)도 같은 `runCurate` · 연속 실패 계수는 `status='blocked'`(한도)는 **빼고** `aborted`(재기동이 닫은 미완 행)는 **넣는다** — 재시작 증폭을 같은 규칙이 덮는다. 주기 기준은 **ok 회차만** 본다(실패는 창을 안 닫는다) — 후보 묶음 자체는 0050 이후 `job_runs`가 아니라 `methods.curated_at`이 정한다 ·
**절 4개**(`SECTION_KEYS` = definition·history·usage·related · `ENRICH_SECTION_KEYS = SECTION_KEYS`(보강 3 kind 4절) vs `PROFILE_SECTION_KEYS`(저자·기관 **영구 2절**), 선택은 `PROMPT_SECTION_KEYS` — §2 체크리스트의 "절 키 확장" 항목이 정본 · `ENRICH_PROMPT_VERSION` **d2-0**으로 전량 재보강 개방 · history는 "근거는 셋뿐"의 유일한 예외(출처 표기 강제) · related는 **후보 목록 밖 slug 금지**(후보는 `enrich-neighbors.ts` — 임베딩이 아니라 **같은 논문에 함께 걸린 개념** 상위 `RELATED_CANDIDATE_MAX` 12. 임베딩을 쓰면 절 보강이 Ollama라는 둘째 외부 의존을 갖는다) · 규칙·후보 블록은 `openKeys` 파생이라 묻지 않는 절·잠근 절에서는 빠진다 · `EnrichOutput`은 `Partial` — 절 키 집합은 보장이 아니라 천장 · enrich 대상 정렬에 `pending_first`(절 0개·링크 3편 도달 개념 우선) · 절 이력의 2차 정렬은 사전순이 아니라 `SECTION_KEYS` 순) ·
**개념 페이지 = 위키**(`/concepts/[slug]` — 로드는 페이지, 블록 순서는 `ConceptWiki`: ① 헤더(계보 배지) ② 절 4개(`SECTION_KEYS` 루프·빈 절 생략·`hideHistory`) ③ 계보 블록 ④ 사용 타임라인 + [자동 링크 빼기] ⑤ 관련 개념(같은 모델 임베딩 코사인 **상위 5**·문턱 없음·merged/discarded 제외) ⑥ 변경 이력 = `entity_revisions`(절 편집)와 `method_revisions`(큐레이터)를 `loadConceptTimeline` **한 타임라인**으로 병합 + [되돌리기](최신 revertable 1행) · related 절 본문의 slug는 **렌더 시점에** 활성 slug 어휘집으로 링크로 푼다(저장 본문·편집기 원문은 무변 — 병합·폐기 뒤 404가 박제되지 않게) · `status='merged'` → `merged_into_id`의 slug로 **redirect**(구 notFound는 병합을 삭제처럼 보이게 했다), `'discarded'` → notFound) ·
**렌즈·그래프**(`/concepts` 문턱 **1편**·활성만(구 "2편 이상 자동 실체화" 폐기) + "이 논문에서만" 단일 필터 토글(`?only=single`) + 레일의 개념 제안 타일(→ `/concepts/proposals`, 10-02) · `src/graph/concept-hubs.ts` 순수 모듈이 `paperCount`를 함께 내려 **1편 개념 허브를 흐리게** 그린다) ·
**여정 2단계**(`JourneyStage` = `"repair" | "confirm_meta" | "done"` — 09-19 J 사이클이 지운 classify에 이어 **suggest(정리) 단계도 폐지**: `SuggestCard`·`suggest-body`·`/api/classify/batch`·`JOURNEY_SUGGEST_KINDS`·`suggestion-batch`·`attach-similar-concepts`·논문 허브 "제안" 탭이 함께 나갔고(삭제 8종은 `tests/notes/stage-names.test.ts`의 `gone` 목록에 등록 — `FORBIDDEN` 정규식은 `PASS_*`/`--pass` 전용이라 무변), 해제 손잡이는 **링크가 보이는 화면**으로 옮겨 `POST /api/concepts/[id]/unlink`·`POST /api/tasks/[id]/unlink` 2 라우트가 됐다 · `getJourneyStage`의 입력에서 `pendingSuggestionCount`가 빠졌다 — **`classify_inbox` pending은 이제 계보 원장일 뿐 단계 재료가 아니다** · `isAwaitingNotes`의 판정에서도 suggest 프롬프트 버전이 빠져 남은 뜻은 "노트가 아직 없다" 하나다 · 노트 러너 파이프라인의 `--stage suggest`(연결 제안 **생성**, `src/notes/stage-mode.ts` `STAGE_MODES`)는 **이름만 같은 별개 개념이라 유지**된다(→ L 사이클에서 `--job suggest` 잡으로 대체) — §5 머리의 단계 이름 대응표(note/suggest/enrich/verify)는 파이프라인 이름표라 이 삭제와 무관하다) ·
이월(사이클 중 발견 전부): `skippedRejected` 이중 의미(거절 가드와 pending 스킵을 한 칸이 센다 — `drain-notes.ts`) · CJK slug 처리(`labelFromSlug`·규칙 fold의 토큰화가 공백 없는 표기에서 약하다) · 팔레트의 문턱 사본(`src/app/api/palette/route.ts`의 `CONCEPT_MIN_PAPERS = 2` — /concepts가 1편으로 내려온 뒤 남은 유일한 2편 문턱) · 체인 흡수 A→B→C의 되돌리기(지금은 409로 막는다) · `entity_revisions`와 `method_revisions` 표 통합 · related 절 slug의 **인입 시점** 검증(지금은 렌더 시점 폐쇄뿐) · 커밋 트레일러 일괄 교정 · 다음 사이클 = **앵커 묶음**(사이클 3 — 개념 임베딩 재사용) · 큐레이터의 태스크·벤치마크 확장 · 분리 제안의 자동화 · 개념 페이지의 "이 개념을 쓰는 저자·기관".
**실측(09-20 22:30~23:35 KST): 0049 적용(백필 promoted 3→user) → 데몬 재시작에서 함정 — `schtasks /End`는 wscript만 끝내고 cmd→npm→tsx→node 트리가 고아로 잠금 7101을 쥔다(재시작은 트리 taskkill /T 뒤 /Run) · 옛 프로세스의 실패 4회가 백오프 8h로 잡혀 첫 회차는 `NOTIFY curate`로 수동 개시 · **기동 배치 틱(8분) 동안 LISTEN 미등록이라 첫 신호 유실** → LISTEN을 배치 틱 앞으로(86027ca) · 첫 회차 51초: 임베딩 147(mxbai) · 후보 30(이웃 쌍 4: Gemini 1.5↔2.5 0.908·Pre-training↔Fine-tuning 0.898·Faster R-CNN↔R-CNN 0.897·Mamba↔Mamba-3 0.868 + 단일 26) · codex 1회 · 병합 0·개명 0·제안 6(전부 discard — Qwen3·SAM·Stable Diffusion·Whisper·Gemini 1.5·2.5 "모델 고유 이름은 개념이 아니다") · /status 카드 6 · 이웃 쌍은 넷 다 "다른 개념"으로 옳게 유지. 관찰: CWC 어휘는 모델명을 method로 두므로 폐기 제안은 어휘 정책 문제(프롬프트에 "모델·시스템 이름도 이 서재의 개념" 규칙 후보)** — 커밋 수·테스트 수(착수→종료)·0049 적용 결과 · 자동 승인 3갈래 첫 회차 분포(거절·fold·생성·slug_taken) · 큐레이터 1회차(후보·병합·개명·제안·보류) · 절 4개 렌더 확인 · 잔무 건수.

### ~~L — 실행 구조 사이클~~ **완료(2026-09-23 · job-runner ff 병합, master 236f4ca)** — Task 1~Task 11 전부 이행
커밋 67개(태스크 11 × 본체+리뷰 라운드 + 최종 리뷰 수정 물결 + 잔여 물결, 범위 `7bf41b3..236f4ca` — 첫 a68a530(T1 잡 id 정본) … 마지막 236f4ca(은퇴 트립와이어 N6), 트레일러는 병합 전 filter-branch로 통일). 테스트 2873/294→**3270/313** · tsc 0 ·
0051 생성(신설 `llm_policy`·`job_policy` + `job_runs` 컬럼 3(unit_count·provider·model)·status `partial` + 백필 — 구 행이 꺼져 있었거나 예산 0이던 잡은 `enabled=false` 행으로 이관) → 0052 생성(`note_run_policy` DROP, Task 10) — 실DB 적용은 아래 실측 줄 ·
**잡 레지스트리 14개**(LLM 8: note·suggest·enrich·verify.benchmark·verify.author·verify.institution·curate·judge / harvest 6: cwc·github·conferences·s2·authors·rebuild — 정본 `src/jobs/ids.ts` `JOB_IDS`)를 메타(`registry-meta.ts` `JOB_META` — 순수 상수, 클라 번들 가능: label·describe 3줄·mode·defaults·usesProvider·usesWindow·cheapBacklog·unit)와 러너(`registry.ts` `JOB_REGISTRY` = 메타 + `runners/{note,enrich,verify,curate,judge,harvest}.ts`의 hasWork·runOne|runRound, 단위 억제는 `runners/cooldown.ts`) 두 절반으로 선언 — 화면·데몬·이력·API가 전부 이 표를 읽는다(§2 체크리스트 여섯째 확장 유형 "새 잡(L1)") ·
**단일 실행기**(`scripts/note-run.ts` — advisory lock 7101·`LISTEN note_runner`·30초 안전망·60분 틱 골격 유지, 루프 본체는 `src/jobs/{state,loop,run-record}.ts` 배선: 순수 `scheduler.ts` `pickNextJob` — 수동 `run:` 표지 최우선 → 켜짐 ∧ 백오프 밖(`backoff.ts` 1h×2ⁿ ≤24h, partial은 실패로 세지 않고 다음 틱) ∧ 공급자 미정지(`routeProvider`) ∧ 모드별 조건(immediate hasWork>0 / batch 창 안 ∧ 시간당 여유 / periodic `periodicDue`) ∧ 일일 총량 → **가장 오래 기다린 잡** 1단위/1회차 실행 → 재판정 · 신호 `signals.ts`(`paper_ready:<id>`·`run:<jobId>`·`resume:<provider>`·`tick`) · 잠금 건강 판정·30초 안전망 `daemon-guards.ts` · 즉시·배치 잡은 60분 버킷 행을 회차 시작 시 열어 누적) ·
**예산 = 시간당 상한**(`rate-window.ts` 잡별 메모리 링버퍼) **+ 일일 총량**(usesProvider 잡 합, 선택) — 구 "회당 편수" 예산 3종과 검증기 셋의 예산 공유(저자 검증 기아)를 폐지 ·
**정책 2표**(`llm_policy` 전역 1행 + `job_policy` 잡별 — 덮어쓰기는 null이면 전역 상속, 해석은 `policy.ts` 한 곳·어휘는 `llm-vocab.ts`·폼 경계는 `policy-bounds.ts`) · LLM 호출은 `llm-call.ts`(`forPolicy(policy)` 1인자 — 폴백 칸도 EffectiveJobPolicy 원천, 한도는 `onLimit` 훅) · 이력 요약 문장은 `summary.ts` 한 벌 ·
**`/status/jobs`**(상단 띠 + 전역 정책 카드(공급자별 접힘) + 잡 표(그룹 2·ⓘ 호버 3줄·[지금 실행]·펼침 덮어쓰기·최근 5) + 큐레이터 제안 한 줄 요약(본체는 `/concepts/proposals` — 10-02) + 이력 표 최근 50 — 데이터 `view.ts` `loadJobsState`, 행은 원래 값 `raw`로 초안 시작) · API `/api/jobs/{state,policy,resume,[id]/policy,[id]/run}` · `/status`는 신선도·대기열·이력 요약 + "잡 관리 →" 링크만 남기고 축소 · 저자·기관 [갱신]/[재검증]은 `manual-request.ts` `requestJobRun(tx, "verify.<kind>")` ·
**은퇴**: `scripts/weekly-run.ts`·`src/ops/{weekly-steps,weekly-handler,run-weekly}`·`src/notes/{run-policy,policy-store,policy-client,run-opts,stage-mode,drain-notes,note-runner-loop,run-budget}`·`app/status/{note-policy,run-controls}`·`note_run_policy`(0052 DROP)·evolution 잡 전부·`--stage` CLI(→`--job`)·`api/ops/run`·`api/notes/{policy,curate-now}`·`npm run ops:weekly`·간격 표 `JOB_INTERVAL_DAYS`·주간 가드·주간 03:00 스케줄(`Ah-WeeklyRunner`, 코디네이터가 `schtasks /Delete`) — 되살아남은 트립와이어 `tests/jobs/retired-names.test.ts`(코드 토큰·gone 파일·package.json·0052 DROP)가 막는다 ·
**한도 = `blocked ≠ failed`**(구조 불변, 저장 표만 이동: `llm_policy.paused_<provider>_until` — 공급자별이라 claude가 막혀도 codex 잡·Ollama(judge — 09-24 은퇴)·수확은 계속, 시각이 지나면 자동 재개·`resume:<provider>`로 수동 재개) ·
실측(코디네이터 운영 절차 — 스펙 §7): 0051+0052 적용 → `Ah-WeeklyRunner` 해제 → 데몬 재시작(cmd 루트 taskkill /T /F → /Run, J 사이클 고아 프로세스 함정 재확인) → **실측(2026-09-23 20:49~20:55 KST)**: 0051 백필 = `llm_policy` 1행(codex·fallback·claude 정지 +1h 추정)·`job_policy` 0행(14잡 전부 켜짐 — 구 행이 enabled·예산 >0이었다)·0052 DROP ✓ · 옛 데몬은 DROP 뒤 30초마다 `note_run_policy` 조회 실패를 찍다 taskkill로 종료(고아 트리 함정 재현) · **기동 만회**: 데몬 시작 1초 뒤 첫 걸음(틱 대기 없음, claude 정지 중이라 codex로) · **라운드로빈**: enrich 1단위 → judge 1회차(Ollama, 30건 53초) → enrich 2~10단위 → **시간당 상한 10 도달 → 유휴**(`today.calls` 10, 회차 행 1개에 unit_count 10) · **verify.author**: 백로그 0이 정직 — 113명은 옛 데몬이 09-21~22에 이미 소진(저자 프로필 7~10/시간), 기관 49건은 전부 3편 미만·벤치마크 pending 0 → `no_work` 판정 · **judge(J5 재확인)**: 후보는 43이 아니라 30(43은 인박스의 사람 검토 대기 수) — 1회차에 전부 소진, 적용 1·승격 29. 누적 50건 판정에서 conf≥0.7 적용은 **4건뿐**(0.3~0.6이 46건 → pending 승격) — qwen3:14b가 문턱 0.7을 거의 못 넘어 판정이 사실상 "사람 검토 큐 채우기"로 동작한다(문턱·모델·프롬프트 재검토는 사용자 결정, 이월) · **한도 재개**: `POST /api/jobs/resume {provider:"claude"}` → `paused_claude_until` null·상단 띠 정상·데몬 로그 `신호 resume:claude` ✓(한도 진입은 옛 09-22 실측 blocked 행으로 갈음, 새 코드 경로는 단위 테스트 핀) · codex 호출은 새 데몬에서 정상(옛 로그의 "path not found" 폴백은 구 러너 문제) · `/status/jobs` dev 서버 렌더 ✓(띠·정책 카드·잡 14행·큐레이터 제안 1·이력 50).
**후기(2026-09-24, 사용자 결정)**: ① 명목 확정 규칙 2갈래 추가(S2 `background`·intro/related 한정 언급 — `tier.ts`, master f12d573): 회색지대 50 → 규칙 흡수 24 · 인박스 인용 대기 69→28(전부 fuzzy 신원) ② **judge 잡 은퇴**(레지스트리 14→**13**, `judge`는 `LEGACY_JOB_NAMES`·`LEGACY_JOB_LABELS`("인용 판정(구)")로 이동 — 이력 행 판독만): qwen 판정은 진공 쌍에서 제목·초록만 보는 추론이라 50건 중 load 1건(Gemini 2.5→1.5)뿐이었다. 진공(needsLlm)은 nominal·auto로 두고 `/reconcile` 인용 중요도 덱(GET이 auto ∧ needsLlm ∧ ¬llmJudged를 함께 싣고, decide의 성격형은 auto도 받는다)에서 사람이 올린다. 삭제: `src/jobs/runners/judge.ts`·`src/citations/llm-judge.ts`·데몬 Ollama 프로브·`verdictApplies`(①의 적용 규칙은 판정기와 함께 소멸). ~~Ollama 자체는 qa 해설·Area 이름 다듬기·mxbai 임베딩이 계속 쓴다~~(→ ③에서 mxbai 임베딩만 남음). 진공의 실제 원인 2종(마커 후속 이월): 저자-연도 마커를 DB 1저자 성에서 만들어 기관 저자("OpenAI (2023)" vs 저장된 "OpenAI Josh Achiam")를 놓침 → 참고문헌 항목의 선두 저자 토큰을 후보에 추가 · 두 단어 제목("Segment Anything")이 다른 항목의 부분 문자열로 오매칭 → 짧은 제목의 제목 키 매칭은 probable(pending)로 강등. ③ **LLM 스택 통합**(스펙 §8 이월 해소): 옛 `src/llm/*`(API 키 claude — 키가 없어 한 번도 못 씀 · Ollama qwen3.5:9b 텍스트 · task 라우팅 env · insight)를 삭제하고 웹 논문 질문·구절 해설이 데몬과 같은 공급자 모듈(`src/jobs/llm-exec.ts` — `execCommand`·codex 탐색·실행 환경을 데몬 스크립트에서 승격, `src/qa/llm.ts createQaCall` — 전역 정책 `globalCallPolicy` + `routeProvider`/`routedPolicy`(제네릭화) + 한도는 `pauseProvider`로 정책 표에)을 쓴다. system 지시는 프롬프트 앞(codex에 system 칸 없음) · 웹 호출은 데몬의 시간당 링·일일 총량 밖(의식적) · 분류 API의 Area 이름 다듬기 갈래(호출 화면 0)도 은퇴. **Ollama는 mxbai 임베딩 전용**(`src/embeddings/model.ts`)이 됐다 — 텍스트 생성 경로는 정책 표의 claude/codex CLI 하나. ④ **마커 후속 2건**(위 진공 원인의 수리): ⓐ 참고문헌 **항목의 선두 저자 성**(`src/citations/surname.ts entryLeadSurname` — `surnameFromName`도 여기로 이사, build.ts는 재수출)을 저자-연도 마커 후보에 추가(`CitedMarkerKey.altSurname`, DB 성과 다를 때만·**신원 certain일 때만** — probable 항목에서 뽑은 성은 오매칭 쌍에 가짜 언급을 준다: Cosmos→SAM에서 "Yang (2024)" 10건 실측 뒤 제한). detect의 arXiv·제목 일치도 `at`(raw 위치)을 싣고 `fingerprintIndexMap`(지문→raw 표, 인용자당 1회)이 그 앵커다. ⓑ **두 단어 이하 제목**(`SHORT_TITLE_WORDS`)의 지문 단독 일치는 `{key:"title", certainty:"probable"}` → pending(인용 확인 신원 덱, 항목 발췌 동봉); 같은 항목 창(150/400)에 성+연도가 있으면 certain. 짧은 지문(<SHORT_FP)의 성·연도 검사도 전역 → 같은 창으로 국소화하고 지문의 모든 자리를 돈다(첫 자리가 무관한 부분열일 수 있다). /reconcile 덱 분기는 `matchKey==="fuzzy"`에서 **status**(pending=신원·auto=성격)로 — GET이 status를 싣는다. 실측(재구축 2회): 언급 0 로컬 쌍 100→91 · Llama 2→GPT-4 언급 4(experiment·method)→load · Qwen2.5→Gemini 1.5 언급 9→load · Cosmos→SAM pending+발췌 "[229] Cheng-Yen Yang … Adapting segment anything…" · 스테일 0.
이월(2026-09-24 현행화): ~~Ollama/HTTP LLM 스택 통합~~(후기 ③ 완료) · ~~`SESSION_HANDOFF.md` 서술~~(파일 삭제) · `job_runs.ok` 삭제 · 큐레이터 distinct 기억 무효화 UI · 잡별 동시성(>1) · 수확 회차 크기 노브 화면 노출 · ~~잡 화면 상한 도달 시 재개 시각 표시~~(09-24 이월 묶음 c — `rateResetAtOf` 근사 파생, 열린 행 있으면 생략) · 캐시 잡의 신호 없는 DB 변경 ≤60분 지연 / 리뷰 이월 — `job_policy` 2회 읽기(T8 m3) · `job_runs` 식 인덱스(T8 m6) · 데몬 heartbeat · codex effort 어휘 실측 · 전역 정책 카드 key 리셋 · ~~DEP0190~~(이월 묶음 d) / 기타 — `.next/types` 낡은 빌드 산출물(지운 라우트 참조 2줄 — `next build` 또는 삭제로 해소) · `docs/diagrams/architecture-2026-09-19.*`의 데몬 실측 재생성(낡은 문구 7종 — 09-25 감사 B3 A63, archify 산출물이라 수기 편집 금지·코디네이터 재생성) · 논문명 거절 술어 완화 12건 · CJK slug.

### ~~N — 앵커 묶음(cluster) 사이클~~ **완료(2026-09-24 · anchor-bundle ff 병합, master 4cb9d68)** — Task 1~Task 10 전부 이행
커밋 22개(범위 `976653c..4cb9d68` — 태스크 10 × 구현+리뷰(수정 라운드 0) + 최종 리뷰 권고 2). 테스트 3259/310→**3330/322**(은퇴 18 삭제·신규 89) · tsc 0 · 마이그레이션 2단계(R7 — job-runner 0051/0052 전례): **0053**(`anchors` 신설 + classify_inbox 구 kind 5종 행 DELETE) → 소비처 이전 → **0054**(`task_area_map`·`my_areas` DROP — 자식 먼저·CASCADE 없음, 같은 커밋에서 TS enum을 note 링크 3종으로 좁힘) — 실DB 적용은 아래 실측 줄 ·
**앵커 = 사용자가 고른 개념·태스크 ≤6**(A1 — `anchors` 표 하나, `position` = 색 순서, `entity_id` FK 없음) · **소속은 저장하지 않는다**(A7 — 순수 `assignAnchors`(`src/anchors/assign.ts`): 중심 = **가중 평균** `(Σ링크 논문 벡터 + 3·정의 벡터)/(n+3) − μ`(§1 탐침과 같은 공식 — 문턱·여유가 이 공식으로 잰 값, R8), 유사도 = 서재 평균을 뺀 코사인, 문턱 0.2·애매 여유 0.05·겹침 경고 0.8·τ 0.15·잔여 띠 1.15 — 상수 한 벌 `vocab.ts`) · 서버 로더 `loadPaperAnchors`(`load.ts` — 같은 임베딩 모델 벡터만) 요청당 1회 · 잔여 = 상태 하나(A3 — 라벨 "잔여"·회색 `#6b7280`, `RESIDUAL_ANCHOR`) · 승격 제안 = 잔여 논문이 가장 많이 걸린 개념·태스크 상위 3(A4, LLM 0) ·
**화면·API**: 엔티티 페이지 토글(`src/app/anchor-toggle.tsx` — /concepts·/tasks 머리, 6개면 비활성) · /graph 범례 관리(`anchor-legend.tsx` — 순서 ▲▼·내리기·편수·애매·겹침 경고·제안 [올리기]) · cluster 모드 = 앵커 극점 원주 배치 + softmax 위치 + 잔여 바깥 띠(앵커 0이면 PCA) · `GET /api/anchors`(범례 상태)·`POST /api/anchors`·`DELETE /api/anchors/[id]`·`PATCH /api/anchors/order` ·
**소비처 이전**(키 = anchorId — 개념·태스크 slug 충돌 방지, R17): query2 노드 `anchor*` 칸 · 범례·도넛(같은 잔여 이름 — G-1 계약 유지) · 서재 칩(`?lane=` = anchorId · 앵커 0이면 안내 한 줄) · 논문 허브 칩(개념 앵커면 /concepts) · /tasks(앵커 절 + 잔여 절 · `?area=` = anchorId) · 저자 Top `byAnchor` · 기관 궤적·스냅샷·검증 프롬프트(프롬프트엔 앵커 이름) · 출처 카드 · 하늘 · ⌘K · ~~view3 `LANE_HUE`는 palette 파생~~(09-25 감사 B1에서 삭제 — 지도 소비 0) · 화면 문구 "내 Area" → "앵커" ·
**큐레이터 연동**(A10): 병합이 앵커 개념을 삼키면 병합 성공 직후 같은 트랜잭션에서 `anchors` 행이 to로 따라가고(to가 이미 앵커면 from 행 삭제 — 6 상한) 되돌리기가 복원 · 폐기는 행 삭제(원장 `before.anchor` 표지) · 큐레이션 회차 ①이 task 앵커 정의 임베딩을 채운다(웹은 Ollama 0) · 잡 레지스트리 무변(13) ·
**은퇴**: `src/classify/my-areas.ts`(팔레트는 `src/anchors/palette.ts`로 이사) · `my_areas`·`task_area_map` · classify_inbox 구 kind 5종 · `/api/classify {seed}` 갈래 — 트립와이어 `tests/jobs/retired-names.test.ts`(코드 토큰 9·gone 3파일·0054 뒤 표 없음) ·
실측(코디네이터·사용자 운영 절차 — 스펙 §5): 0053·0054 적용(`db:migrate` 1회) → dev 서버 재시작 → 데몬 재시작 → 앵커 지정 → **실측(2026-09-24 20:05~20:15 KST)**: 적용 전 classify_inbox 구 kind 25행(unclassified_paper rejected) → 0 · tables anchors만(my_areas·task_area_map 없음, 저널 55) · **빈 상태**: 잔여 96/96·제안 = 링크 편수 상위(Transformer 47·Softmax 44·Fine-tuning 43 — 범용 개념이 이긴다, 이월) · §1 탐침 후보 6(태스크)을 API로 지정 → 앵커 Language Modeling 30·Reasoning 11(애매 3)·Reinforcement Learning 11(1)·Image Classification 18(1)·Image generation 9·Agents 9(2) · **잔여 8/96**(탐침 A' 예측 8과 일치 — def_vector 전 링크 평균만) · 겹침 경고 없음 · 승격 제안 Softmax 5·BPE 3·Layer Normalization 3 · 7번째 POST 409 limit · PATCH 순서 교환 → 색이 position을 따라 이동 · DELETE → position 0..4 연속 → 재추가 5 · `/api/graph/cluster` pos 96·poles 6 · /graph 범례 "앵커 6/6 · 잔여 8/96편"+▲▼·내리기·제안 3 렌더 · 서재·/tasks·/authors 앵커 이름 렌더·"내 Area" 0 · 큐레이션 ① def_vector는 다음 회차(≤7일) 대기.

이월: 스펙 §6 — suggest 컨텍스트 앵커 주입(A11 — 프롬프트 버전 게이트 판단) · 잔여 자동 군집·이름(서재 수백 편에서 재평가) · 앵커 개념 개명 즉시 재임베딩(현재 ≤7일) · 다중 소속 표시(2순위는 sims에 이미 있음) · 앵커 소속 캐시(만 단위 편수) · `areas`(CWC area)·`tasks.area_cwc_id` 정리 여부 / 사이클 중 발견 — ~~앵커 0일 때 승격 제안이 범용 개념을 뽑는다~~(09-24 이월 묶음 a — `GENERIC_SHARE` 0.3: 전체 논문 30% 이상에 링크된 엔티티 제외 + 태스크 우선) · ~~범례 변경 실패 시 목록 미갱신·`mismatch` 문구~~(묶음 b) · ~~태스크 상세 `listAnchors` 2회~~(묶음 e) · ~~/tasks "앵커 절 →"가 빈 절로 감~~(묶음 f) · ~~앵커 [id]·order 라우트 force-dynamic~~(묶음 g) · 앵커가 생기면 저자 프로필 수확 대상이 잔여 상위 ≤10명 늘어남 · revert가 사용자가 다시 올린 앵커를 가져갈 수 있음(원장은 "옮겼다"만 기록).

### ~~EM — 엔티티 지도(기관|저자 렌즈) 사이클~~ **완료(2026-09-25 · entity-map ff 병합, master 4b957cc)** — Task 1~Task 10 + 최종 수정 물결
커밋 13개(범위 `8c33df6..4b957cc` — 태스크 10(수정 라운드 2: T2 밀어내기 조기 break·T3 고립 노드 테스트) + 최종 리뷰 수정 물결 2). 테스트 3363/326→**3442/336** · tsc 0 · 마이그레이션 없음 · 스펙 `docs/superpowers/specs/2026-09-24-entity-map-design.md`(E1~E17) · 플랜 `2026-09-24-plan-entity-map.md` ·
**/graph 행위자 모드 → 엔티티 지도**: 노드 = 기관|저자(렌즈 두 개·엔진 하나), 크기 = 편수(`nodeRadius`), 색 = 주 앵커 채움 + 비율 링, 실선 = load 인용 흐름(분수 계수 Σ1/(|S|·|T|), 굵기 = 원시 편수, 가늘어지는 선), 점선 = 이동(기관) / 공저(저자, 1/(k−1)) · 선택 = 노드당 상위 2 ∪ 종류별 2N · 응답 프루닝 shown ∪ 노드별 호버 후보 6 · 문턱 기관 2·저자 3 + "그 외" 전체 목록 · 상위 기관 기본 접힘(접기 → 문턱 순) · 배치 토글 시간축(중앙값 연도 × 앵커 극점, 세로 밀어내기) | 관계(황금각 나선 + 300회 결정론 힘, 후보 엣지 전부 스프링, 저자 렌즈 현재 소속 자석) · 껍질(저자·관계·토글, 둥근 볼록 윤곽 + 상단 라벨) · 연도 슬라이더 = 범위 필터·위치 고정(클라 재계산 `rangeStats`) · 카드(CardShell)·호버/클릭/Esc · 2단 전환 200/700/200·크로스페이드 300·reduced-motion · 상수 한 벌 `src/entity-map/vocab.ts` · `retired-names` += actorLayout·actorOrgGroups·actorPos(`bundleGroups`는 계보 소비처라 존치) ·
실측(2026-09-25, dev 서버 핫리로드 · 96편): 기관 렌즈 노드 19(접기, Google 32)·표시 엣지 41(cite 38·move 3)·응답 139KB · 저자 렌즈 노드 113·그 외 3,884·표시 401(cite 226·coauthor 175)·껍질 5·응답 5.4MB→**1.23MB**(프루닝) · 유휴 rAF 0 · 껍질 미표시 버그(rAF 전용 리페인트가 숨은 창에서 정지) 수정 ·
**후속 3(09-25 577765e, 시인성 묶음 + 기준 뷰포트)**: 기준 데스크톱 1440×900(캔버스 ≈ 창 − 패널, 지도 단위 1 ≈ 1px)·최소 1024×700 — 스펙 §4에 명기 · 라벨 후광(--bg 3px)·12px·110px 폭 말줄임·위계 2단(편수 상위 10% 굵게)·엣지 기본 알파 0.15·비강조 굵기 상한 4 · **충돌 기반 라벨 배치**(격자 폐지 — R→T→B→L 후보, 노드 원·라벨·캔버스 밖 회피, 팬 캐시, 선택·호버·중심만 R 강제) · 노드 여백 1.2·(rᵢ+rⱼ)+16(힘·시간축 공통)·테두리 되밀기 FORCE_EDGE_PUSH 0.1 · 맞춤 상자를 패널·카드 밖 보이는 영역으로(연도축 잘림 해소) · 실측: 800/1440/1920px에서 라벨 ≈25/28/33개·겹침 0·확대 시 증가, 포커스 뷰 이웃 라벨 겹침 0. minor 이월: 호버 시 전체 라벨 재배치(키에 hover 포함)·전환 중 라벨 위치 점프·테두리 되밀기 테스트가 회귀 미검출(관계 단언만)·시간축 같은 해 노드 17개 초과 시 클램프 겹침 가능·오른쪽 끝 노드 라벨 생략. 레퍼런스 조사 `ref-legibility`(Gephi·sigma·VOSviewer·Vega label·Datawrapper). **후속 2(09-25 155bd33, ego 포커스 뷰 E3 완료)**: 카드 "이 노드 중심으로" → 중심을 화면 가운데, 이웃(표시+호버 후보 엣지)을 가중치 순위 3단 동심원(원래 방향 유지, `egoLayout`·`egoNeighbors` 순수, 상수 EGO_RING_STEP 110·EGO_RINGS 3·EGO_MIN_GAP 26)에 놓고 비이웃 0.15·중심-이웃 엣지 강조·껍질 숨김, 기존 2단 전환 재사용, Esc·빈 곳·카드 닫기·해제 버튼·렌즈/배치/접기/문턱 변경으로 복귀, 이웃 클릭 = 재중심. 실측: 기관 렌즈 Google → 이웃 원, UC Berkeley 클릭 재중심 OK. minor 이월: 전환 중 재시작 시 엣지 플래시(start = now − T_EDGE_FADE로 페이드아웃 생략 권고) · 이웃–이웃 엣지는 기본 알파 유지(구현 선택) · 카드 행 클릭은 선택만 · 줌 상태에서 바깥 원이 화면 밖 가능. **후속 1(09-25 cb77fb2)**: 껍질 윤곽 2px·텍스트 잉크·알파 0.75 + 자석 0.3(그룹 무게중심 평균 거리 28px — 한 덩어리) · 숨은 엣지 근거 캡은 리뷰에서 폐기(rangeStats·카드 상위·이웃 판정이 evidence를 세어 범위 축소 시 카운트 오류, 절감 140KB뿐) · 이월(parked): 저자 응답 1.09~1.23MB(엣지 768KB·그 외 목록 223KB — 후보: weight/norm 반올림·노드 인덱스 참조·그 외 지연 로딩) · 카드 상위 5(편수)와 프루닝(가중치) 기준 불일치 · 종류별 2N이라 저자 렌즈 조밀 · 키보드 순회·표 뷰·두 연도 나란히 · 저자 논문 소속 재료 5/113 · 이동은 ready 아닌 논문도 셈 · 시간축 크롬 즉시 소멸·껍질 등장 T_EDGE_FADE 늦음 · 직접 진입 시 ForceGraph2D 1프레임 마운트 · 각 태스크 minor는 SDD 원장(삭제됨)에서 최종 리뷰가 triage(전부 KEEP DEFERRED).

### ~~Q — 전반 감사·최신화 사이클~~ **완료(2026-09-25 · 배치 5 ff 병합, master 5abf5eb)** — 읽기 전용 감사 5갈래(죽은 코드·아웃데이트·중복·모순·페이지 UX 지도) → 120건 → 배치 B1~B5
사용자 결정 "추천대로": `?anchor=` 통일(구 `lane`/`area`는 한 사이클 읽기 호환) · "태스크"·"앵커색" · "출처" · 메뉴 "지도" · 개념 버블 삭제 · job_runs.ok는 이관+기본값 제거(컬럼 DROP은 다음) · 경로 id 404/본문 400·`{error:"코드"}` · force-dynamic 전 라우트 · 렌즈 탭 6칸 · 운영 덱 back=/status · 서재 업로드 폼 → 홈 독 ·
**B1 안전 삭제**(5fff98d): 끝난 스크립트 12·고아 파일 8·미사용 export 21·tsc 미사용 24·`output/` gitignore · **B2 실제 버그 12**(0d29f9b): nav-back /institutions·drizzle-kit UTC·⌘K 개념 원천/정렬·인박스 Enter·[+ 수집] 고착·비-200 빈 화면 3곳·강멘션 리터럴·`isOkRun`·**0056**(job_runs.status 기본값 제거 + judge 정책 행 삭제, 적용됨)·/status 신선도 = /status/jobs 원천 · **B3 아웃데이트**(c3bfd2e): 주석·카피 21+주간 약 50·ARCHITECTURE 22·`.env.example`·트립와이어 11 · **B4 중복 합치기**(4b1b70d): `src/lib/{cmp,year,uuid}.ts`·`format-time.fmtYmd`·UUID 관문 18 핸들러·force-dynamic 18·기관 로더 프리로드·`panel-style.ts`·`api-call.ts`·개념 버블 삭제 · 다이어그램 `docs/diagrams/architecture-2026-09-25`(7b7f380) · **B5 UX 흐름**(5abf5eb): `?from` 전파·loading/error/not-found·/status 도달성·큐레이터 제안 뱃지·문구 통일표·막다른 페이지 링크·`useDeckKeys` 3덱·⌘K 저자 검색·`?anchor=`·IA. 테스트 3363/326 → **354파일 통과**(삭제·신설 합산) · tsc 0(`.next/types` 2줄은 dev 재기동으로 재생성).
**후속 목록 UX 정리(c048e5d, 2026-10-01, 사용자 지적 5건)**: 레일 = 필터만(앵커 목록·요약·앵커 관리, "전체"에 빈 테두리 원) · 정렬은 목록 **열 머리**(`ListHead`: 편수·앵커·연도 = `?sort=papers|anchor|recent`, 현재 열 ▼) — "최근 사용순" 폐지(연도 열 = 링크 논문의 최근 게재 연도) · 앵커 열은 항상 활성(특정 앵커 필터면 그 앵커 비율, 아니면 집중도 = 최대 비율) · "더 보기" 접힘 폐지 → 절 끝 "{절} N개 모두 보기 →"(그 앵커 화면으로 이동, N = 도착 화면의 행 수), 필터 화면·절 없는 4페이지는 전부 표시 · "1편 포함"은 목록 머리 오른쪽 · 레일 머리줄 "앵커 N/6" + [관리] 버튼·요약은 2열 숫자 타일(0c2d2da — 글자 링크·글자 목록 폐지). **후속 앵커 공간·분포 레일(2026-09-30, 사용자 결정 — 앵커 = 서재를 읽는 개인 기준 분류기, 관리 한 곳·전 렌즈 적용)**: `/anchors`(9a2a3d0) — 현재 6칸(색·종류·편수·애매·▲▼·내리기) + 후보(⌘K식 검색 `GET /api/palette?q=&scope=anchor`·승격 제안) + **가벼운 미리보기** `GET /api/anchors/preview`(`src/anchors/preview.ts` — 후보를 끝 position으로 넣어 `assignAnchors` 재실행: 소속 K편·잔여 N→M·겹침 sim/경고, DB 쓰기 0) · 진입점 = 레일 "앵커 관리 →"·지도 범례 머리·⌘K Anchors·6개 안내 문구 · **분포 레일**(d273cc4) — `/benchmarks`·`/authors`·`/institutions`·`/venues`는 절 없이 한 목록 + 같은 레일: 칩 = 주 앵커(argmax) 항목 수, `?anchor=` 주 앵커 필터, `?sort=papers|recent|anchor`(앵커 비율순 — 필터 앵커의 비율 desc, 전체/잔여면 편수순으로 물러섬), 행 비율 막대 = 앵커 1순위 편수 / 링크 논문 전체(잔여 회색 — /concepts와 같은 규칙; 엔티티 지도 링은 앵커 있는 논문 기준 유지) · 순수 `src/anchors/distribution.ts`(`entityAnchorShare`·`anchorShareBy`·`rowShare`·`dominantAnchorKey`, 엔티티 지도 build도 이 함수) · 0편 벤치마크·미게재 출처는 분포 밖(전체에서만, 막대 "—") · /authors 앵커별 Top 블록 폐지(전역 Top 10만 유지). 3단계 "앵커 세트 여러 벌"은 보류(스키마·전환 UX 결정 필요). **후속 앵커 절 공용 부품(7ada2b4, 2026-09-25, 사용자 결정 — 페이지네이션·탭 대신)**: `src/app/anchor-sections.tsx` — 왼쪽 레일(≥1200px, `RAIL_W` 240·sticky; 앵커 행 = 색점·이름·개수·편수 비율 바, 정렬 `?sort=papers|recent`, `?all=1` 1편 포함, 요약, 지도 범례 링크) · 좁은 폭은 칩 줄 폴백 · sticky 절 머리 · 절당 `SECTION_ROW_LIMIT` 12행 + "더 보기" · `MAIN_W` 900. /tasks·/concepts 둘 다 적용(태스크도 1편은 접힘, 상세의 "앵커 절 →"는 `&all=1`). **후속 /concepts 재설계(f0be0a5, 2026-09-25, 사용자 결정)**: 카드 그리드(이름·편수·빈 썸네일 — `methods.image_url`은 367개 중 0개) → **공통 개념 절(GENERIC_SHARE 이상, 맨 앞) → 앵커 절(링크 논문 1순위 앵커 최빈값, 동률은 position) → 잔여 절**, 행 = 이름·편수·앵커 비율 바·연도 범위·대표 논문(`withFrom`), 2편 이상만 행·1편 개념은 `<details>` 접힘(218/367), 절 편수는 distinct, `?anchor=<id|common|residual>`, `conceptListByAnchor`(`lens-queries.ts`, `loadPaperAnchors` 요청당 1회). `?only=single`·썸네일 자리 폐지. **B6 이월 1~6(0a37ddb, 2026-09-25)**: `institutionAuthorCounts` 한 벌(상세 표·스냅샷, authorId 최종 열쇠) · src `localeCompare` 0건(FORBIDDEN, 동률 순서 변화는 cmp-adoption 테스트에 기록) · `format-time` 선택 `tz`(Asia/Seoul 경계 테스트) · .tsx 직접 fetch 44곳 → `apiCall`(status·실패 data·signal·FormData) · 404 계약 `{error:"not_found",message}` + `api-error-text` 표 · **0057** `job_runs.ok` DROP(적용됨, 데몬 재시작 뒤). 이월(남음): A77 · 큐레이터 제안의 덱 순환 편입(사용자 결정) · 한국어 404 본문 4곳(map-status·meta-confirm·queue-state·retry) · 기관 목록 페이지의 셋째 저자 집계(`institutionList`) · 리뷰 minor(호버 라벨 재배치·전환 라벨 점프·/venues/confirm·`ApiFail` 이름 충돌) · `.next/types` 재생성.
**후속 운영 수리(f1e4dfe, 2026-10-02)**: ① 임베딩 — Ollama 0.35부터 옛 `/api/embeddings`가 512토큰 초과 입력에 500(전엔 조용히 절단) → 09-27부터 curate 매 회차 실패. `embed()`를 `/api/embed` + `truncate: true`(`embeddings[0]`)로 교체 — 앞 512토큰만 쓰는 종전 동작과 같은 좌표계(실측 코사인 1.0·노름 1)라 재임베딩·문턱 재조정 없음, 입력은 "중요한 것이 앞"(개념 = 이름+정의, 논문 = 초록 우선). curate ①은 임베딩 한 건 실패를 그 건만 건너뜀(`counters.embedFailed`·ok 회차의 `summary.lastError`, 쌍 재료에서 제외 `excludeFromPairs`), **연속 3회**(`CURATE_EMBED_MAX_STREAK`)만 회차 실패 — partial로 닫지 않는 이유는 주기 잡이 매시간 재시도되기 때문. 실측: 수동 1회차 성공(병합 2·개명 5)·태스크 앵커 `def_vector` 5/5. ② 데몬 heartbeat — `daemon_heartbeat`(0058, 한 행: started_at·tick_at), 안전망 30초마다 틱(기동 pump보다 먼저 건다), `/status/jobs` 띠는 **틱**(맥박, 90초 넘으면 "틱 지연")과 **마지막 작업**(job_runs 최신 — 잡·상태)을 따로 말하고 최근 회차가 실패로 끝난 켜진 잡이 있으면 "실패 중 N — …" 칸(`failingJobsView`, 0이면 칸 없음). `--once`가 잠금을 쥔 동안은 틱 지연으로 읽히는 알려진 한계. ③ 비싼 hasWork 캐시 수명을 60분 틱에서 분리 — `WORK_CACHE_TTL_MS` 5분(8잡 합 58ms 실측). ④ 큐레이터 제안은 운영 덱 순환에 넣지 않고 전용 화면 **`/concepts/proposals`**(30초 새로고침·마지막 회차 표시)로 — `/status/jobs#curate`는 한 줄 요약, `/status` 대기열은 "개념 정리" 묶음 분리, `/concepts` 레일은 1건 이상일 때만 타일, 덱 빈 상태는 순환 링크 아래 "따로 볼 것" 한 줄. 개념 slug 예약어(`RESERVED_CONCEPT_SLUGS` = `src/app/concepts` 정적 폴더, 생성처 5곳이 기존 충돌 갈래로). ⑤ 감사 잔여 — `src/app/api` 전체의 404 본문을 `{error:"not_found", message}`로 통일(pdf 바이너리 경로만 예외, attach는 논문 없음 404·쓰기 실패 500), 기관 목록 저자 수 = 상세·스냅샷과 한 정의(`institutionAuthorTotals`), `/authors` Top 10이 레일 필터를 따름(`dominantMatches` 한 술어, "Top 10 · <앵커명>"), 저자 표 색점 칸에 이름. 테스트 371파일.

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
G1 /status에 이력·인박스 행수 노출(임계 감시를 화면으로 — S에 편입 가능) · G2 payload paperId 승격은
스캔 비용 가시화 시 · G3 테스트 마이그레이션 스쿼시는 90본 도달 시 결정

**추천 순서**: S(수리+경계 위반) → E(확장 준비) → 저자(**완료 2026-09** — 기관 씨앗 3층 확보: authors.current_affiliation 'llm' / s2_affiliations / paper_authors.affiliation) → 기관(**완료 2026-09** — K+E 공동 사이클
규약 둘째 적용 — 저자 사이클의 체크리스트 실측을 브리프 재료로) → **실행 구조 리뉴얼(완료 2026-09-23 — L, 잡 레지스트리 14개→13(09-24 judge 은퇴)·단일 실행기·정책 2표·`/status/jobs`)** → **앵커 묶음(cluster) 사이클(완료 2026-09-24 — N, 앵커 ≤6·읽기 시 소속 계산·/graph 범례·my_areas/task_area_map 폐지, 구 Pass C 흡수 — 위 단계 이름 대응표)** → **이월 묶음 7건(완료 2026-09-24, 브랜치 carryover-batch — a 범용 제외·b 범례 재조회·c 상한 재개 시각·d DEP0190·e/f/g 소소)** → **엔티티 지도(EM) 사이클(완료 2026-09-25 — 행위자 모드 대체, 기관|저자 렌즈·시간축|관계 배치)** → **전반 감사·최신화(Q, 완료 2026-09-25)** → 다음 사이클 <미정>. 이후 모든 사이클은 §2 세션 운영 규약을 따른다.
