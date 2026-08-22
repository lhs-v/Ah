# Paper Wiki 아키텍처 — 도메인 지도·통합 계약 (살아있는 정본)

2026-08-21 작성(같은 날 v2 — 직렬 레이어 단일 축을 도메인 축 중심으로 재정립). 8개 서브시스템 병렬
실코드 판독(모듈 130여·계약 103건·위험 49건) + 도메인 간 import 간선 실측 기반.
**이 문서가 구조의 정본이다** — 사이클이 경계·소유권을 바꾸면 그 사이클의 마지막 태스크가 여기를 갱신한다.
(SESSION_HANDOFF.md는 낡아 이 문서가 대체. specs/·plans/는 사이클별 역사 기록.)

## 0. 두 축

- **도메인(세로)** = 함께 변하는 기능 영역 = **세션 관리 단위**. 한 작업 세션은 한 도메인 안에서 돌고,
  다른 도메인과는 아래 §2의 통합 계약(경계)으로만 만난다. 확장이 오면 "어느 도메인 칸인가"부터 정한다.
- **레이어(가로)** = 역할 규율(어디에 어떤 종류의 코드가 사는가). 모든 도메인이 같은 레이어 규율을 따른다:
  **상태(L0 스키마) / 원천·파이프라인(쓰기) / 로더·인터페이스(읽기 단일 관문) / 화면(조인 전용·쓰기는 API 경유)**.

```
          C 코퍼스      R 리더        K 지식 파이프라인   E 엔티티·렌즈    M 지도       O 운영
          (논문 실물)   (논문 안 경험)  (LLM 패스·검증)    (개념·페이지)    (관계 시각화)  (제어·관측)
화면      library·gaps  papers/[id]   (없음 — 헤드리스)  tasks·concepts  graph·sky    status
          reconcile·venues 리더·하이라이트                benchmarks·inbox
로더/경계  venueLabel†   (자체 소비)    loadEntitySections lens-queries   query2·      status-data
          buildPaperContext             승인 API          entity-history  singularity   job_runs
파이프라인 ingest 9스텝  highlights    Pass A·B·V·D      (쓰기 없음 —    (쓰기 없음 —  러너 2종
          주간 수확      service·qa    러너·승인·dedup     K가 씀)         읽기 전용)    정책·스케줄
상태 소유  papers 계열   highlights·   paper_notes·inbox· (엔티티 테이블 — ―(무상태)    note_run_policy
          citations·venue answers      entity_sections    쓰기는 C시드·K)               job_runs
                 └──────────────┴─────────── 공유 커널: src/db(schema)·terms·nav-back·events ───────────┘
```

## 1. 도메인 지도 — 소유·경계·세션 독립성

각 도메인 절이 곧 **그 도메인 작업 세션의 브리프 재료**다(소유 코드·상태·경계·금기).

### C — 코퍼스 (논문 실물이 서재에 존재하게 하는 모든 것)

- **소유 코드**: src/ingest(2,258)·citations(1,699)·corpus(1,418)·events·embeddings·papers·
  instrumentation.ts | 화면: app/library·gaps·reconcile·venues(+confirm) | API: papers(업로드·수집·
  삭제·retry)·harvest·reconcile·citations·venues | scripts/weekly-run
- **소유 상태**: papers(+50컬럼 허브)·paper_authors/references/reception·citations·citation_mentions·
  authors·venues·conference_syncs·repo_stats·ingest_jobs·paper_events·embeddings·edges(그래프 재료)
- **수출 경계**(다른 도메인이 소비하는 것): papers 계열 테이블(읽기), buildPaperContext(R·K의 프롬프트
  재료), BenchEval(type — papers.benchEvals 컬럼 형상·화면은 type-only import), venueSlug(O의
  venue-confirm이 소비), paper_events(O 피드). *(표시 헬퍼 venueLabel·parseLeaderboard는 S 사이클에서
  src/app/display-helpers.ts로 이사 — 더는 C 소속 아님)*
- **수입**: 없음(최상류). 커널만.
- **세션 독립성**: **높음** — E·K·M을 몰라도 작업 가능. 계약: 멱등 전량 교체·fetchedAt 완주 후·
  source/manual 불가침·applyVenue 단일 관문·스텝 말단 인큐.
- **주의**: harvest-cwc가 엔티티 테이블(tasks·methods·benchmarks)에 **시드 쓰기**를 함 — E 상태에 대한
  명시적 예외 경로(§2 소유권 표). entity_sections은 절대 불가침(계약 실재).

