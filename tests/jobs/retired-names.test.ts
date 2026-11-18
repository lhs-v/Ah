/**
 * 은퇴 이름 트립와이어(실행 구조 리뉴얼 Task 10 · 스펙 §2 은퇴·§9) — 주간 배치(weekly-run·runWeekly)·note_run_policy·
 * evolution 잡·`--stage` CLI·데몬 구 판정 어휘(drain_*)·STAGE_MODES가 src·scripts의 **코드**로 되돌아오지 않게 훑는다.
 * 관례는 tests/notes/stage-names.test.ts다(정규식 한 줄이 계약). 다른 점 하나 — **주석 줄은 세지 않는다**(코디네이터
 * 판정 R41): trim 뒤 `//`·`*`·`/*`로 시작하는 줄(.ps1은 `#`)은 건너뛴다. 역사 주석("구 노트 러너 정책 표를 대체한다")은
 * 되살아남이 아니라 기록이고, 그것까지 막으면 고치는 사람이 뜻을 잃은 주석을 남기게 된다. 되살아남은 언제나 **코드
 * 토큰**(문자열 리터럴·식별자·속성 접근·CLI 인자 문자열·JSX 텍스트)으로 온다.
 * 이후 더해진 은퇴 묶음 4개도 같은 규칙으로 막는다: 09-24 judge 잡(Ollama 인용 판정) · 09-24 LLM 스택 통합(src/llm·
 * LLM_PROVIDER_*·OLLAMA_MODEL — Ollama는 mxbai 임베딩만) · 09-24 앵커 묶음(내 Area — my_areas·task_area_map) ·
 * 09-25 엔티티 지도(행위자 모드·라벨 격자). 09-25 감사 B3가 루트 `.env.example`을 스캔에 넣었다(주석 줄도 센다).
 *
 * 범위 밖(의식적):
 *   · tests/ — 과거 job_runs 행('weekly'·'evolution'·'notes')을 심는 테스트가 정당하게 구 값을 쓴다.
 *   · drizzle/*.sql — 0051 백필이 note_run_policy를 읽고 0052가 DROP한다(마이그레이션은 역사다).
 *   · docs/ — Task 11 소유(ARCHITECTURE §5 배너의 구/신 대응표).
 *   · LEGACY_HOLDERS(src/jobs/ids.ts LEGACY_JOB_NAMES · src/jobs/registry-meta.ts LEGACY_JOB_LABELS · src/jobs/summary.ts 구 잡
 *     요약 규칙) — 과거 행을 읽고 이력 화면에 이름을 붙이려면 값이 남아야 한다(판정 R5·R19). 세 파일에 허용하는 것은 LEGACY 정규식뿐이고 FORBIDDEN은
 *     여기서도 0이다.
 *   · 줄 끝 주석(`코드 // note_run_policy`)은 주석으로 치지 않는다 — 문자열 안의 `//`(URL)와 가를 수 없어서다.
 *     그런 주석은 제 줄로 올린다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";

const ROOTS = ["src", "scripts"];
// 루트의 개별 파일 — 예시 env는 `# KEY=` 주석 줄이 곧 사용자에게 권하는 설정이라 **주석 줄도 센다**(감사 B3 A62).
const ROOT_FILES = [".env.example"];
// .ps1 포함: 스케줄러 등록 스크립트(register-task.ps1)가 note_run_policy·주간 러너를 **코드**(인자·설명 문자열)로 말하던 자리다.
const EXTS = new Set([".ts", ".tsx", ".mts", ".mjs", ".ps1"]);

// skeleton 금지어 + 이 태스크가 지운 상수 셋(JOB_INTERVAL_DAYS·RUNNER_GUARD_DAYS·runnerShouldSkip — 간격 표 두 벌과
// 주간 가드가 되살아나는 경로) + 수정 라운드 1 m3에서 소비처 0으로 지운 둘(countBacklog — 잡 hasWork의
// countPaperQueue가 대신 · readProviderFlags — 데몬 인자는 src/jobs/loop.ts parseRunnerArgs) + 최종 리뷰 M3에서 소비처 0으로 지운
// 구 기록·검증 경로(recordRun·BlockedSignal·runFailureStreak·lastOkRunOf·lastOkOf·JudgeRunSummary — 쓰기·백오프 입력은
// src/jobs/run-record.ts·state.ts 한 벌 · decideAfterFailure — asLimitError 한 벌 · runVerify·countVerifyTargets·passVDoneLine·
// RunVerifyDeps(→ VerifierDepsOverrides) — 검증은 잡 러너 src/jobs/runners/verify.ts. 재리뷰 N6이 뒤 여섯을 더했다). `--stage\b`는 stage-names.test.ts의 옛 단계 인자 정규식과 같은 이유로 앞에 \b를
// 걸지 않는다(`-`는 단어 문자가 아니다). 그 옛 인자 이름은 여기 적지 않는다 — stage-names는 tests/까지 주석째 훑는다.
// 앵커 묶음 T9가 더한 9개 — 내 Area 층(my_areas·task_area_map 표 · 시드 · 노드 칸 이름). 소속은 anchors + 읽기 시 계산(src/anchors/load.ts)이다.
// 엔티티 지도 T9가 더한 3개 — 행위자 모드(actorLayout 배치 · actorPos · actorOrgGroups 조직 hull/번들). 대체는 src/entity-map/*·entity-map-client.
// 09-25 감사 B1이 더한 4개 — 레인 색 표(view3 laneHue·LANE_HUE, 지도 소비 0) · 브루트포스 유사 논문(topKSimilar, 호출 0) ·
// 도착 라운지 준비도 모듈(src/onboarding/readiness.ts, 여정 큐가 흡수 — B3에서 토큰을 `onboarding/readiness|paperReadiness`로
// 좁혔다: 맨 `readiness`는 일반어라 오탐 위험).
// 09-25 감사 B3가 더한 13개 — LLM 스택 통합의 죽은 env 키(LLM_PROVIDER_WIKI·MILESTONE·OLLAMA_MODEL(\b라 OLLAMA_EMBED_MODEL과
// 안 겹친다)·CLAUDE_MODEL) · 내 Area 표의 snake_case(raw SQL — my_areas·task_area_map) · 주간 스케줄러 작업 이름(Ah-WeeklyRunner) ·
// 엔티티 지도 라벨 격자(LABEL_GRID_PX·labelSet) · Area 이름 다듬기 요청 키(refineName) · suggest(정리) 여정 단계(SuggestCard·
// JOURNEY_SUGGEST_KINDS·pendingSuggestionCount — stage-names의 gone은 파일만 막는다) · Ollama 텍스트 생성 경로(api/generate).
// 09-25 감사 B4(A13)가 더한 1개 — graph3-client 개념 버블(wiki 개념 hull)의 소속 좌표 맵(conceptMembers). 서버가 concept 노드를
// 낸 적이 없어 상시 무동작이던 블록이고, G2Node.kind·G2Link.type의 "concept"은 타입에서 지워 tsc가 막는다.
// (그때 conceptLayout은 넣지 않았다 — 개념 모드가 쓰던 살아 있는 함수였다. 2026-11-18 지도 보기 구조가 개념 탭째 걷어 아래 FORBIDDEN_MAP_VIEWS로 막는다.)
// 같은 블록의 conceptTitle도 넣지 않는다 — 개념 페이지 쪽에서 자연스럽게 쓸 일반 이름이라 오탐 위험.
// 09-25 감사 B6(이월 2)가 더한 1개 — localeCompare(결정론 규약: 문자열 정렬은 @/lib/cmp cmpStr 한 벌. 로케일 순은 실행
// 환경마다 좌표·저장 기준선·LLM 프롬프트 순서를 바꾼다 — 화면 전용 목록도 예외 없음. 테스트 파일은 범위 밖).
// 2026-10-02 홈 재설계(스포트라이트) T12가 더한 15개 — 관측 배너(ObservationBanner·loadBannerData)·도착 격자(buildArrivalGrid·
// GRID_WEEKS·GRID_CELL·GRID_CELL_GAP·GRID_CELL_RADIUS·BANNER_MAX_LINES)·오늘의 관측 피드(TodayFeed·loadFeedItems·mergeFeed·
// noteFirstSentence·FEED_MAX — 상한은 src/spotlight/select DECK_MAX)·회고 인용(RevisitQuote)·배너 건수(countRecentEvents —
// kind를 거르지 않아 absorbed_duplicate가 섞이던 셈, 스펙 §1). 자리는 스포트라이트·서재 소식, 회고는 "내 기록" 카드 종류다.
// todaySeed·hashSeed·dayKey는 넣지 않는다 — 다른 모듈이 같은 일반 이름을 정당하게 쓸 수 있다(src/jobs/rate-window.ts dayKey).
// 2026-10-02 스포트라이트 최종 리뷰가 더한 3개 — 따로 고르던 목록(buildFeed·loadFeed)과 그 점수(feedScore). 목록 = 지금 도는
// 덱(SP9)이라 무대가 덱 하나로 카드와 목록을 둘 다 그린다.
// 2026-10-02 스포트라이트 다듬기(사용자 피드백)가 더한 5개 — 카드 진행 막대(PROGRESS_H·PROGRESS_ALPHA·progressOf — "시간 막대는
// 재촉하는 느낌")와 멈춤/재생 버튼(startsPlaying·onTogglePlay — "호버하면 멈춘다"). 자동 전환 여부는 환경 판정 autoRotates 하나다.
// 2026-10-04 이월 정리가 더한 2개 — 흡수된 기관 화면 갈래(MERGED_BLOCKED_TEXT — 갱신 상태기의 흡수 차단 문구) · 커버리지
// achievableDaysFor(→ coverageCycle — 예산 탓·주기 탓을 함께 낸다). 흡수된 기관 페이지는 흡수처로 redirect한다. API 409의
// MERGED_BLOCKED_ERROR는 살아 있다(이름이 달라 겹치지 않는다).
// 2026-10-04 인박스 태스크 1이 더한 4개 — 구 운영 대기열 카운트(loadOpsQueueCounts·OpsQueueCounts·opsBadgeTotal — 인용·여정·
// 출처·개념 넷만 세고 뱃지는 출처를 뺐다)와 홈 판단 대기의 행 표(PENDING_ROWS). 대체는 src/inbox/counts.ts(loadInboxCounts·
// inboxTotal — 여섯 흐름 한 벌)와 src/inbox/streams.ts(STREAM_KEYS·STREAM_META).
// 2026-10-04 인박스 태스크 2가 더한 3개 — 구 /reconcile 화면(ReconcilePage)과 그 두 카드(IdentityCard·NatureCard). 근거 표시부는
// src/app/inbox/citation-card.tsx(IdentityEvidence·ImportanceEvidence)로 옮겼고 /reconcile은 /inbox?stream=citation으로 redirect한다.
// 2026-10-04 인박스 태스크 4가 더한 4개 — 구 /venues/confirm 덱(VenueConfirmPage·DeckView·ConfirmCard)과 그 GET API(api/venues/confirm).
// 근거·확인 단계는 src/app/inbox/venue-card.tsx로 옮겼고(집합은 src/inbox/load-venue.ts — 덱 로더 그대로) /venues/confirm은
// /inbox?stream=venue로 redirect한다.
// 같은 태스크가 더한 10개 — 구 /inbox 여정 큐(JourneyQueueClient)의 목록·한 편 모드 판정(resolveJourneyView·focusedPaperId·
// reconcileDoneIds·nextFocusAfterDone)과 덱 공용 키(useDeckKeys·useJourneyKeys·runDeckKey·journeyKeyAction·primaryActionRef).
// 수집 복구는 무대 카드(src/app/inbox/repair-card.tsx · 로더 src/inbox/load-repair.ts)가, 키는 무대(inbox-stage-logic)가 대신한다.
// 2026-10-04 인박스 태스크 5가 더한 2개 — 구 /concepts/proposals 화면(ConceptProposalsPage)과 그 목록(CurateProposals). 카드는
// src/app/inbox/concept-card.tsx(로더 src/inbox/load-concept.ts)가, [지금 큐레이션]은 잡 표 curate 행 [지금 실행]이 대신하고
// /concepts/proposals는 /inbox?stream=concept으로 redirect한다.
// 2026-10-04 인박스 태스크 6이 더한 7개 — 운영 덱 순환("다음 대기열 →": nextQueueTarget·QUEUE_DECKS·QueueDeck)과 그 빈 상태 링크
// (OpsNextQueue·OpsNextQueueView)·수 API(api/ops/queue), 무대의 임시 안내 모드(StageMode·keyAllowed — 여섯 흐름이 모두 카드다).
// 흐름 사이 이동은 인박스 레일(src/app/inbox/inbox-rail.tsx)과 h/l 키가 대신한다.
// 2026-10-04 인박스 단순화(써 본 뒤 사용자 결정)가 더한 4개 — 건너뛴 카드를 제 구간 끝으로 보내던 순서 상태(skipToBack·
// cursorAfterSkip·skipCurrent)와 이전 전용 전이(stepPrev). 다음/이전은 순서를 바꾸지 않고 커서만 옮긴다(inbox-stage-logic moveCard).
// 같은 결정이 더한 5개 — 판정 단축키와 키 안내(allowsAct — Enter 확정 가드 · lastUndoable — u 키 대상 · neighborStream — h/l 흐름
// 이동 · CODE_LETTER — 한글 IME 물리 키 표 · KeyHint — 키 안내 줄). 판정은 클릭, 되돌리기는 최근 결정 줄 버튼, 흐름 이동은 레일,
// 키는 ←/→ 카드 넘기기뿐이다. 키 표시 부품 Kbd는 넣지 않는다 — 다른 화면이 정당하게 쓸 일반 이름이라 오탐 위험.
// 2026-10-04 LLM 인용 확인(verify.citation — 인박스 스펙 §7)이 더한 1개 — 인용 사람 대기 상수(CITATION_AWAITING_USER = status 'pending').
// 대기 술어가 잡 켜짐에 따라 갈려 함수 citationAwaitingUser(jobOn)(src/citations/awaiting.ts — 켜짐은 loadCitationJobOn)가 대신한다.
// 상수가 되살아나면 LLM 차례인 쌍까지 사람 대기로 세는 옛 셈이 돌아온다.
// 2026-10-04 LLM 검증 잡 재리뷰가 더한 1개 — 출처 검증의 저장소 판정(isRepositoryVenue). 코드 저장소·논문 색인·SNS·블로그까지 넓혀
// isNonVenueSource(src/verify/venue/parse.ts)가 대신한다 — 옛 이름이 돌아오면 프리프린트만 거르는 좁은 판정이 함께 돌아온다.
// 2026-10-07 읽을 거리 2차(사용자 결정 4)가 더한 5개 — 벤치마크 대결 종류(bench_contrast — 수집기 benchContrast·리더보드 slug 정규화 benchSlug·
// 1차 핵심 주장의 문장·인용 clip 상한 CLAIM_MAX_CHARS·CLAIM_QUOTE_MAX_CHARS, 첫 문장 뽑기 leadSentence). "A vs B" 글로는 비교가 안 와닿는다 —
// 옛 active 행은 잡 회차가 닫는다(store.expireUnknownKinds). 핵심 주장은 리드 요약 전체(md)라 clip·첫 문장이 없다.
// 2026-10-20 /review(기억 회수) 은퇴가 더한 2개 — 그 화면의 피드 로더(loadReviewFeed)와 정렬(sortReviewItems). 하이라이트 회수는 홈
// 스포트라이트 "하이라이트 회수" 카드가, 논문 페이지 "다음 행동"의 회수 단계는 같은 페이지 하이라이트 탭(revealHighlights 브리지)이 대신한다.
// 2026-10-23 지도 UX 정식이 더한 6개 + 문구 1 — "내 시간" 슬라이더와 늦게 들어온 별 숨김(hiddenAfter·lensSel — 사용자 D1 "숨김은 혼란만 준다";
// 자리는 질문 목록·관측 기록 순회·별자리, src/graph/tour.ts·constellation.ts) · 연출 시안 플래그(FxFlags·FX_FINAL — 연출은 하나로 늘 켜짐,
// 수치 정본 src/graph/fx-scale.ts) · 직선 카메라 시간(CAMERA_LEGACY_MS — 호 이동 LONG) · 리플레이 캡션 따로 줄(setReplayCaption — 관측 기록 줄이
// 대신). 화면 문구 "내 시간 슬라이더"(따옴표 변형 포함)도 코드·JSX에서 막는다(주석 줄은 기록이라 봐준다).
// 2026-10-23 혜성 2묶음이 더한 3개 — 지도 혜성 점수의 출처 칸(trendingSource — gh 스타/시간 → CWC trending 폴백)과 그 두 갈래(ghVelocityByKey·
// cwcTrending). 혜성은 속도 둘(G2Node.citationVelocity = 별 혜성 · starVelocity = 위성 꼬리, src/graph/citation-velocity.ts)이 대신한다.
// G2Node.trendingScore 칸도 은퇴했지만 이름은 papers·paper_repos의 CWC 열(trending_score)이 여전히 쓰므로 여기 적지 않는다 — 칸이 없다는 계약은
// tests/graph/query2.test.ts가 핀한다.
// 2026-10-23 별 빛 정식(시안 `?stars=light` → 기본)이 더한 것 — 별 = 점광원(src/app/graph/star-render.ts)이 되며 걷은 도형 별의 갈래:
// 페이지 플래그(lightStars · searchParams.stars) · 잇기 변형(searchParams.lines · lineStyle · ConstellationLines · constellationLinesOf ·
// constellationStrokes · catmullRom · polylineLength · polylinePrefix · cutAtStars · inflatedHull · CONSTELLATION_CURVE_* · CONSTELLATION_HULL_*) ·
// 별자리 밝기 정규화·빛나는 2패스(constellationStyle · CONSTELLATION_GLOW_*) · 후광 스프라이트(haloSprite · HALO_SPRITE_PX · HALO_RADIUS ·
// HALO_ALPHA_BASE · HALO_ALPHA_BRIGHT · HALO_BRIGHT_BOOST · HALO_CONSTELLATION_MIN) · 구 빛살 스프라이트(spikeSprite · spikeLenMul · SPIKE_LEN_* ·
// SPIKE_WIDTH · SPIKE_ALPHA · SPIKE_BLOOM_* · SPIKE_SPRITE_PX — LIGHT_SPIKE_*가 대신) · 구 코마 원(COMET_COMA_* — LIGHT_COMA_*가 대신) ·
// 혜성 띠 스프라이트(cometSprites · COMET_SPRITE_* · COMET_ION_WIDTH · COMET_DUST_TAIL_WIDTH·_ALPHA·_LEN · COMET_DUST_MIN — 꼬리 번짐 LIGHT_COMET_*) ·
// 시안 성운 보강(LIGHT_NEBULA_* — 값은 NEBULA_*로) · 공유 궤도(satOrbit — 종류별 띠 satLaneOrbits).
// `\b`는 `_`를 단어 문자로 보므로 LIGHT_SPIKE_ALPHA·COMET_DUST_N_MIN 같은 살아 있는 이름은 걸리지 않는다.
// 2026-10-23 혜성 v3 정식(시안 `?comet=v3` 1~4차 → 기본)이 더한 것 — 페이지 플래그(cometV3 · searchParams.comet) · 시안 이름(COMET3_* · SAT3_* ·
// drawComet3 · createComet3Sprites · Comet3Sprites · Comet3Params · comet3Sprites — 정식 이름 COMET_* · SAT_TAIL_WAKE_*·SAT_TAIL_KNOT_* ·
// drawCometTail · createCometSprites) · 구 혜성 경로(활꼴 LIGHT_BOW_* · 먼지 꼬리 번짐 LIGHT_COMET_SMEAR_DUST_* · LIGHT_COMET_ION_ALPHA_MUL ·
// 먼지 입자 LIGHT_COMET_DUST_WIDTH·LIGHT_COMET_DUST_MIN·COMET_DUST_SPEED·COMET_DUST_CAP·COMET_DUST_SPREAD·dustBudget · 두 꼬리 벌어짐
// COMET_DUST_TAIL_SPLIT_DEG·COMET_TAIL_BEND) · 구 위성 꼬리 띠(createSatTailSprite · satTailSprite · SAT_TAIL_SPRITE_* · SAT_TAIL_ALPHA · SAT_TAIL_WIDTH).
// searchParams.comets(`?comets=demo` 시연)는 살아 있다 — `comet\b`라 걸리지 않는다.
// 지도 UX R27이 걷은 L0 Area 번들 — 앵커 쌍 강줄기(bundleGroups, 줌<0.5 띠). 어느 별에도 닿지 않아 감상만 가렸다.
const FORBIDDEN_L0_BUNDLE = /\bbundleGroups\b/g;
// 2026-11-18 지도 보기 구조(사용자 결정 S1 — 배치 2개 계보·출처 + 찾기 + 겹쳐 보기)가 걷은 군집·개념 탭: 배치 함수(clusterLayout · conceptLayout ·
// anchorPoleLayout · anchorClusterPayload) · 개념 허브(conceptHubsFromNodes · CONCEPT_HUB_R · CONCEPT_RING_R) · 군집 상수·타입(CLUSTER_R_MAX · CLUSTER_TAU ·
// RESIDUAL_RADIUS · ClusterPole) · 군집 API(api/graph/cluster) · 옛 탭 설명(PEOPLE_MODE_DESCRIPTION) · 화면 말 "지도에서 개념 모드".
// 군집만의 정보(두 앵커 사이 · 잔여 구성)는 별 카드 한 줄(anchors/load.ts fitOf)과 앵커 관리(anchors/review.ts)가, 개념은 ?concept= 찾기가 맡는다.
const FORBIDDEN_MAP_VIEWS =
  /\b(clusterLayout|conceptLayout|anchorPoleLayout|anchorClusterPayload|conceptHubsFromNodes|CONCEPT_HUB_R|CONCEPT_RING_R|CLUSTER_R_MAX|CLUSTER_TAU|RESIDUAL_RADIUS|ClusterPole|PEOPLE_MODE_DESCRIPTION)\b|api\/graph\/cluster|지도에서 개념 모드/g;
// 2026-11-18 출처 은하수(지도 UX §13 · 사용자 결정 안 ①·②)가 걷은 옛 출처 배치 — 직선 시간 × 연 bin 배치(venueLayout)와 그 곡선(venueStreamEdgeYAt →
// venue-sky streamEdgeYAt로 옮김) · 별 x 소분산(VENUE_STAR_XJITTER — 지금은 달 칸 가운데 80%) · 미상 존 상수(VENUE_UNDATED_X · VENUE_UNDATED_BIN) ·
// 클라 이중 구현(venueGeom · venueTimeRange — 배치와 렌더가 venueSky 한 벌) · 시간 눈금 drawVenueTicks(→ drawVenueAxis) · 라벨 페이드 ref.
const FORBIDDEN_VENUE_V7 =
  /\b(venueLayout|venueStreamEdgeYAt|VENUE_STAR_XJITTER|VENUE_UNDATED_X|VENUE_UNDATED_BIN|venueGeom|venueTimeRange|drawVenueTicks|venueLabelFadeRef)\b/g;
const FORBIDDEN_COMET_V3 =
  /\b(cometV3|COMET3_\w+|SAT3_\w+|drawComet3|createComet3Sprites|Comet3Sprites|Comet3Params|comet3Sprites|LIGHT_BOW_\w+|LIGHT_COMET_SMEAR_DUST_\w+|LIGHT_COMET_ION_ALPHA_MUL|LIGHT_COMET_DUST_WIDTH|LIGHT_COMET_DUST_MIN|COMET_DUST_SPEED|COMET_DUST_CAP|COMET_DUST_SPREAD|dustBudget|COMET_DUST_TAIL_SPLIT_DEG|COMET_TAIL_BEND|createSatTailSprite|satTailSprite|SAT_TAIL_SPRITE_W|SAT_TAIL_SPRITE_H|SAT_TAIL_ALPHA|SAT_TAIL_WIDTH)\b|searchParams\.comet\b/g;
const FORBIDDEN_STARS_LIGHT =
  /\b(lightStars|lineStyle|ConstellationLines|constellationLinesOf|constellationStrokes|catmullRom|polylineLength|polylinePrefix|cutAtStars|inflatedHull|CONSTELLATION_CURVE_TENSION|CONSTELLATION_CURVE_SEGS|CONSTELLATION_HULL_FILL_ALPHA|CONSTELLATION_HULL_EDGE_ALPHA|CONSTELLATION_HULL_EDGE_W|constellationStyle|CONSTELLATION_GLOW_W_MUL|CONSTELLATION_GLOW_ALPHA_MUL|haloSprite|HALO_SPRITE_PX|HALO_RADIUS|HALO_ALPHA_BASE|HALO_ALPHA_BRIGHT|HALO_BRIGHT_BOOST|HALO_CONSTELLATION_MIN|spikeSprite|spikeLenMul|SPIKE_LEN_LONG|SPIKE_LEN_SHORT|SPIKE_WIDTH|SPIKE_ALPHA|SPIKE_BLOOM_RADIUS|SPIKE_BLOOM_ALPHA|SPIKE_SPRITE_PX|COMET_COMA_CORE|COMET_COMA_ALPHA|COMET_COMA_HALO|cometSprites|COMET_SPRITE_W|COMET_SPRITE_H|COMET_SPRITE_BAND|COMET_SPRITE_BLUR_PX|COMET_ION_WIDTH|COMET_DUST_TAIL_WIDTH|COMET_DUST_TAIL_ALPHA|COMET_DUST_TAIL_LEN|COMET_DUST_MIN|LIGHT_NEBULA_ALPHA_MAX|LIGHT_NEBULA_SIGMA_FRAC|LIGHT_NEBULA_STAGE_ALPHA|satOrbit)\b|searchParams\.(stars|lines)\b/g;
const FORBIDDEN =
  /\b(note_run_policy|noteRunPolicy|runNowRequested|runWeekly|drain_notes|drain_batch|drain_curate|STAGE_MODES|JOB_INTERVAL_DAYS|RUNNER_GUARD_DAYS|runnerShouldSkip|countBacklog|readProviderFlags|recordRun|BlockedSignal|runVerify|countVerifyTargets|passVDoneLine|runFailureStreak|lastOkRunOf|lastOkOf|JudgeRunSummary|decideAfterFailure|RunVerifyDeps|createJudgeRunners|judgeBatch|countJudgeCandidates|JUDGE_MODEL|JUDGE_BATCH_LIMIT|JUDGE_APPLY_CONFIDENCE|verdictApplies|OLLAMA_PROBE_TTL_MS|getProvider|ollamaProvider|ollamaAvailable|claudeProvider|refineAreaName|generateInsight|LLM_PROVIDER_QA|LLM_PROVIDER_EXPLAIN|ANTHROPIC_API_KEY|myAreas|taskAreaMap|seedMyAreas|paperMyArea|MY_AREA_SEED|seedRuleArea|myAreaName|myAreaHue|myAreaSlug|actorLayout|actorOrgGroups|actorPos|laneHue|LANE_HUE|topKSimilar|onboarding\/readiness|paperReadiness|LLM_PROVIDER_WIKI|LLM_PROVIDER_MILESTONE|OLLAMA_MODEL|CLAUDE_MODEL|my_areas|task_area_map|Ah-WeeklyRunner|LABEL_GRID_PX|labelSet|refineName|SuggestCard|JOURNEY_SUGGEST_KINDS|pendingSuggestionCount|api\/generate|conceptMembers|localeCompare|ObservationBanner|loadBannerData|TodayFeed|loadFeedItems|mergeFeed|noteFirstSentence|RevisitQuote|buildArrivalGrid|countRecentEvents|FEED_MAX|BANNER_MAX_LINES|GRID_WEEKS|GRID_CELL|GRID_CELL_GAP|GRID_CELL_RADIUS|buildFeed|loadFeed|feedScore|PROGRESS_H|PROGRESS_ALPHA|progressOf|startsPlaying|onTogglePlay|MERGED_BLOCKED_TEXT|achievableDaysFor|loadOpsQueueCounts|OpsQueueCounts|opsBadgeTotal|PENDING_ROWS|ReconcilePage|IdentityCard|NatureCard|VenueConfirmPage|DeckView|ConfirmCard|api\/venues\/confirm|JourneyQueueClient|resolveJourneyView|focusedPaperId|reconcileDoneIds|nextFocusAfterDone|useDeckKeys|useJourneyKeys|runDeckKey|journeyKeyAction|primaryActionRef|ConceptProposalsPage|CurateProposals|nextQueueTarget|QUEUE_DECKS|QueueDeck|OpsNextQueue|OpsNextQueueView|api\/ops\/queue|StageMode|keyAllowed|skipToBack|cursorAfterSkip|skipCurrent|stepPrev|allowsAct|lastUndoable|neighborStream|CODE_LETTER|KeyHint|CITATION_AWAITING_USER|isRepositoryVenue|bench_contrast|benchContrast|benchSlug|CLAIM_MAX_CHARS|CLAIM_QUOTE_MAX_CHARS|leadSentence|loadReviewFeed|sortReviewItems|hiddenAfter|lensSel|FxFlags|FX_FINAL|CAMERA_LEGACY_MS|setReplayCaption|trendingSource|ghVelocityByKey|cwcTrending)\b|weekly-run|ops:weekly|--stage\b|llm-judge|@\/llm\/|내 시간'? 슬라이더/g;

// 은퇴한 잡 이름의 **값** — 문자열 리터럴 · 객체 키 · `.evolution` 접근 · 화면 라벨. judge(09-24 은퇴)는 감사 B3가 더했다 —
// `jobName("judge")`는 JobRunName이 legacy를 허용해 tsc가 못 막는다.
const LEGACY = /(["'])(evolution|weekly|judge)\1|\b(evolution|weekly|judge)\??\s*:|\.evolution\b|진화 제안/g;
// summary.ts — 구 judge 행 요약(LEGACY_JUDGE·legacyJudgeHead)을 붙이려면 값 "judge"로 갈라야 한다(과거 이력 판독이 본업).
const LEGACY_HOLDERS = new Set([
  path.join("src", "jobs", "ids.ts"), path.join("src", "jobs", "registry-meta.ts"), path.join("src", "jobs", "summary.ts"),
]);
// 잡 이름이 아닌 "weekly" — 추천 묶음의 트리거 어휘(2026-10-21 추천 스펙 §3 `trigger weekly|consumed|topic|manual`). 이 파일들에서는
// "weekly" 값만 봐준다(evolution·judge는 여전히 센다): 어휘 정본 vocab.ts와 그 값을 쓰는 러너 하나.
const TRIGGER_WEEKLY_HOLDERS = [path.join("src", "recommend", "vocab.ts"), path.join("src", "jobs", "runners", "recommend.ts")];
const isTriggerWeekly = (hit: string) =>
  TRIGGER_WEEKLY_HOLDERS.some((f) => hit.startsWith(`${f}:`)) && /weekly/.test(hit.slice(hit.lastIndexOf(": ") + 2)) && !/evolution|judge/.test(hit.slice(hit.lastIndexOf(": ") + 2));

// 주석 줄(판정 R41). `*`는 JSDoc 본문 줄. TS의 `#`는 private 필드라 .ps1에서만 주석으로 본다.
const COMMENT_START = /^\s*(\/\/|\/\*|\*)/;
const PS1_COMMENT_START = /^\s*#/;
function isCommentLine(rel: string, line: string): boolean {
  if (ROOT_FILES.includes(rel)) return false; // 예시 env의 `# KEY=`는 권하는 설정이라 센다(위 ROOT_FILES)
  return COMMENT_START.test(line) || (rel.endsWith(".ps1") && PS1_COMMENT_START.test(line));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

function scan(re: RegExp, skip: (rel: string) => boolean): string[] {
  const root = process.cwd();
  const hits: string[] = [];
  const files = [...ROOTS.flatMap((r) => walk(path.join(root, r))).map((p) => path.relative(root, p)), ...ROOT_FILES];
  for (const rel of files) {
    if (skip(rel)) continue;
    fs.readFileSync(path.join(root, rel), "utf8").split("\n").forEach((line, i) => {
      if (isCommentLine(rel, line)) return;
      for (const m of line.matchAll(re)) hits.push(`${rel}:${i + 1}: ${m[0]}`);
    });
  }
  return hits;
}

describe("은퇴 이름 트립와이어(실행 구조 리뉴얼)", () => {
  it("주석 줄 판정(R41) — 주석은 건너뛰고 코드 토큰은 센다", () => {
    expect(isCommentLine("src/a.ts", "  // note_run_policy(위)를 대체한다")).toBe(true);
    expect(isCommentLine("src/a.ts", " * 구 runNowRequested 플래그")).toBe(true);
    expect(isCommentLine("src/a.ts", "/** JOB_INTERVAL_DAYS 파생 */")).toBe(true);
    expect(isCommentLine("scripts/x.ps1", "# note_run_policy가 결정")).toBe(true);
    expect(isCommentLine("src/a.ts", '  runNowRequested: boolean("run_now_requested"), // 웹 "지금 실행"')).toBe(false);
    expect(isCommentLine("src/a.ts", '  hint: "npm run notes:run -- --stage suggest",')).toBe(false);
    expect(isCommentLine("scripts/x.ps1", '  $Argument = "run ops:weekly"')).toBe(false);
  });

  it("src·scripts의 코드에 은퇴 이름이 0건", () => {
    expect(scan(FORBIDDEN, () => false)).toEqual([]);
  });

  it("별 빛 정식 — 도형 별·잇기 변형·후광/띠 스프라이트·?stars=·?lines=가 코드로 되돌아오지 않는다", () => {
    expect(scan(FORBIDDEN_STARS_LIGHT, () => false)).toEqual([]);
  });

  it("혜성 v3 정식 — ?comet=·시안 이름(COMET3_·SAT3_)·활꼴·먼지 꼬리·먼지 입자·위성 꼬리 띠가 코드로 되돌아오지 않는다", () => {
    expect(scan(FORBIDDEN_COMET_V3, () => false)).toEqual([]);
  });

  it("지도 UX R27 — 앵커 쌍 강줄기(L0 Area 번들)가 코드로 되돌아오지 않는다", () => {
    expect(scan(FORBIDDEN_L0_BUNDLE, () => false)).toEqual([]);
  });

  it("지도 보기 구조(2026-11-18) — 군집·개념 탭의 배치·허브·상수·API가 코드로 되돌아오지 않는다", () => {
    expect(scan(FORBIDDEN_MAP_VIEWS, () => false)).toEqual([]);
  });

  it("출처 은하수(2026-11-18 §13) — 옛 출처 배치(직선 시간 × 연 bin · 이중 구현)가 코드로 되돌아오지 않는다", () => {
    expect(scan(FORBIDDEN_VENUE_V7, () => false)).toEqual([]);
  });

  it("은퇴 잡 이름의 값(evolution·weekly)은 LEGACY_HOLDERS 밖 코드에서 0건", () => {
    expect(scan(LEGACY, (rel) => LEGACY_HOLDERS.has(rel)).filter((h) => !isTriggerWeekly(h))).toEqual([]);
  });

  // 삭제 계약 — 이름 정리가 아니라 파일 자체가 사라졌다(stage-names.test.ts `gone`과 같은 관례).
  // src/notes/daemon-startup.ts·그 테스트는 목록에 없다 — Task 7이 재작성해 존치한다(판정 R31).
  it("구 파일이 되살아나지 않는다", () => {
    const gone = [
      "scripts/weekly-run.ts",
      "src/ops/weekly-steps.ts", "src/ops/weekly-handler.ts", "src/ops/run-weekly.ts",
      "src/app/status/note-policy.tsx", "src/app/status/run-controls.tsx",
      "src/app/api/notes/policy/route.ts", "src/app/api/notes/policy/logic.ts",
      "src/app/api/notes/curate-now/route.ts", "src/app/api/ops/run/route.ts",
      "src/notes/run-policy.ts", "src/notes/policy-store.ts", "src/notes/policy-client.ts", "src/notes/run-opts.ts",
      "src/notes/stage-mode.ts", "src/notes/drain-notes.ts", "src/notes/note-runner-loop.ts",
      "src/notes/run-budget.ts", "tests/notes/run-budget.test.ts", // 수정 라운드 1 m3 — readFlag의 유일한 소비처(readProviderFlags)가 죽어 파일째 은퇴
      // 2026-09-24 judge 잡 은퇴 — Ollama 인용 판정(qwen3:14b) 러너·모듈·테스트. 회색지대는 nominal로 두고 /reconcile에서 사람이 올린다.
      "src/jobs/runners/judge.ts", "src/citations/llm-judge.ts", "tests/jobs/runners/judge.test.ts", "tests/citations/llm-judge.test.ts",
      // 2026-09-24 LLM 스택 통합 — 옛 src/llm/*(API 키 claude·Ollama 텍스트·task 라우팅·insight)와 Area 이름 다듬기 갈래. 텍스트 생성은
      // 정책 표의 claude/codex CLI(src/jobs/llm-exec.ts 공용)뿐이고 Ollama는 mxbai 임베딩(src/embeddings/model.ts)만 남는다.
      "src/llm/index.ts", "src/llm/claude.ts", "src/llm/ollama.ts", "src/llm/insight.ts", "src/llm/types.ts",
      "src/app/api/classify/refine-name.ts", "tests/llm/providers.test.ts", "tests/llm/insight.test.ts", "tests/api/refine-name.test.ts",
      "tests/verify/run-verify-list.test.ts", // 최종 리뷰 M3 — 구 V 큐 목록 루프(runVerify) 전용 테스트. 남은 계약은 tests/jobs/runners/verify.test.ts로 이사
      "tests/ops/weekly-steps.test.ts", "tests/ops/weekly-handler.test.ts", "tests/ops/run-weekly.test.ts",
      "tests/notes/run-policy.test.ts", "tests/notes/policy-store.test.ts", "tests/notes/policy-client.test.ts",
      "tests/notes/run-opts.test.ts", "tests/notes/stage-mode.test.ts", "tests/notes/drain-notes.test.ts",
      "tests/notes/note-runner-loop.test.ts",
      "tests/api/curate-now.test.ts", "tests/api/notes-policy-run-now.test.ts", "tests/api/notes-policy-validate.test.ts",
      "tests/home/note-policy-options.test.ts", "tests/home/note-policy-paused-render.test.tsx",
      // 2026-09-24 앵커 묶음 — 내 Area 층(시드 8종·팔레트 사본·seedRuleArea·paperMyArea)과 /api/classify {seed} 갈래. 팔레트는 src/anchors/palette.ts.
      "src/classify/my-areas.ts", "tests/classify/my-areas.test.ts", "tests/api/classify-seed-route.test.ts",
      // 2026-09-25 감사 B1 — 끝난 일회성·위험 스크립트(refetch-references는 재실행 시 source='pdf' 참고문헌 손실)와 고아 모듈.
      "scripts/backfill-pubdate.mts", "scripts/bench-capabilities.mjs", "scripts/bench-longctx.mjs", "scripts/fix-gemini-metadata.mjs",
      "scripts/probe-dock-ghost.mjs", "scripts/shot-palette.mjs", "scripts/shot-tabs.mjs", "scripts/shot-batch.mjs", "scripts/s2-probe.mjs",
      "scripts/backfill-pending-concepts.ts", "scripts/refetch-references.mjs",
      "scripts/backfill-link-quotes.ts", "src/corpus/backfill-link-quotes.ts", "tests/corpus/backfill-link-quotes.test.ts",
      "src/types/d3-force-3d.d.ts", "src/onboarding/readiness.ts", "tests/onboarding/readiness.test.ts",
      "src/graph/lanes.ts", "tests/graph/lanes.test.ts",
      "src/graph/venue-lanes.test.ts", // 이사(tests/graph/venue-lanes.test.ts) — 테스트는 src 밖에만 둔다
      // 2026-10-02 홈 재설계(스포트라이트) T12 — 관측 배너·도착 격자·오늘의 관측 피드·회고 인용. 자리는 스포트라이트·서재 소식이,
      // 회고 인용은 "내 기록" 카드 종류(src/spotlight/collectors/mine.ts)가 대신한다.
      "src/app/home/observation-banner.tsx", "src/app/home/banner-data.ts", "src/app/home/arrival-grid.ts",
      "src/app/home/today-feed.tsx", "src/app/home/revisit-quote.tsx",
      "tests/home/observation-banner-render.test.tsx", "tests/home/banner-data.test.ts", "tests/home/arrival-grid.test.ts",
      "tests/home/today-feed.test.tsx",
      // 2026-10-04 인박스 태스크 4 — 구 출처 확정 덱의 GET API(소비처였던 덱 화면이 redirect가 됐다)와 확인 단계 키(인박스로 이사).
      "src/app/api/venues/confirm/route.ts", "src/app/venues/confirm/confirm-keys.ts",
      // 같은 태스크 — 구 /inbox 여정 큐 화면(목록·한 편 모드)과 그 판정 모듈·테스트. 수집 복구는 인박스 무대 카드가 대신한다.
      "src/app/inbox/journey-queue-client.tsx", "src/app/inbox/journey-view.ts",
      "tests/inbox/journey-queue-render.test.tsx", "tests/inbox/journey-view.test.ts",
      // 2026-10-04 인박스 태스크 5 — 구 개념 제안 목록(/concepts/proposals는 redirect)과 그 렌더 테스트. 카드는 인박스 개념 제안 흐름.
      "src/app/concepts/proposals/curate-proposals.tsx", "tests/home/curate-proposals-render.test.tsx",
      // 2026-10-04 인박스 태스크 6 — 운영 덱 순환(다음 대기열 링크·그 수 API). 흐름 사이 이동은 인박스 레일이 대신한다.
      "src/ops/queue-cycle.ts", "src/app/ops-next-queue.tsx", "src/app/api/ops/queue/route.ts",
      "tests/ops/queue-cycle.test.ts", "tests/home/ops-next-queue.test.tsx",
      // 2026-10-04 LLM 인용 확인 — 인용 판정 로직이 인용 도메인으로 이사(src/citations/decide.ts — 사람·LLM 판정 한 벌). 라우트 폴더에 두면
      // 검증기가 src/app/api를 import한다.
      "src/app/api/reconcile/decide.ts",
      // 2026-10-05 — redirect만 남겨 뒀던 옛 처리 화면 셋(인용 확인·출처 확정 덱·개념 제안)과 그 redirect 테스트. 처리는 인박스 한 벌.
      "src/app/reconcile/page.tsx", "src/app/venues/confirm/page.tsx", "src/app/concepts/proposals/page.tsx",
      "tests/inbox/reconcile-redirect.test.ts", "tests/inbox/venue-confirm-redirect.test.ts", "tests/inbox/concept-proposals-redirect.test.ts",
      // 2026-10-20 — /review(기억 회수) 화면과 그 피드 모듈·테스트. 옛 주소는 next.config redirect로 홈(아래 it).
      "src/app/review/page.tsx", "src/review/review-data.ts", "src/review/review-feed.ts",
      "tests/review/review-data.test.ts", "tests/review/review-feed.test.ts",
      // 2026-10-21 추천 2묶음 C — /gaps(인용 빈틈) 화면. 표는 /recommend "원천별 보기 — 빈틈"(#src-gap)이, 칸 부품은 src/app/recommend/gap-cells.tsx가
      // 맡는다(옮김). 옛 주소는 next.config redirect(아래 it).
      "src/app/gaps/page.tsx", "src/app/gaps/gap-cells.tsx",
      // 2026-10-23 별 빛 정식 — 빛살 문턱 테스트는 연출 수치 정본 핀(tests/graph/fx-scale.test.ts)으로 이사.
      "tests/graph/spike.test.ts",
      // 2026-11-18 지도 보기 구조 — 군집 탭(극점 배치·PCA API)과 개념 탭(빈도 허브)을 걷었다. 군집만의 정보는 별 카드 한 줄과 앵커 관리가 맡는다.
      "src/app/api/graph/cluster/route.ts", "src/graph/anchor-cluster.ts", "src/anchors/layout.ts", "src/graph/concept-hubs.ts",
      "tests/graph/anchor-cluster.test.ts", "tests/anchors/layout.test.ts", "tests/graph/concept-hubs.test.ts",
      // 2026-09-24 문서 은퇴 — ARCHITECTURE.md가 대체(§5 머리). 옛 내용은 git 이력.
      "docs/SESSION_HANDOFF.md", "docs/superpowers/plans/ROADMAP.md",
    ];
    expect(gone.filter((f) => fs.existsSync(path.join(process.cwd(), f)))).toEqual([]);
  });

  it("/review 옛 주소는 404가 아니라 홈으로 간다(next.config redirects — 임시)", () => {
    const cfg = fs.readFileSync(path.join(process.cwd(), "next.config.ts"), "utf8");
    expect(cfg).toContain('{ source: "/review", destination: "/", permanent: false }');
  });

  it("/gaps 옛 주소는 /recommend 원천별 보기의 빈틈 절로 간다(next.config redirects — 임시, 2026-10-21 추천 2묶음 C)", () => {
    const cfg = fs.readFileSync(path.join(process.cwd(), "next.config.ts"), "utf8");
    expect(cfg).toContain('{ source: "/gaps", destination: "/recommend#src-gap", permanent: false }');
  });

  // 2026-10-21 추천 2묶음 C — 스포트라이트 수집 후보(gap) 종류 은퇴. "gap"은 추천 원천 어휘(RECOMMEND_SOURCES — 참고문헌 빈틈)로 살아 있어 낱말째
  // 막을 수 없다 — 카드 쪽 모양(kind: "gap" · 카드 키 "gap:…")과 옛 화면 주소("/gaps")만 막는다. 옛 active 카드는 잡 회차가 닫는다
  // (store.expireUnknownKinds — tests/spotlight/run.test.ts가 gap:ext-1로 본다).
  it("스포트라이트 gap 종류·/gaps 주소가 코드로 되돌아오지 않는다", () => {
    expect(scan(/\bkind:\s*["']gap["']|["'`]gap:|["'`]\/gaps\b/g, () => false)).toEqual([]);
  });

  it("package.json에 주간 러너 스크립트가 없다(ops:weekly 은퇴 — 수확은 데몬 잡)", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(Object.keys(pkg.scripts)).not.toContain("ops:weekly");
    expect(Object.values(pkg.scripts).filter((v) => v.includes("weekly-run"))).toEqual([]);
  });

  it("전 마이그레이션 적용 뒤 note_run_policy 표가 없다(0052 DROP — 백필은 0051이 먼저 했다)", async () => {
    const db = await createTestDb();
    const r = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_name = 'note_run_policy'`,
    );
    expect(r.rows).toEqual([]);
  });

  it("전 마이그레이션 적용 뒤 my_areas·task_area_map 표가 없다(0054 DROP — 앵커 묶음: 소속은 anchors + 읽기 시 계산)", async () => {
    const db = await createTestDb();
    const r = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_name in ('my_areas', 'task_area_map')`,
    );
    expect(r.rows).toEqual([]);
  });
});
