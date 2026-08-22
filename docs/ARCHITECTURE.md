# Paper Wiki 아키텍처 — 계층 지도·설계 점검 (살아있는 정본)

2026-08-21 작성. 8개 서브시스템 병렬 실코드 판독(모듈 130여 개·계약 103건·위험 49건 실측) 기반.
**이 문서가 구조의 정본이다** — 새 사이클이 계층·모듈을 바꾸면 그 사이클의 마지막 태스크가 이 문서를 갱신한다.
(SESSION_HANDOFF.md는 07-22 이후 낡았으므로 이 문서가 대체한다. specs/·plans/는 사이클별 역사 기록으로 유지.)

---

## 0. 한눈에 보기

```
                         ┌──────────────────────────────────────────────┐
  외부 세계               │  L5 화면 (조인 전용 — 파생 사본 금지)            │
  S2·CWC·HF·GitHub·arXiv │  홈·서재·허브/리더·렌즈 3종·지도·운영 콘솔·API 33종 │
     │                   └──────────────▲───────────────────────────────┘
     ▼                                  │ (읽기만)
┌─────────────┐   ┌────────────────────┴────────────────────────────┐
│ L1 원천 인입  │   │ L3 엔티티·분류 층                                 │
│ 논문 파이프라인│──▶│ areas·tasks·methods·benchmarks (+저자·기관 예정)   │
│ 주간 재수확   │   │ 다형 절 저장소(entity_sections/revisions)·인박스     │
└─────┬───────┘   └───────▲──────────────────▲─────────────────────┘
      │                   │ 승인·자동링크        │ 절·기준선
      ▼                   │                    │
┌─────────────────────────┴────────────────────┴───────────────────┐
│ L2 지식 파이프라인 (LLM 패스 — 제안은 근거 필수·검증은 결정론)            │
│ Pass A(본문→노트) → B(노트→분류) → V(제안→웹 검증) → D(발췌→절)       │
└─────────────────────────▲────────────────────────────────────────┘
                          │ 예산·판정·기록
┌─────────────────────────┴────────────────────────────────────────┐
│ L4 운영 제어 — 러너 2종(notes·weekly)·정책 1행·job_runs 이력·OS 틱     │
└──────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────┐
│ L0 데이터 정본 — schema.ts(38테이블)·마이그레이션 45본·주석=계약 문화     │
└──────────────────────────────────────────────────────────────────┘
  횡단: 테스트 기반(PGlite 실마이그레이션 재생·트립와이어·무력화 실측) — 171파일·1,638케이스
```

**한 논문의 일생**: 업로드 → L1 파이프라인(PDF→본문→메타→[임베딩∥CWC]→피인용→참고문헌→그래프) →
L2 Pass A가 노트를 만들고 → B가 체계에 잇고(기존 어휘=자동 링크, 발명=인박스 카드) → V가 신규
벤치마크 제안을 웹 실체로 자동 판정하고 → D가 그 논문 때문에 낡은 엔티티 절을 재검토한다. 사람은
인박스 승인·절 편집(=잠금)·정책 노브로만 개입하고, L5는 이 모든 것을 요청 시점 조인으로만 보여준다.

---

## 1. 계층 정의와 모듈 색인

### L0 — 데이터 정본

| 모듈 | 줄수 | 책임 |
|---|---|---|
| src/db/schema.ts | 757 | 38테이블 단일 정본. **주석=계약 문화의 심장**(NULL 의미·[]/null 구분·게이트 판정식·과거 사고 근거가 컬럼 옆에 명문). text-enum 전면(DDL 불변·DB 제약은 edges CHECK 1개뿐) |
| src/db/client.ts | 15 | 커넥션 풀 globalThis 싱글턴(dev HMR 풀 누수 실사고의 처방) |
| drizzle/ (0000~0044) | — | 자동 생성=무작위 코드명, 수기=서술형 kebab+판단 주석 헤더(0040은 23줄). "이관과 DROP은 같은 파일" 관례 |
| tests/helpers/db.ts | 41 | createTestDb — PGlite에 실마이그레이션 45본 재생 → 스키마-마이그레이션 표류를 전 스위트가 자동 감지 |