### R — 리더 (한 논문 페이지 안에서 일어나는 모든 경험)

- **소유 코드**: app/papers/[id] 전체(~5,600 — reader-shell·annotation-layer·link-layer·reader+rails·
  탭 부품군)·src/viewer(808 — 순수 로직 탈출처)·src/highlights(122)·src/qa(109) | API: highlights·
  answers·ask/explain·pdf·attach·lineage
- **소유 상태**: highlights·highlight_answers
- **수출 경계**: 없음(아무도 R에 기대지 않음 — 실측).
- **수입**: papers·paper_references·citations(C 읽기), paper_notes 앵커·노트 뷰(K 읽기), llm(커널성
  유틸), 표시 헬퍼†(C).
- **세션 독립성**: **최고** — 이미 리더 2.0 개편이 독립 사이클로 실증됨. K의 앵커 형식(paper_notes.
  sections jsonb)만 계약으로 고정되면 나머지는 자유.
- **주의**: 렌더 테스트 0(순수부만 테스트) — 개편 시 육안 검증 비용이 큰 도메인.

### K — 지식 파이프라인 (LLM이 서재를 읽고 쓰는 모든 경로 · 헤드리스)

- **소유 코드**: src/notes(2,525)·src/verify(1,299)·src/classify 중 enrich 계열(enrich-targets·
  enrich-excerpts·ingest/run-pass-d — ~1,200)·scripts/note-run | API: classify(승인 디스패치)·
  entity-sections(절 저장 — 사용자 편집 경로)
- **소유 상태**: paper_notes·classify_inbox·entity_sections·entity_revisions·note_run_policy +
  엔티티 테이블 쓰기(승인 생성·V 검증 생성·D links — §2 표)
- **수출 경계**: loadEntitySections(절 읽기 유일 관문)·entity-history 로더·버전 상수(PASS_*_VERSION)·
  paper_notes 앵커 형식(R이 소비)·classify_inbox kind 어휘(E 인박스 화면이 소비)·Verifier<T,V> 계약
- **수입**: papers·fullText(C 읽기)·buildPaperContext(C)·paper_references(V 로컬 증거)
- **세션 독립성**: **높음**(화면 없음 — 이번 V 사이클이 실증). 계약 밀도가 가장 높은 도메인: 수렴
  (기준선·카드 전이·fetchedAt류)·근거 필수·결정론 검증·버전 게이트.
- **주의**: kind 확장(저자·기관)은 K 단독이 아니라 **K+E 공동 사이클**(아래).

### E — 엔티티·렌즈 (개념·태스크·벤치마크(·저자·기관 예정)가 페이지로 서는 곳)

- **소유 코드**: src/classify 중 lens-queries(532)·entity-description·entity-history·section-edit |
  화면: app/tasks·concepts·benchmarks·inbox(1,016)·entity-sections-view 묶음(470)·lens-markdown
- **소유 상태**: areas·tasks·methods·benchmarks·paper_* 링크·my_areas·task_area_map — 단 **쓰기는
  3경로가 전부 타 도메인**(C 시드·K 승인/절·사용자 편집 API) → E는 "상태의 주인이되 읽기 전용 화면".
- **수출 경계**: lens-queries(M·O가 일부 소비)·엔티티 어휘(slug·aliases — K dedup이 소비)
- **수입**: loadEntitySections·entity-history(K 경계)·terms·nav-back(커널)
- **세션 독립성**: **중간** — 화면만 다듬는 사이클은 독립(B-Task 6 실증). **kind 확장 사이클은 K와
  공동**(지난 두 사이클 실증: 스키마→패스→페이지가 한 흐름).
- **주의**: kind 삼항 사슬 ~10곳(위험 R5)이 이 도메인과 K에 걸쳐 있음 — 디스패치 전환(제안 E1)이
  이 경계를 tsc 강제로 바꿈.

### M — 지도 (관계성의 시각화 · 읽기 전용)

- **소유 코드**: src/graph(2,294 — query2·singularity·배치·인코딩 순수 모듈)·app/graph(~4,100 —
  graph3-client 3,317 포함)·api/graph·api/sky
- **소유 상태**: 없음(무상태 — edges·papers·venues·my_areas를 읽기만).
- **수출 경계**: 없음. **수입**: C·E 상태 읽기, insights(venue-constants·주목 교차).
- **세션 독립성**: **최고** — E-2·G-2 지도 사이클들로 실증. 데이터 계약(edges·papers 컬럼)만 고정되면
  내부는 완전 자유.
