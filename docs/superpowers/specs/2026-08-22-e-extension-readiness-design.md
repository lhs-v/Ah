# E 확장 준비 설계 — kind 디스패치·채널 디스크립터·V 범용화·레인 칩

2026-08-22. ARCHITECTURE.md §5 제안 E의 설계 확정(위험 대장 🟠 R5~R9·verify 판독의 8항목 실측이 재료).
목적: **확장의 비용 구조를 "grep 전수 규율"에서 "tsc 강제"로** 바꾼다. 저자·기관(4·5번째 kind, 둘째
검증기)의 선행 조건. **전 구간 순수 리팩터 — 동작·화면·DB·프롬프트 바이트 불변이 기본 계약**이고,
기존 테스트 1680이 그 1차 증명이다.

## §1 왜 지금

실측된 확장 비용: 새 entityKind = 필수 20자리/13파일 수동 수정, 그중 ~10곳의 kind 삼항 사슬은
exhaustiveness 없이 마지막 분기로 **무성 폴스루**(특히 selectEnrichTargets kind 하드코딩은 빠뜨리면
새 kind가 영영 미보강인데 무신호). Pass B는 채널 +1 = 동형 코드 +150줄 복붙. V 라인은 둘째 검증기를
꽂을 자리가 8곳에서 벤치마크 이름으로 직결돼 있다. 이대로 저자·기관을 얹으면 복제 관성이 배가된다.

## §2 E1 — kind 디스패치 전환 (삼항 사슬 → Record 테이블)

**형태**: 삼항 사슬을 `Record<EntityKind, T>` 디스패치 테이블로. 선례(prompts의 라벨 맵·
BENCHMARK_LINK_KIND_SET)의 규율 그대로 — kind가 늘면 테이블 전수성이 tsc를 빨갛게 만든다.

**전환 대상(실측 목록 — 플랜이 파일별 태스크로 배분)**:
| 파일 | 자리 |
|---|---|
| classify/entity-description.ts | loadCwcDescription 분기 |
| classify/enrich-targets.ts | linkedEntities kind 3분기(테이블·컬럼 선택) · **selectEnrichTargets kind 목록을 EntityKind 배열 파생으로**(하드코딩 제거 — 무신호 누락의 주범) |
| classify/enrich-excerpts.ts | loadLinkQuotes 분기 |
| classify/entity-history.ts | idsOf 3벌·nameOf·linkedPapers 분기 |
| classify/section-edit.ts | entityExists·NOT_FOUND 메시지 |
| notes/prompts.ts | noun·sectionLabel (이미 부분 테이블 — 완전 전환) |
| notes/run-pass-d.ts | passDAllowedTools |
| app/api/entity-sections/logic.ts | kind 화이트리스트(EntityKind 파생) |
| app/entity-sections-view.tsx · app/status/entity-feed.tsx | href·렌더러 맵(**클라 안전 테이블** — 문자열·컴포넌트만, 테이블 객체 금지) |

**분리 규율**: 서버 테이블(drizzle 테이블 객체·쿼리 조각)과 클라 테이블(href·라벨·렌더러)을 한 모듈에
합치지 않는다 — 클라 번들 규율(값 import 금지)이 이 경계다. 공통 원천은 schema의 EntityKind enum뿐.

**부속**: EnrichTarget.allPaperIds 의미 변조(R11 — 상한 후 "기준선"으로 재사용)를 `baselinePaperIds`
개명으로 해소(enrich-targets를 손대는 김에 — 컴파일러가 새 소비처를 막게).

**검증**: 전환 자리마다 기존 kind 3종 동작 바이트 불변(기존 테스트) + **"4번째 kind 컴파일 실험"** —
임시 kind를 enum에 추가해 tsc 빨강 자리를 실측·기록하고 제거한다(무력화의 디스패치판). 이 실측
목록이 §6 체크리스트의 "tsc가 잡는 자리" 절이 된다.

## §3 E2 — Pass B 채널 디스크립터 (3중 복제 → 기술자)

**복제 실측**: ingestPassB의 task/concept/benchmark 동형 루프 3벌 · approve 함수 3벌 ·
context-package linked 조회 3쌍 — 같은 계약(coalesce·§5d·재상정 가드·merged 가드)을 각자 복사.

**기술자 형태**(정확한 필드는 플랜에서 — 원칙만 확정):
```ts
type NoteChannel = {
  inboxKind: "note_task_link" | …;      // 카드 kind·payload 형상
  linkTable: PgTable; entityTable: PgTable;  // 동형 스키마(paper_*·엔티티 4열 관례)
  dedup: (proposals, vocab) => …;       // concept=resolveNewConcepts · benchmark=resolveNewBenchmarks(prefixFold false)
                                        // (2026-08-23 정정: task는 실코드 실측상 원래 무게이트 — dedup:null로 표면화, 게이트 신설은 이월)
  createPolicy: { origin: "promoted"|…, label: … };  // 승인 신규 생성 규칙
};
```
**미묘한 차이는 기술자 필드로 표면화한다**(숨은 분기 금지) — 세 채널이 실제로 다른 것(dedup 규칙·
origin 어휘·quotes 의미)이 기술자에 보이면, 채널 +1 = 기술자 1개 + 그 채널의 계약 테스트다.