반복 패턴: **source/actor/origin 컬럼**(사람 판단을 재수확에서 격리 — 가드레일 ③), **외부 키는 FK 없는
텍스트 격리**(s2AuthorId·cwcId·repoKey), **다형 참조는 FK 대신 단일 로더의 kind 필터**(entity_sections).

### L1 — 원천 인입 (외부 세계 → papers 계열)

| 모듈 | 줄수 | 책임 |
|---|---|---|
| instrumentation.ts + ingest/queue.ts | 112 | 부팅 워커(2초 폴링)가 ingest_jobs 큐 드레인. critical 3스텝 실패=논문 failed, 비필수는 CHAIN_NEXT로 은닉 정지 방지 |
| ingest/steps.ts | 266 | 9스텝 레지스트리(fetch_pdf→extract→metadata→[embed∥cwc]→reception→references→graph→wiki). "다음 인큐는 마지막 문장" 관례·deps 전부 주입 |
| ingest/semantic-scholar.ts · cwc.ts | 525 | 외부 API 격리 동형 3층: 레이트 게이트+백오프 / 순수 매핑 / API 함수. **모범 패턴 — 새 외부 소스는 이 형태를 복제** |
| ingest/harvest.ts · harvest-cwc.ts | 479 | 주기 전량 재수확 — 멱등 전량 교체·fetchedAt은 완주 후에만(부분 실패가 재수확 순번에 남음)·manual/승인 행 불가침 |
| ingest/venues.ts | 188 | papers.venue* 유일 쓰기 지점 applyVenue(CAS·우선순위 user>conferences>s2>seed) — **단일 관문 패턴의 모범** |
| ingest/conferences.ts · github.ts · authors.ts | 403 | HF 학회 라벨(sha 변경 감지)·GitHub 스타 롤링 창·저자 정체성(s2AuthorId 우선·aliases 축적) |
| citations/parse-references.ts | 161 | PDF 서지 결정론 파서(S2 공백 폴백) |
| upload/collect/attach/retry/backfill | 210 | 진입·재개 유틸 |

### L2 — 지식 파이프라인 (LLM 패스 4종)

공통 규율: **프롬프트는 순수 조립 / 파서는 근거 없는 제안을 버림 / 검증은 결정론(앵커 3단 판정·HTTP
실측·dedup) / 인입은 단일 출구·트랜잭션 / 버전 상수가 재실행 게이트**.

| 패스 | 모듈 | 줄수 | 책임 |
|---|---|---|---|
| A·B | notes/prompts.ts(공용)·types.ts(공용)·ingest-note·context-package·select-targets·verify-anchors·pass-b-input | ~1,100 | A: 본문 전량→노트(전 인용 PDF 앵커 결정론 검증). B: 노트→분류 제안(기존 어휘 자동 링크 coalesce·발명은 인박스). 무저장 파생 큐(sourceHash·버전 술어) |
| V | verify/verifier.ts(계약)·run-verify(배선)·local-evidence·benchmark/{select,prompt,parse,apply} | 1,299 | 신규 벤치마크 제안 자동 검증 — 4조각 계약(선별 3버킷→프롬프트(로컬 증거 우선)→파서(빈손 착지)→인입(4갈래 트랜잭션·HTTP 실측)). 공개 URL 게이트·원 논문 예외·거절 명부 |
| D | classify/enrich-targets(게이트)·enrich-excerpts(발췌 3단 폴백)·notes/run-pass-d·ingest-pass-d | 1,219 | 엔티티 절 보강 — (링크∧노트−기준선)∨버전 낡음 → 발췌 → no_change 허가 프롬프트 → 단일 출구 인입(기준선 전진이 수렴 담보)·잠금 재독 집행 |
| 승인·dedup | notes/approve-suggestion·concept-dedup·label-from-slug | 291 | 카드 승인 3종(동형)·보수적 결정론 dedup(벤치마크판은 prefix 접기 없음) |