- **주의**: graph3-client 단일 3,317줄 — "손댈 때 모드 단위 분할" 원칙(§3 R-a).

### O — 운영·제어 (러너 정책·이력·콘솔·스케줄)

- **소유 코드**: src/ops(719 — weekly-handler 포함)·app/status(~800)·api/ops·api/notes/policy·
  scripts/register-task·run-hidden | 정책 순수 모듈(run-policy·policy-store 등 — 물리적으론 src/notes에
  있으나 소유는 O) *(api/cron은 S 사이클에서 소멸 — weekly 진입은 npm run ops:weekly와 /api/ops/run뿐)*
- **소유 상태**: job_runs·note_run_policy(K와 공유 — 쓰기는 O의 정책 API·소비는 K 러너)
- **수출 경계**: recordRun·요약 계약(K·C 생산자가 satisfies — **소비면 문법 2종**: 숫자 키는
  SummarizableKey(keyof)·비숫자 키는 `Partial<형상>` 캐스트, 새 키는 이 둘 중 하나에 얹을 것)·
  status-data 로더. K 경계 소비: selectEnrichTargetsWithStats(기준선 오염·D 대기 동시 산출).
  **스텝 은퇴 절차**: 레지스트리·CHAIN_NEXT 삭제 + RETIRED_STEPS 등재 + enum 존치(과거 원장 행 보호).
- **수입**: 전 도메인의 잔량 로더(관측이 본업 — 유일하게 전 도메인을 읽는 것이 정당한 도메인).
- **세션 독립성**: **중간** — 관측 대상이 늘 때마다 같이 자람. 단 계약(요약 키 satisfies)이 통합을 지킴.

### 공유 커널 (모든 도메인이 기대는 것 — 변경은 특별 취급)

src/db/schema.ts(757 — 데이터 사전 겸 계약 문서)·src/db/client·terms.ts·nav-back.ts·
**display-helpers.ts**(화면 공용 표시 헬퍼 — S 사이클 신설, 머리주석의 입회 규칙 준수)·
label-from-slug·src/events·src/llm(claude/Ollama 어댑터)·src/insights(venue-constants가 사실상 커널
상수 — 재배치 검토 대상)·tests/helpers. **커널 변경 규칙**: 사이클의 독립 첫 태스크로 분리하고 전량
스위트로 검증(엔티티 kind enum·요약 키·SECTION_KEYS처럼 여러 도메인이 tsc로 묶이는 것이 의도).

## 2. 통합 계약 — "한쪽에서 끝낸 작업을 최소·강건하게 합치는" 규칙

**원칙: 도메인 간 결합 채널은 ① DB 테이블(소유권 표) ② 명시된 경계 모듈 ③ 커널, 셋뿐이다.**
(실측 위반 2건 — 화면→ingest 표시 헬퍼·ops→app/api/cron 역수입 — 은 **S 사이클에서 수리 완료, 현 위반 0**.)

### 상태 소유권 표 (쓰기 도메인은 표의 주인 — 새 쓰기 경로는 여기 등재가 곧 승인)

| 상태 | 쓰기 | 읽기 | 비고 |
|---|---|---|---|
| papers·서지·인용·venue·잡 계열 | **C** | 전 도메인 | applyVenue 단일 관문·source 격리 |
| highlights·answers | **R** | R만 | 완전 봉인 |
| paper_notes | **K**(Pass A) | R(앵커·노트 뷰)·E·O | 앵커 형식이 R과의 계약 |
| classify_inbox | **K**(적립·전이)·사용자(API) | E(인박스 화면)·O(잔량) | kind 어휘 8종 |
| entity_sections/revisions | **K**(D·V)·사용자(절 편집 API) | E(로더 경유만)·O | 읽기 1경로 계약 |
| 엔티티 4종·paper_* 링크 | **C**(시드)·**K**(승인·V·D links) | E·M·O | 쓰기 3경로가 명시 예외 |
| note_run_policy | **O**(정책 API) | K(러너) | |
| job_runs | **O**(recordRun) | O | 요약 키 satisfies |

### 세션 운영 규약

1. **한 세션 = 한 도메인.** 브리프에 그 도메인의 §1 절(소유·경계·금기)을 싣는다. 예외 두 가지만 공동
   사이클: **kind 확장 = K+E**, **새 원천 추가 = C 단독이되 엔티티 시드가 생기면 소유권 표 갱신**.
