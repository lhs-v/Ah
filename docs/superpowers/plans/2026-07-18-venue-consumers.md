# venue 소비자 3종 구현 플랜 (§9 소비자 — 출처 이동 카드·paper_events·수동 확정)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (인라인 실행 — 같은 세션).

**Goal:** venue 정본(07-18d) 위에 사용자 가치 3종을 세운다 — ①"내 관심 논문이 어디서 나오나"의
직답(출처 이동 카드) ②"내 서재에 무슨 일이 있었나"의 알림(paper_events → 홈 소식)
③애매한 venue의 사람 확정(user 소스).

**Why:** ①은 venue 작업의 발주 사유였던 사용자 질문 그 자체("최근 어디서 많이 나오는지").
②는 주간 수확이 조용히 덮어쓰던 변화(게재 전환·급증·순위)를 사용자에게 돌려주는 것 —
R1의 arXiv→Nature 전환이 실증 사례. ③은 §6.5 ③(기계 vs 사람 = source 구분)의 venue 적용
(07-18 사용자 제안 — 자동 사전보다 사람 판단).

**Architecture:** 이벤트는 사실 로그(paper_events 테이블 — 재계산 불가한 관측이라 §6.5 ④ 예외
아님). 방출 지점은 각 수확 경로의 "값이 바뀌는 자리"(applyVenue·harvestPaper·harvest-cwc) —
파생 화면(홈 소식)은 조인만. 카드 데이터는 순수 빌더(insights/venue-shift)로 분리해 테스트.

## 파일

- 스키마: paperEvents(0023 — id·paperId FK cascade·kind·title·detail jsonb·createdAt)
- 신설: src/events/paper-events.ts(방출·임계·최근 조회) · src/insights/venue-shift.ts(순수 빌더)
- 신설: src/app/home/{news-card,venue-shift-card}.tsx · src/app/api/venues/assign/route.ts ·
  src/app/papers/[id]/venue-connect.tsx(클라)
- 수정: venues.ts(user 소스 4·assignVenueByUser·venue_change 방출) · harvest.ts(급증 방출) ·
  harvest-cwc.ts(순위 개선 방출) · home-data.ts·page.tsx(배선) · papers/[id]/page.tsx(연결 액션) ·
  library/page.tsx(?venue= 필터 칩)

## 설계 확정

1. **이벤트 3종**: venue_change(게재 전환·라벨 변화 — oral 승격 포함) / citation_surge
   (Δ≥100 ∨ (Δ≥30 ∧ Δ/prev≥10%) — 주간 재수확 시점 비교) / rank_change(bestRank 개선만).
2. **백필 소음 게이트**: venue_change는 논문 나이 7일+(신규 업로드의 첫 라벨은 뉴스가 아니다 —
   오래된 논문의 전환이 뉴스). 첫 진입(null→값)의 rank/급증도 비방출.
3. **방출은 best-effort 로그** — 실패해도 본 작업(수확)은 계속(try/catch 삼킴).
4. **카드 버킷 동등 비교**: 연도별 스택 = 상위 학회 4 + 미게재(venueId null) + 기타.
   중요도 줄 = load 간선의 피인용측 venue 점유율 상위 4(§9 문언 그대로).
5. **수동 확정**: assignVenueByUser(기존 venueId 선택 ∨ 신규 {shortName·kind} 생성) →
   applyVenue(source 'user'=우선순위 4). 후보 = venueId null ∧ venue 문자열 유의미.
6. **서재 필터**: /library?venue=<slug> — 전량 로드 후 인메모리 필터(기존 패턴)·해제 칩.

## Task 순서 (각각 실패 테스트 → 구현 → green)

1. 스키마 0023 + events 모듈(방출 가드·loadRecentEvents) — PGlite 테스트(나이 게이트·임계).
2. venues.ts user 소스 + assignVenueByUser + venue_change 방출 — 우선순위·방출 테스트.
3. harvest 급증·harvest-cwc 순위 방출 — 기존 테스트 파일 확장.
4. venue-shift 순수 빌더(연도 버킷·헤드라인·중요도 줄) — 픽스처 테스트.
5. UI 배선(홈 카드 2·허브 연결 액션·assign 라우트·서재 필터) — SSR 200 스모크.
6. 전체 스위트·tsc → 커밋 → 4관점 리뷰 → 반영 커밋.