### L3 — 엔티티·분류 층 (상태)

areas(8 고정 관점)·tasks(CWC 잎+승인 확장)·methods(개념)·benchmarks — 전부 origin(cwc|promoted)·
aliases(병합 흡수)·status(merged 잔존 — 행 삭제 금지) 동형. 링크 테이블(paper_*)은 source 컬럼으로
사람/자동/수확 판단 격리, quotes(근거 인용)가 D 발췌의 좌표. 다형 절 저장소(entity_sections/
entity_revisions)는 읽기 1경로(loadEntitySections)·쓰기 2경로(ingest-pass-d·section-edit)만 허용.
classify_inbox(kind 8종)가 모든 LLM 발명의 사람 게이트(V가 벤치마크 kind만 자동화).

### L4 — 운영 제어

| 모듈 | 줄수 | 책임 |
|---|---|---|
| scripts/note-run.ts | 308 | 노트 러너 조립만(판단은 전부 src로 하강) — 정책→판정→예산→A→B→V→D→기록 |
| notes/run-budget·pass-mode·run-policy·policy-store·note-run-guard·claude-args | 333 | 예산 3종 해석·모드 파서·shouldRunNow·정책 1행 CRUD·동시 실행 가드·CLI 인자 조립 — **전부 순수 함수+전용 테스트** |
| ops/job-runs.ts | 162 | recordRun·NoteRunSummary(satisfies 양방향 계약 — 이력 소실 사고의 처방)·summarizeRun |
| ops/weekly-steps·run-weekly + scripts/weekly-run | 316 | 주간 러너 — 스텝 조립 단일 원천(cwc→github→conferences→s2→authors→rebuild→judge→evolution) |
| ops/status-data·schedule·queue-cycle | 315 | /status 데이터 로더·신선도 계산·덱 순환 |
| scripts/register-task.ps1 + run-hidden.vbs | 180 | OS 스케줄 등록(weekly 일요일·notes 60분 틱)·무창 실행 |

### L5 — 화면 (조인 전용)

src/app에 DB 쓰기 grep 0건 — 파생 사본 금지 원칙이 지켜짐. 쓰기는 전부 /api 경유.

| 구역 | 줄수 | 구성 |
|---|---|---|
| 홈·서재 | ~1,160 | 장면형 홈(읽기 큐·다음 읽기·회고)·서재 목록(필터 TS 처리) |
| 논문 허브+리더 | ~5,600 | 서버 조립 page(475)+클라 리더 묶음(reader-shell 850·annotation-layer 1,117·link-layer 756·reader+rails 1,557 — 순수부는 src/viewer로 탈출) |
| 렌즈 3종 | ~1,300 | tasks·concepts·benchmarks + **lens-queries.ts(532 — 쿼리 SSOT·417행 동결선)** + 절 블록 공유 렌더(entity-sections-view 470) |
| 지도 | ~4,100 | **graph3-client.tsx(3,317 — 저장소 최대 파일·5모드 동거)** + 카드·인코딩 상수(순수부는 src/graph로 탈출) |
| 운영 콘솔 | ~2,300 | /status(잡 이력·정책 패널·DB 관리)·/inbox(클라 789)·/gaps·/reconcile·/venues |
| API 33종 | ~1,900 | 좋은 관례: route 얇은 어댑터+logic.ts 분리+tests/api(6종). 나쁜 잔재: 인라인 로직 무테스트(palette 191 등 6종)·죽은/중복 4종 |
| 공용 어휘 | ~180 | terms.ts(용어 SSOT)·nav-back(?from 규약)·lens-markdown — 모범 봉인 |

### 횡단 — 계약 문화 (이 저장소의 실제 아키텍처)