2. **다른 도메인 파일을 열게 되면** 그 파일이 상대 도메인의 수출 경계인지 §1에서 확인 — 아니면 그
   수정은 상대 도메인 몫(계약 위반 신호이므로 코디네이터에 보고).
3. **사이클 종료 = 통합 검문 4항**: ① 커널 diff 유무(있으면 전량 스위트 필수 — 어차피 관례) ② 수출
   경계 모듈의 시그니처·의미 diff 유무(있으면 소비 도메인 명시 통보 = 본 문서 갱신) ③ 소유 밖 테이블
   쓰기 grep 0 ④ 이 문서의 해당 도메인 절 갱신.
4. **물리 이동 최소주의**: 디렉터리 대개편은 하지 않는다(이 문서의 소유권 선언이 경계다). 이동은 경계
   위반 파일만 점진(venueLabel류 표시 헬퍼·verify의 벤치마크 형상·insights의 커널 상수).

## 3. 레이어 규율 (가로축 — 전 도메인 공통)

- **L0 상태**: schema.ts 단일 정본·주석=계약·text-enum(DDL 불변)·source/actor 컬럼으로 사람 판단 격리.
- **파이프라인(쓰기)**: 멱등·전량 교체·완주 후 마킹·단일 출구·트랜잭션·수렴 계약(재시도 경로+예산 상한).
- **로더(읽기)**: 다형·민감 상태는 단일 관문 로더만(loadEntitySections·status-data·lens-queries).
- **화면**: 조인 전용(파생 사본 금지 — src/app DB 쓰기 0건 실측)·쓰기는 API 경유·API는 route 얇게+
  logic.ts 분리+tests/api(신규 필수·기존 인라인 6종은 손댈 때 전환).
- **횡단 관례**: 주석=계약+트립와이어+무력화 실측 / 버전 상수 게이트 / 결정론 우선(LLM은 회색지대만) /
  외부 API는 게이트+백오프/순수 매핑/API 함수 3층 동형 / 새 색·상수 발명 금지(SSOT 파생).
- **R-a 거대 클라 파일**(graph3-client 3,317·리더 묶음 3,340·inbox-client 789): 선제 분할하지 않는다 —
  손댈 때 모드/레이어 단위 분할+순수부 탈출(src/graph·src/viewer 관례).
- **R-d 프로세스 경계**: 주간 러너는 dev 서버 정지 상태에서(S2 게이트가 프로세스 내 싱글턴).

## 4. 설계 점검 — 위험 대장 (49건 실측 요약)

### 🔴 활성 결함 (4) — **전부 S 사이클에서 해소(2026-08-22)**
| # | 내용 | 해소 |
|---|---|---|
| ~~R1~~ | 병합 시 절·이력 미이관 | 이관+트립와이어(19cfedf) — to 우선·잠금 보존·이력 전량. 사용자 잠금 코너·이력 그림자는 수용 명문(530819b) |
| ~~R2~~ | 수확 조립 2곳 중복 표류 | 조립 단일 원천화·filter 표류 수리(f81da49) — 배치 진입점 2곳 한정(스텝 deps는 makeSteps 관할) |
| ~~R3~~ | wiki 죽은 스텝 | 제거 + RETIRED_STEPS 은퇴 명부(f81da49·07cae91) — 명부 밖 미등록 스텝은 failed 신호 |
| ~~R4~~ | harvest 예산 누수 | 식별자 필터 대칭·remaining 수렴(f81da49) + CWC 정렬 핀(07cae91) |

### 🟠 확장 마찰 (7) — 저자·기관이 4·5번째 kind로 올 때
R5 새 entityKind = 필수 20자리/13파일(삼항 사슬 ~10곳 무성 폴스루·selectEnrichTargets 하드코딩 무신호) ·
R6 Pass B kind 3중 복제(채널 +1 = +150줄 복붙) · R7 V 라인 범용화 미완 8항목(VERIFIERS 죽은 추상·auto
버킷 계약 밖 등) · R8 허브 레인 칩 3벌 동형 · R9 local-evidence 벤치마크 형상이 범용 위치 ·
R10 다형 FK 부재(무결성=로더 규율 — kind 4종째에 위험 배가) · R11 allPaperIds 의미 변조(타입 무방어)