**검증**: 기존 채널별 테스트는 대표 계약 각 1건을 남기고 공통 루프 테스트로 통합(의식적 갱신 — 갱신
근거 주석). 승인·인입·재상정·거절 의미 전부 바이트 불변.

## §4 E3 — V 라인 범용화 (8항목 실측 목록의 이행)

① **auto 버킷 인입을 계약에 승격** — Verifier에 applyAutoApprove/applyAutoReject 멤버 추가(현
applyBenchmarkAuto* 직결 해소). ② **apply 반환 집계 계약화** — `Promise<unknown>` → 공통
`VerifyOutcome`(outcome 어휘·카드 수 등 러너 집계 재료; 검증기별 확장 필드는 별도 로그 재료로).
③ **VERIFIERS를 팩토리 목록으로 실체화**(deps 주입 가능 — 인스턴스 목록이면 테스트 스텁 불가라는
T5 실측 반영). ④ **runVerify를 목록 루프로 일반화**(T·V 불문 — 벤치마크 구체 조립·타입은 benchmark/
아래로 이사). ⑤ passVTargetLine 라벨을 검증기 kind 접두로. ⑥ countVerifyTargets 전 검증기 합산.
⑦ **요약 키 집합은 불변**(NoteRunSummary 계약 유지 — vCreated류는 현 의미 그대로, 검증기별 키 분리는
둘째 검증기 스펙의 몫으로 명시 이월). ⑧ **예산은 목록 순서대로 소진**(verifyLimit 단일 수 유지 —
목록 순서가 우선순위, 근거 주석).

**이사**: createBenchmarkVerifier·BenchmarkVerifier 타입 → src/verify/benchmark/. local-evidence의
벤치마크 형상(matchReferenceCandidates의 약어 채널·kindForHost)도 benchmark/ 아래로 —
extractFootnoteUrls(표기 창 URL 추출)만 범용 잔류(저자 검증기가 재사용 가능한 유일 조각이라는 판독
반영, 헤더에 명시).

**검증**: 벤치마크 검증기 동작 바이트 불변(기존 tests/verify 58+ 전량) + "둘째 검증기 컴파일 실험"
(빈 스텁 검증기를 목록에 임시 등록 → 러너·집계·로그가 타입만으로 수용하는지 확인 후 제거·기록).

## §5 E4 — 허브 레인 칩 추출

papers/[id]/page.tsx 헤더의 태스크/개념/벤치마크 pill 블록 3벌(개념·벤치마크는 목적지만 다른 완전
동형 실측)을 `EntityLaneChips` 컴포넌트 1개로 — 입력(라벨·항목·href 빌더)만 다르게. 렌더 테스트
(renderToStaticMarkup — 3레인 동형 + 빈 레인 생략 가드 무력화 1건). 4번째 레인 = props 한 벌.

## §6 E5 — "새 kind 체크리스트" (ARCHITECTURE에 절 추가)

E1~E4 완료 후 실측으로 작성: **tsc가 잡는 자리**(§2 컴파일 실험 결과 — 디스패치 테이블들·schema
enum·E2 기술자·E4 props) vs **여전히 수동인 자리**(마이그레이션·paper_X 링크 테이블·페이지 라우트
2개·프롬프트 전용 규칙·시드 경로) — 정직한 이분 목록이 산출물이다.

## §7 진행·검증 전략

- 태스크 순서: E1(K·E 접점) → E2(K) → E3(V) → E4(E 화면) → E5(문서). 각 태스크 = 본체+리뷰 라운드
  (S 사이클 관례). 개발 중 러너 비활성(러너는 체크아웃 브랜치를 돎 — 검증된 처방), 브랜치 `ext-ready`.
- 순수 리팩터의 무력화 대체물: **컴파일 실험**(임시 kind/검증기 추가 → 빨강 자리 실측·기록 → 제거).
  동작 계약은 기존 트립와이어(프롬프트 바이트 불변·승인 의미·V 58+ 등)가 지킨다.
- 통합 검문 4항 준수 — 커널(schema EntityKind) 접촉은 E1 첫 태스크로 분리.

## §8 위험

| 위험 | 완화 |
|---|---|
| 공통화가 kind별 의미 차이를 뭉갬 | 차이는 기술자·테이블 필드로 표면화(숨은 분기 금지) + 채널별 대표 계약 테스트 존치 |
| 클라 번들에 서버 값 유입 | 서버/클라 테이블 분리 규율(§2) — 기존 type-only 관례 |
| 리팩터 중 러너 사고 | 러너 끔 + 전량 스위트가 매 태스크 게이트 |
| 요약 키·수렴 계약 파손 | 키 집합 불변 선언(§4⑦) + 기존 satisfies·트립와이어 |

## §9 범위 밖

저자·기관 검증기·kind 실물(다음 사이클 — 이 스펙은 그 비용을 낮추는 것) · 다형 FK 추가(R10) ·
lens-queries 동결 해제·이중 로드(별도 판단) · 검증기별 요약 키 분리(§4⑦ 명시 이월) · 성장 비용
전환(G — 임계 감시 중).