1. **주석=계약**: 머리주석이 불변식·근거·과거 사고를 선언하고, 트립와이어 테스트가 그것을 못박는다(실측: 선언 계약 103건 중 대부분 테스트 실재).
2. **무력화 실측**: 가드를 지워 표적 테스트만 빨개짐을 실측 후 복원 — 테스트가 계약을 실제로 지키는지의 증명.
3. **버전 상수 게이트**: PASS_A/B/D_VERSION·h/d 접두 — 프롬프트 개정=버전 상향=재큐잉.
4. **결정론 우선**: LLM은 회색지대만, 검증(앵커·HTTP·dedup·발췌 매칭)은 전부 결정론.
5. **수렴 계약**: 어떤 실패든 재시도 경로가 있고(기준선·카드 pending·fetchedAt), 무한 루프 축은 예산이 막는다.

---

## 2. 설계 점검 — 위험 대장 (49건 실측 요약)

등급: 🔴 활성 결함(지금 비용 발생) · 🟠 확장 마찰(다음 kind/검증기 때 비용) · 🟡 성장 비용(코퍼스
증가에 선형) · ⚪ 표류·잔재(문서-코드 불일치·죽은 코드) · 🔵 비대·무테스트(수정 리스크)

### 🔴 활성 결함 (4)
| # | 내용 | 근거 |
|---|---|---|
| R1 | **병합 시 절·이력 미이관** — merge-method가 entity_sections/revisions를 안 옮김("D가 붙으면 옮겨야"라는 주석의 조건이 이미 참). 병합마다 큐레이션(잠긴 절 포함)이 화면에서 소실 | merge-method.ts:4-7 |
| R2 | 수확 조립 2곳 중복이 이미 표류 — 수동 conferences가 filter(재시도 안전망) 미배선 | weekly-steps.ts:32 vs harvest/route.ts:60 |
| R3 | wiki 죽은 스텝 — 논문마다 엣지 재계산 2회(주석 자인 낭비) | steps.ts:215-232 |
| R4 | harvest 대상 선정 예산 누수 — s2Id/arxivId 없는 논문이 nulls-first 머리에서 limit 소모·remaining 미수렴 | harvest.ts:135-158 |

### 🟠 확장 마찰 — 저자·기관이 4·5번째 kind로 올 때 (7)
| # | 내용 | 실측 |
|---|---|---|
| R5 | **새 entityKind 추가 = 필수 20자리/13파일 + 페이지 2 + 조건부 3** — kind 삼항 사슬 ~10곳이 exhaustiveness 없이 마지막 분기로 무성 폴스루. 특히 selectEnrichTargets kind 3종 하드코딩은 빠뜨려도 무신호(새 kind가 영영 미보강) | enrich 판독 전수 목록 |
| R6 | Pass B kind 3중 복제 — ingestPassB 루프 3벌·approve 3벌·context-package 조회 3쌍이 같은 계약을 복사(채널 +1 = +150줄 복붙·누락 무신호) | ingest-note.ts:134-189 등 |
| R7 | V 라인 범용화 미완 8항목 — VERIFIERS 죽은 추상(이중 조립)·auto 버킷 인입 계약 밖·apply 반환 unknown·목록 루프 없음·countVerifyTargets 직결·로그 접두·요약 키·예산 배분 | verify 판독 목록 |
| R8 | 허브 레인 칩 3벌 동형 하드코딩(개념·벤치마크 블록은 목적지만 다름) — 레인 +1 = 복붙 +1 | papers/[id]/page.tsx:211-395 |
| R9 | local-evidence의 벤치마크 형상(약어 채널·kindForHost)이 범용 위치(src/verify 루트)에 있어 둘째 검증기 때 오독 소지 | local-evidence.ts:80-213 |
| R10 | 다형 참조 FK 부재 — 무결성이 로더 규율뿐, kind 4종째에 위험 배가 | schema.ts:650-657 |
| R11 | EnrichTarget.allPaperIds 의미 변조(상한 후 "기준선"으로 재사용 — 타입 무방어) | run-pass-d.ts:60-69 |