### 🟡 성장 비용 (8) — 코퍼스·이력 증가에 선형
R12 /status의 fullText 전량+해시 2회·revisions payload 전량(처방 DISTINCT ON+인덱스가 **3파일 주석
사본** — 본 표가 이제 단일 원천) · R13 인박스 jsonb 전량 스캔 2곳(payload paperId 컬럼 승격이 처방) ·
R14 V 명부 전 행 스캔·프롬프트 어휘 전량(수백 종부터) · R15 createTestDb 마이그레이션 선형(90본이면
스위트 2배 — 스쿼시 의식적 결정 필요) · R16 papers 허브 비대(관심사 7~8개 50컬럼 — ALTER 관성) ·
R17 이력 단조 증가 무카운터 · R18 홈 papers 이중 로드·수집 후보 corpus 전량 · R19 S2 게이트 프로세스
경계(§3 R-d로 수용)

### ⚪ 표류·잔재 (16 → 잔여 3) — **대부분 S 사이클에서 해소**
해소: 죽은·중복 API 4 삭제 · backfill 로그·register-task 간격·"35분" UI 사본 5곳 정정 ·
note-run-guard STALE_MS 예산 산출화(2h~24h 클램프) · 상수 SSOT(MISC 색 — 정본 my-areas 파생 5곳·
venue 좌표 export·요약 키 satisfies 전 잡 확장 — 소비면 2문법) · retry Db=any 수리 · **버전 3종 동반
상향 트립와이어**(prompts.test 체크리스트) · **기준선 오염 카운터**(/status 노출 — selectEnrichTargetsWithStats).
잔여 3: lens-queries 동결발 loadEntitySections 이중 로드 3곳(동결 트레이드오프 — E 사이클 판단) ·
동결 테이블 잔재 3종(의도된 잔존) · graph3-client·view3의 MISC 클라 의도 사본(클라 번들 규율 — 주석 명시).

### 🔵 비대·무테스트 (7)
graph3-client 3,317 · 리더 클라 ~3,340(렌더 테스트 0) · inbox-client 789 · 인라인 무테스트 API 6종
(palette 191은 삭제 콘솔 검색 소스 겸직) · 렌더 테스트 기법 4파일 미확산 · types.ts 클라 번들 규율
주석뿐 · win32 shell:true 전제 의존

**총평**: 계층·계약·테스트는 기준 이상으로 건강(계층 위반 실측 2건). 부채의 중심은 ① 동형 코드 복제
관성 ② 성장 축 무관측 ③ 거대 클라 파일. 도메인 경계는 이미 사실상 존재(결합이 DB 경유) — 이 문서가
그것을 명시 계약으로 승격한 것이 이번 재정립의 본체다.

## 5. 실행 제안

### ~~S — 수리 사이클~~ **완료(2026-08-22 · repair-s 병합)** — S1~S9 전부 이행
커밋 6개(태스크 3 × 본체+리뷰 라운드): 19cfedf·530819b(K·O) / f81da49·07cae91(C) / 40bebd8·25fc673
(API·상수·경계). 테스트 1638→**1680**(+42) · 리뷰 확정 2건(createdAt 보존 무핀·unrecognizedStyle 소비면
사슬 구멍) + minor 19건 전부 수정 · 경계 위반 0.

### E — 확장 준비 사이클 (kind·검증기 경계의 tsc 강제화 · 정식 스펙→플랜)
E1 kind 삼항 ~10곳 → Record<EntityKind,…> 디스패치(4번째 kind가 컴파일 빨강으로 강제) · E2 Pass B
채널 디스크립터화(3중 복제 → 기술자 1개/채널) · E3 V 라인 범용화 8항목(auto 버킷·집계 계약 승격·
팩토리 목록 실체화·벤치마크 형상의 benchmark/ 이사) · E4 허브 레인 칩 추출 · E5 본 문서에 "새 kind
체크리스트" 절 추가(E1 후 잔여 수동 자리)

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
G1 /status에 이력·인박스 행수 노출(임계 감시를 화면으로 — S에 편입 가능) · G2 payload paperId 승격은
스캔 비용 가시화 시 · G3 테스트 마이그레이션 스쿼시는 90본 도달 시 결정

**추천 순서**: S(수리+경계 위반) → E(확장 준비 — 저자·기관 선행 조건) → 저자·기관(K+E 공동 사이클
규약 첫 적용). 이후 모든 사이클은 §2 세션 운영 규약을 따른다.