### 🟡 성장 비용 — 코퍼스·이력 증가에 선형 (8)
| # | 내용 | 임계·처방 |
|---|---|---|
| R12 | /status가 fullText 전량+해시 2회(select-targets 재사용)·entity_revisions payload 전량(llmBaselines) — force-dynamic이라 조회마다 | 처방(DISTINCT ON+인덱스)이 **3파일에 사본**으로 흩어짐 |
| R13 | 인박스 jsonb 전량 스캔 2곳(재상정 가드·거절 피드 전역 50창) | payload paperId 컬럼 승격이 처방 |
| R14 | V 거절 명부 rejected 전 행 스캔·프롬프트 어휘 전량 탑재(카탈로그 수백 종부터) | 관측 대상 |
| R15 | createTestDb 마이그레이션 45본 선형 재생(90본이면 스위트 2배) | 스쿼시 시점의 의식적 결정 필요 |
| R16 | papers 허브 테이블 비대(관심사 7~8개·50컬럼) — 새 기능마다 ALTER 관성 | 위성 테이블 분리 비용이 시간에 비례 증가 |
| R17 | 이력 단조 증가(no_change도 행) — llmBaselines·loadEntityHistory·conferences papers 전량 맵 | 카운터 없음 |
| R18 | 홈 papers 전량 이중 로드·taskCollectCandidates corpus 전량 | 개인 규모 무해·계약 어긋남 |
| R19 | S2 1rps 게이트가 프로세스 경계 못 넘음(주간 러너∥dev 워커 병주 시 429 재발) — 운영 규율에만 의존 | semantic-scholar.ts:86 |

### ⚪ 표류·잔재 (16)
죽은/중복 API 4(GET /api/status·/api/graph 소비자 0·classify GET 집계 이중·cron/weekly↔ops/run
중복) · 문서-코드 표류 5(backfill 로그 거짓·register-task 35분↔60분 자기모순·note-run-guard "3편"
주석 vs 실제 50편 — **STALE_MS 2h가 정당한 장기 회차와 충돌 가능**·lens-queries 동결이 만든
loadEntitySections 이중 로드 3곳·entity-sections-client "렌더 테스트 인프라 없음" 주석 낡음) ·
상수 사본 3(MISC 색 3중·venue 좌표 리터럴 사본 — 트립와이어 0·summarizeRun 비-notes 잡 무형 키) ·
동결 잔재 3(wiki_pages·wiki_links·edge_insights — 의도된 잔존이나 인지 부하) · retry/logic Db=any ·
A/B↔D 버전 동반 상향 규칙이 주석 서사뿐(잊으면 절이 낡은 노트 문장을 무기한 유지·무신호) ·
기준선 오염(링크 선행·노트 후행) 무신호 수용.

### 🔵 비대·무테스트 (7)
graph3-client.tsx 3,317(5모드 동거·useState 30+·컴포넌트 테스트 불가) · 리더 클라 묶음 ~3,340(렌더
테스트 0 — 순수부 탈출 규율은 지킴) · inbox-client 789(7종 카드·승인 왕복 UI 무방비) · 인라인 로직
무테스트 API 6종(palette 191이 db-admin 삭제 콘솔 검색 소스 겸직) · 렌더 테스트 기법 실증 후 4파일
미확산 · types.ts 클라 번들 규율이 주석뿐(값 import 회귀 트립와이어 없음) · win32 shell:true 경유
안전이 "고정 플래그" 전제에만 의존.

**점검 총평**: 계층 경계·계약 문화·테스트 기반은 개인 프로젝트 기준을 훨씬 넘게 건강하다(계층 위반
실측 2건뿐 — 화면→ingest 표시 헬퍼 import·ops→app/api/cron 역수입). 부채의 중심은 ① 동형 코드의
**복제 관성**(kind 3벌·검증기 직결 — 확장마다 복붙+무신호 누락) ② **성장 축 무관측**(전량 로드
처방이 주석 사본으로만 존재) ③ **거대 클라 파일**(지도·리더 — 기능은 건강하나 수정 비용이 큼)이다.

---

## 3. 재정립 제안

### 제안 S — 수리 사이클 (활성 결함·표류 청소 · 1~2일 규모)
- S1 merge-method 절·이력 이관(R1 — upsert 충돌 정책 하나) + 이관 트립와이어
- S2 수확 조립 단일 원천화(route가 weekly-steps 조립을 위임 — R2 표류 수리 동반)
- S3 wiki 스텝 제거(R3 — enum·CHAIN_NEXT 정리, 활동 원장 값은 존치 관례 준수)
- S4 harvest 대상 필터·remaining 정합(R4)
- S5 죽은·중복 API 4건 정리 + retry Db=any 수리
- S6 문서-코드 표류 일괄(backfill 로그·register-task·note-run-guard STALE_MS를 예산 함수화·낡은 주석 2건)
- S7 상수 SSOT화(MISC 색·venue 좌표 export+일치 트립와이어) + summarizeRun satisfies를 weekly로 확장
- S8 버전 동반 상향·기준선 오염을 **버전 상수 관계 트립와이어 + /status 카운터 1개**로 승격(주석 서사 탈출)

### 제안 E — 확장 준비 사이클 (저자·기관 직전 필수 · 스펙→플랜 정식 사이클)
- E1 **kind 디스패치 전환**: 삼항 사슬 ~10곳을 `Record<EntityKind, …>` 테이블로 — 4번째 kind가 tsc 빨강으로 강제되게(prompts 라벨 맵·BENCHMARK_LINK_KIND_SET이 이미 쓰는 규율의 확산). selectEnrichTargets kind 목록도 EntityKind 파생으로
- E2 **Pass B 채널 디스크립터**: kind 3중 복제(인입 루프·approve·연결 조회)를 채널 테이블 기술자(테이블·kind 문자열·dedup 함수) 기반 공통 루프로 — 채널 +1 = 기술자 1개
- E3 **V 라인 범용화**: auto 버킷 인입·집계를 계약에 승격, VERIFIERS를 팩토리 목록으로 실체화(runVerify 루프 일반화·countVerifyTargets 합산·로그/요약 키 검증기별), 벤치마크 조립·local-evidence의 벤치마크 형상을 benchmark/ 아래로 이사
- E4 허브 레인 칩 컴포넌트 추출(3벌→1)
- E5 이 문서에 **"새 kind 체크리스트"** 절 추가(E1 후 잔여 수동 자리 명문화 — 페이지 라우트·마이그레이션 등)

### 제안 G — 성장 관측 (지금은 기록·카운터만, 전환은 임계 도달 시)
- G1 전량 로드 처방 3사본을 본 문서 위험 대장으로 단일화(완료) + /status에 이력·인박스 행수 노출(임계 감시를 사람 기억에서 화면으로)
- G2 인박스 payload paperId 컬럼 승격은 스캔 비용이 보일 때(수천 행)
- G3 createTestDb 스쿼시는 마이그레이션 90본 도달 시 의식적 결정(트립와이어 가치와 트레이드오프)

### 제안 R — 규율 명문화 (본 문서가 담당, 코드 변경 없음)
- R-a 거대 클라 파일(지도·리더·인박스)은 **선제 분할하지 않는다** — 다음 기능 수정 때 모드/레이어 단위로 분할하며 순수부를 src/graph·src/viewer로 탈출시키는 기존 규율 유지
- R-b 새 외부 소스는 semantic-scholar.ts 3층 동형 복제, 새 단일 관문은 applyVenue 패턴, 새 API 라우트는 logic.ts 분리+tests/api 필수(인라인 6종은 손댈 때 전환)
- R-c 렌더 테스트(renderToStaticMarkup)는 "JSX 조건 가드가 있는 신규 화면"에 기본 적용
- R-d S2 게이트 프로세스 경계: 주간 러너는 dev 서버 정지 상태에서(운영 규율 — DB 뮤텍스는 실사고 재발 시)

**추천 순서**: S(수리) → E(확장 준비 — 저자·기관 사이클의 선행 조건) → 저자·기관. G·R은 본 문서
등재로 완료(G1 카운터만 S에 편입 가능).
