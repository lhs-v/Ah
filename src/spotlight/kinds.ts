/**
 * 스포트라이트 종류 정본(2026-10-02 홈 재설계 스펙 §2·§3) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 종류의 갈래·기본값·반감기·라벨·글리프·자동 여부를 잡(점수), 홈 카드(클라), /spotlight(요인 내역)가
 * 같은 값으로 봐야 한다. 수집기를 더하는 일 = 여기 한 줄 + collectors/에 파일 하나(스펙 §2). 다른 층은 종류를 모른다.
 * 왜 import 0인가: schema.ts가 상대 경로("../spotlight/kinds")로 읽는다. drizzle-kit은 schema를 번들할 때 `@/` 별칭을 못 푼다
 * (src/anchors/vocab.ts 전례). "use client" 홈 카드도 이 모듈을 읽는다.
 * 숫자를 다른 파일에 다시 적지 않는다(Global Constraints — 요인 범위는 score.ts, 덱·시간은 select.ts).
 */

/** 갈래 5종 — 화면 머리말의 글리프·낱말과 반감기가 갈래 단위다. 순서 = 스펙 §3 표 순서. 다섯째 `reading`(읽을 거리, 10-07 시안 C)은
 *  변화가 아니라 논문·저자의 **내용**이라 홈의 큰 카드 자리를 돌고, 앞의 넷(변화 소식)은 그 아래 목록이 된다(스펙 §4 두 덱). */
export const FAMILIES = ["library", "world", "discovery", "mine", "reading"] as const;
export type Family = (typeof FAMILIES)[number];

/** 종류 26종(스펙 §3 — 1차 16종 + citation_verified(2026-10-04 인박스 스펙 §7) + 읽을 거리 8종(10-07 시안 C → 2차: 노트 절 4·저자·개념을
 *  더하고 벤치마크 대결은 뺐다 — 은퇴 이름은 tests/jobs/retired-names.test.ts) + captured_from_chat(2026-10-19 MCP 커넥터 포착 §4-6 —
 *  처음엔 서재가 바뀜 끝, 같은 날 사용자 결정으로 내 기록 끝으로 옮겼다)). 2026-10-21 추천 2묶음: 수집 후보(gap)는 은퇴하고 이번 주 추천
 *  (weekly_pick — 추천 묶음당 한 장)이 발견 갈래 끝에 섰다(추천 스펙 §4 "인용 겹침은 원천이지 별개 추천이 아니다").
 *  순서 = 표 순서(갈래별로 모여 있다 — 새 종류는 자기 갈래의 끝에).
 *  spotlight_cards.kind·spotlight_prefs.kind의 TS enum(DDL은 text — 종류를 더해도 마이그레이션 없음. 은퇴한 종류의 옛 active 행은
 *  잡 회차가 닫는다 — store.expireUnknownKinds). */
export const KIND_IDS = [
  "concept_merge", "concept_rename", "concept_new", "definition_change", "author_corrected", "institution_change", "citation_verified",
  "citation_surge", "citation_milestone", "venue_rank", "author_profile",
  "unopened_hub", "author_move", "anchor_bridge", "weekly_pick",
  "why_note", "highlight",
  "captured_from_chat",
  "paper_claim", "note_background", "note_problems", "note_limitations", "note_use_cases", "paper_reception", "author_intro", "concept_definition",
] as const;
export type KindId = (typeof KIND_IDS)[number];

/** 저장 행·API 본문의 kind 가드. text enum이라 은퇴한 종류의 옛 행이 남을 수 있어 읽는 쪽이 거른다. */
export function isKindId(x: unknown): x is KindId {
  return typeof x === "string" && (KIND_IDS as readonly string[]).includes(x);
}

/**
 * label = 화면 종류 낱말(머리말 · 목록 아랫줄 — 모양은 갈래, 낱말은 종류), auto = LLM·큐레이터가 한 변경("자동" 태그 — 스펙 §5 요소 5).
 * describe = 무엇이 생기면 이 카드가 뜨는지 한 문장(홈 카드 호버 도움말 첫 줄) — 각 수집기(collectors/*.ts)의 **실제 조건**에서 뽑은
 * 말이라 조건을 바꾸면 이 문장도 같이 고친다(20~60자, 서로 다름 — tests/spotlight/kinds.test.ts).
 * 선택 칸 = 종류별 예외(판정 R4). 없으면(undefined) 갈래 규칙을 따른다:
 * - halfLifeDays: 정의돼 있으면 FAMILY_HALF_LIFE_DAYS 대신 이 값(null = 감쇠·만료 없음). null과 undefined는 뜻이 다르므로
 *   읽는 쪽은 `??`가 아니라 `!== undefined`로 가른다(R27 — `??`면 null이 갈래 값으로 떨어진다).
 * - seenRecoverDays: 본 횟수 할인이 원복되는 주기(일). 없으면 발견 갈래 14일, 그 밖은 원복 없음(score.ts seenRecoverDaysOf).
 * - rarityExempt: true면 희소 요인(같은 종류가 n장이면 1/√n)을 적용하지 않는다. 희소는 기계가 한 번에 많이 내는 종류(인용 급증·개념 병합)가
 *   목록을 덮지 않게 하는 장치인데, 대화 포착은 한 대화에서 여러 편이 **한꺼번에** 오는 것이 정상이라 그 수로 깎으면 바로 그 카드가
 *   사라진다(2026-10-20 실측: 6편 × 0.41 → 0.34, 홈 목록 0장). 사용자 결정 "포착 점수는 따로 모델링".
 */
export type KindMeta = {
  id: KindId; family: Family; base: number; label: string; auto: boolean; describe: string;
  halfLifeDays?: number | null; seenRecoverDays?: number; rarityExempt?: boolean;
};

// 기본값은 스펙 §3 표 그대로. 변화 갈래(library·world)를 발견 갈래보다 높게 둔 이유: 변화는 놓치면 사라지고 발견은 다시 나온다.
// 낱말은 스펙 표의 이름을 쓰되, 머리말(11px)에 들어가지 않는 것은 기존 화면 용어로 줄였다(옛 gap "수집 후보"는 2026-10-21 은퇴),
// unopened_hub = "서재의 중심 논문"(방문 기록이 비어 있는 동안 "안 연"은 거짓이 된다 — R46: 서재가 많이 인용한다는 사실만 말한다).
// anchor_bridge·why_note는 표의 이름을 머리말 길이로 다듬었다.
// venue_rank = "출처·순위 변동"(감사 B5 A98 — "게재처" 대신 "출처" 한 낱말, R35).
// why_note·highlight는 반감기 null(내 기록은 늙지 않는다 — 수집기가 더 내지 않으면 expireMissing이 닫는다)이고
// 본 횟수 원복 주기를 따로 갖는다(highlight 7일 · why_note 14일 — R4·R27).
// describe의 출처(수집기 조건): concept_merge·rename = collectors/library.ts conceptLedger(applied ∧ 되돌림 없음 · 표기만 바뀐 개명 제외) ·
// concept_new = conceptNew(CONCEPT_NEW_LATE_MS 24시간) · definition_change = definitionChange(DEFINITION_CHANGE_MIN_RATIO 0.3, create 제외) ·
// author_corrected = authorCorrected(action=correct ∧ 되돌림 없음) · institution_change = institutionChange(before_id ≠ after_id, 첫 결정 제외 — R45) ·
// citation_verified = citationVerified(CITATION_LLM_DECIDED, 로컬 하루) · citation_surge·milestone = 방출(events/paper-events.ts
// citation_surge = 방금 혜성이 된 논문(2026-11-25 지도 혜성과 한 규칙 — emitCitationRiseNews · 28일에 한 번) · CITATION_MILESTONES 1천~100만) · venue_rank =
// paper_events venue_change·rank_change(source user는 filters가 뺀다) · author_profile = world.ts authorProfile(3편 · 기준선 · 상향만) ·
// unopened_hub·author_move·anchor_bridge = discovery.ts(UNOPENED_HUB_MIN_CITED 2 · AUTHOR_MOVE_MIN_PAPERS 2 +
// 꼬리 2칸 · ANCHOR_BRIDGE_MAX_GAP 0.15 · MIN_PAIR_SHARE 0.7 · DISCOVERY_TOP 10) · weekly_pick = recommend.ts(최신 추천 묶음에 미처리 편이 있을 때
// 한 장 — 다 처리하면 닫힌다) · why_note·highlight = mine.ts(방문 0 · 빈 줄 제외) ·
// captured_from_chat = capture.ts(최근 30일 · 되돌림 없음 · 방문 0 · 노트 준비 여부가 키에 — 준비되면 새 카드).
export const KIND_META: Record<KindId, KindMeta> = {
  concept_merge:      { id: "concept_merge",      family: "library",   base: 1.0,  label: "개념 병합",         auto: true,
                        describe: "개념 병합이 적용되고 되돌려지지 않았을 때 — 살아남은 개념이 대상(사람이 한 병합은 아님)" },
  concept_rename:     { id: "concept_rename",     family: "library",   base: 0.7,  label: "개념 개명",         auto: true,
                        describe: "개념 이름이 바뀌어 적용됐을 때 — 띄어쓰기·대소문자·기호만 다른 개명은 뺀다" },
  concept_new:        { id: "concept_new",        family: "library",   base: 0.6,  label: "뒤늦게 생긴 개념",  auto: true,
                        describe: "자동 승인 개념이 첫 논문 적재 24시간 뒤에 생겼을 때(적재와 함께 생긴 개념은 아님)" },
  definition_change:  { id: "definition_change",  family: "library",   base: 0.4,  label: "정의가 크게 바뀜",  auto: true,
                        describe: "개념·태스크 정의 절이 하루 사이 낱말 30% 이상 바뀌었을 때(처음 채움은 아님)" },
  author_corrected:   { id: "author_corrected",   family: "library",   base: 0.5,  label: "저자 신원 교정",    auto: true,
                        describe: "저자 검증기가 저자 신원을 교정하고 되돌려지지 않았을 때(내가 지정한 것은 아님)" },
  institution_change: { id: "institution_change", family: "library",   base: 0.5,  label: "기관 재지정",        auto: true, // 첫 결정(승격)은 카드가 아니다(R45)
                        describe: "별칭의 기관 결정이 다른 기관으로 바뀌었을 때(첫 결정은 아님) — 기관·하루로 한 장" },
  // LLM 인용 검증(verify.citation)의 하루치 판정 — 기관 재지정·저자 교정과 같은 급(LLM이 서재의 사실을 바꿨다). 인박스 스펙 §7 알림 행.
  citation_verified:  { id: "citation_verified",  family: "library",   base: 0.5,  label: "인용 자동 확인",    auto: true,
                        describe: "LLM 인용 검증이 인용 쌍을 승인·거절한 날 — 로컬 날짜 하루가 한 장" },
  citation_surge:   { id: "citation_surge",     family: "world",     base: 0.9,  label: "인용 급증",         auto: false,
                        describe: "수확에서 피인용이 +100 이상, 또는 +30 이상이며 10% 이상 늘었을 때(서재 7일 넘은 논문)" },
  citation_milestone: { id: "citation_milestone", family: "world",     base: 0.8,  label: "기록 갱신",         auto: false,
                        describe: "피인용이 1천·5천·1만·5만·10만·50만·100만 문턱을 넘었을 때(가장 큰 문턱 하나)" },
  venue_rank:         { id: "venue_rank",         family: "world",     base: 0.6,  label: "출처·순위 변동",    auto: false,
                        describe: "출처가 지정·해제되거나 순위가 바뀐 소식이 남았을 때 — 내가 직접 지정한 출처는 아님" },
  author_profile:     { id: "author_profile",     family: "world",     base: 0.5,  label: "저자 프로필 변화",  auto: false,
                        describe: "서재 3편 이상 저자의 h-index 증가·새 논문·상위 10 진입 — 기준선 이후 상향 변화만" },
  unopened_hub:      { id: "unopened_hub",       family: "discovery", base: 0.45, label: "서재의 중심 논문",  auto: false,
                        describe: "서재 안에서 2편 이상이 인용하는데 한 번도 열지 않은 논문 — 상위 10" },
  author_move:        { id: "author_move",        family: "discovery", base: 0.4,  label: "기관을 옮긴 저자",  auto: false,
                        describe: "논문 소속 열에서 기관을 옮긴 저자(서재 2편 이상, 도착 기관이 2칸 이상 이어짐)" },
  anchor_bridge:      { id: "anchor_bridge",      family: "discovery", base: 0.4,  label: "두 앵커에 걸침",    auto: false,
                        describe: "앵커 분포 1·2위 차 0.15 이하이고 둘의 합이 0.7 이상인 개념·논문(범용 개념은 뺀다)" },
  // 이번 주 추천(2026-10-21 추천 스펙 §4 · 2묶음 C) — 추천 묶음 하나가 한 장(옛 수집 후보 gap 자리 — 인용 겹침은 추천의 원천 하나로 흡수됐다).
  // base 0.8(발견 갈래에서 가장 높다 — 사람이 처리할 묶음이 기다린다) · 반감기 없음(묶음을 다 처리하면 수집기가 더 내지 않아 닫힌다) ·
  // 본 횟수 원복 7일(주 단위 묶음의 리듬).
  weekly_pick:        { id: "weekly_pick",        family: "discovery", base: 0.8,  label: "이번 주 추천",      auto: false, halfLifeDays: null, seenRecoverDays: 7,
                        describe: "추천 묶음이 생겨 아직 처리 안 한 편이 있을 때 — 묶음 하나가 한 장, 다 처리하면 닫힌다" },
  why_note:          { id: "why_note",           family: "mine",      base: 0.7,  label: "왜 보나 메모",      auto: false, halfLifeDays: null, seenRecoverDays: 14,
                        describe: "왜 보나 메모가 있는데 아직 열지 않은 논문 — 열면 다음 회차에 닫힌다" },
  highlight:          { id: "highlight",          family: "mine",      base: 0.7,  label: "하이라이트 회수",   auto: false, halfLifeDays: null, seenRecoverDays: 7,
                        describe: "밑줄 한 줄이 한 장 — 지우기 전까지 다시 보여 준다(본 횟수 원복 7일)" },
  // Claude(앱·Code·웹)가 대화에서 다뤄 MCP capture_paper로 서재에 넣은 논문(2026-10-19 포착 §4-6). 처음엔 서재가 바뀜(0.6)에 두었으나
  // 같은 날 사용자 결정으로 내 기록으로 옮겼다 — 사용자가 직접 올린 것이 아니라 대화에서 관심을 보인 기록이라 서재의 변화(개념 병합·
  // 저자 교정…)와 갈래당 자리를 다투지 않는다(실측: 9편이 들어와 1편만 보였다). 값은 같은 갈래의 why_note·highlight와 같은 단 0.7 ·
  // 반감기는 갈래 값(mine 7일 — 열지 않은 채 묻어 둔 지 2~3주면 흐려진다, 종류 칸을 두지 않는다) · 본 횟수 원복 14일(why_note 관례).
  // 포착 고유 요인(재포착 횟수 = 크기 · 정리 노트 준비 전 낮춤 · 열어 보면 닫힘)은 수집기 collectors/capture.ts가 싣는다.
  // 자동 표지는 끈다(auto false): 이 카드는 "누가 바꿨나"가 아니라 "대화에서 왔다"를 말하고, 낱말이 이미 그 출처를 말한다.
  // 행동 하나 [되돌리기](load.ts actionOf — POST /api/capture/<원장 id>/undo).
  captured_from_chat: { id: "captured_from_chat", family: "mine",      base: 0.7,  label: "대화에서 들어온 논문", auto: false, seenRecoverDays: 14, rarityExempt: true,
                        describe: "대화에서 다룬 논문 — 열어 보면 닫히고, 정리 노트가 준비되면 다시 한 번 알린다" },
  // ── 읽을 거리(10-07 시안 C · 2차 8종) — 변화가 아니라 지도 위 논문·저자·개념의 **내용**(collectors/reading.ts). 반감기 null(사실이 늙지
  // 않는다 — 재료가 바뀌면 키가 바뀌어 새 카드, 옛 키는 expireMissing이 닫는다) · 본 횟수 원복 30일(한 번 본 내용은 한 달 뒤 다시 — 내 기록
  // 갈래의 7·14와 같은 장치인데, 내용은 메모보다 느리게 돌아와도 된다: 같은 요약을 자주 다시 읽을 이유가 없다).
  // 기본값: 핵심 주장 0.6(내 기록 0.7보다 아래 — 내 말이 남의 요약보다 먼저) · 나머지 일곱 0.5(발견 갈래의 중심 논문 0.45와 같은 급 — 1차 값 계열).
  // describe의 출처: paper_claim = 정리 노트 리드 요약(getNoteSummary — insufficient 제외) · note_* = 그 절의 status ok ∧ md 있음 ·
  // paper_reception = 인용 맥락 선정 규칙(citing_title ∧ 60~300자 ∧ 코드·표 조각 아님, 영향력 → 의도 → 150자 근접) ·
  // author_intro = 저자 definition 절만(usage '내 서재에서'는 싣지 않는다 — 2026-12-06 멈춤, 호출 종류 설계 §4) ∧ 서재 논문 1편 이상 ·
  // concept_definition = 활성 개념의 definition 절(+usage).
  paper_claim:        { id: "paper_claim",        family: "reading",   base: 0.6,  label: "핵심 주장",         auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "정리 노트 리드 요약 전체 — 요약이 있는 지도 위 논문(근거 부족 요약은 아님)" },
  note_background:    { id: "note_background",    family: "reading",   base: 0.5,  label: "연구 배경·동기",    auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "정리 노트의 연구 배경·동기 절 — 근거가 충분한(ok) 절이 있는 지도 위 논문" },
  note_problems:      { id: "note_problems",      family: "reading",   base: 0.5,  label: "핵심 문제",         auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "정리 노트의 핵심 문제 절 — 근거가 충분한(ok) 절이 있는 지도 위 논문" },
  note_limitations:   { id: "note_limitations",   family: "reading",   base: 0.5,  label: "한계",              auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "정리 노트의 한계 절 — 근거가 충분한(ok) 절이 있는 지도 위 논문(근거 부족 절은 아님)" },
  note_use_cases:     { id: "note_use_cases",     family: "reading",   base: 0.5,  label: "실제 use case",     auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "정리 노트의 실제 use case 절 — 근거가 충분한(ok) 절이 있는 지도 위 논문" },
  paper_reception:    { id: "paper_reception",    family: "reading",   base: 0.5,  label: "남들은 어떻게 쓰나", auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "이 논문을 인용한 문장 하나 — 제목 있는 60~300자, 영향력 있는 인용 우선, 논문당 한 장" },
  author_intro:       { id: "author_intro",       family: "reading",   base: 0.5,  label: "저자는 누구인가",   auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "저자 검증기가 쓴 '누구인가' 절 — 서재 논문이 있는 저자" },
  concept_definition: { id: "concept_definition", family: "reading",   base: 0.5,  label: "개념 정의",         auto: false, halfLifeDays: null, seenRecoverDays: 30,
                        describe: "개념의 정의 절(+서재에서의 쓰임) — 우리 층 정의가 있는 활성 개념" },
};

/** 신선도 반감기(일) — 0.5^(경과일 ÷ 반감기). 발견 갈래·읽을 거리는 null = 감쇠 없음(계산 시점의 사실·논문의 내용이라 늙지 않는다 — 스펙 §3).
 *  종류별 예외(KIND_META.halfLifeDays)가 이 값보다 앞선다(R4). */
export const FAMILY_HALF_LIFE_DAYS: Record<Family, number | null> = { library: 5, world: 3, discovery: null, mine: 7, reading: null };

/** 갈래 글리프(스펙 §5 요소 5) — 모양이 갈래를 말하고, 낱말(KIND_META.label)이 종류를 말한다(라벨 없는 아이콘은 통하지 않는다).
 *  읽을 거리는 ❝(인용 부호 — 내용을 읽는 자리): 변화 넷(◆↗○✎)과 겹치지 않는 한 글자. */
export const FAMILY_GLYPH: Record<Family, string> = { library: "◆", world: "↗", discovery: "○", mine: "✎", reading: "❝" };

/** 갈래 낱말 — /spotlight 묶음 머리·조절 표. */
export const FAMILY_LABEL: Record<Family, string> = {
  library: "서재가 바뀜", world: "바깥 변화", discovery: "서재 안 발견", mine: "내 기록", reading: "읽을 거리",
};

/** 카드 대상 종류 — external = 상세 페이지가 없는 대상(subject_id null): 추천 묶음(weekly_pick — 목적지 /recommend) · 하루치 LLM 인용 판정(citation_verified —
 *  대상이 논문 하나가 아니라 인박스 선택 목록이다). 덱은 id 대신 카드 키를 대상으로 본다(select.ts subjectOf), 방문은 세지 않는다.
 *  spotlight_cards.subject_kind·entity_visits.entity_kind의 TS enum.
 *  benchmark는 방문 기록 대상(스펙 §7 — 벤치마크 상세도 방문 대상, R1)이고, 수집기는 benchmark 대상 카드를 만들지 않는다(10-07 1차의 벤치마크
 *  대결이 잠시 냈으나 2차에서 그 종류를 뺐다). 읽을 거리 2차부터 author(저자는 누구인가)·method(개념 정의) 대상 카드가 있다 — 대상 = 목적지. */
export const SUBJECT_KINDS = ["paper", "method", "task", "author", "institution", "benchmark", "external"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/** active = 보여 줄 수 있음 · expired = 이번 회차에 나오지 않음(더는 유효하지 않음) · dismissed = 사용자 "그만 보기". */
export const CARD_STATUSES = ["active", "expired", "dismissed"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

/** 노출·방문으로 치는 최소 체류(ms, 스펙 §4·§7 — 탭이 보이는 상태로 2초 이상). 카드 회전(노출)과 VisitBeacon(방문)이
 *  같은 문턱을 써야 해서 한 벌만 둔다(R6 — 각자 상수를 만들지 않는다). */
export const SEEN_MIN_MS = 2000;

/** 방문 계수기 키 `${kind}:${id}`. 순수 score.ts(안 가본 곳)와 store.ts(loadVisits)가 같은 키를 써야 해서 import 0인 여기 둔다
 *  (store.ts가 같은 이름으로 재수출한다 — score.ts가 DB 모듈을 import하지 않게). */
export function visitKey(kind: SubjectKind, id: string): string {
  return `${kind}:${id}`;
}

/** paper_events 한 행에서 나온 카드의 키 `${kind}:${paperId}:${eventId}`(급증·기록·게재 확인 — collectors/world.ts). 소식 행을
 *  지우는 쪽(출처 지정 해제 — src/ingest/venues.ts unassignVenueByUser)이 같은 키로 그 카드를 닫아야 해서 여기 한 벌을 둔다. */
export function paperEventCardKey(kind: "citation_surge" | "citation_milestone" | "venue_rank", paperId: string, eventId: string): string {
  return `${kind}:${paperId}:${eventId}`;
}

/** 로컬 달력 날짜 키 YYYY-MM-DD("개념당 하루 1장"·"LLM 인용 판정 하루 1장"의 하루 = 사용자의 달력 하루). 수집기(collectors/ctx.ts가 재수출)와
 *  카드를 잡 밖에서 닫는 쪽(인용 판정 되돌리기 — src/citations/decide.ts)이 같은 하루를 써야 해서 import 0인 여기 둔다. */
export function localDayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** LLM 인용 판정 하루치 카드의 키 `citation_verified:<로컬 날짜>`(collectors/library.ts). LLM 판정을 되돌리는 쪽(src/citations/decide.ts
 *  undoCitationDecision)이 같은 키로 그날 카드를 닫아야 해서 여기 한 벌을 둔다. */
export function citationVerifiedCardKey(day: string): string {
  return `citation_verified:${day}`;
}

/** 대화 포착 카드의 키 `captured_from_chat:<논문 id>:<ready|pending>`(논문당 한 장 — collectors/capture.ts). 정리 노트 준비 여부가 키에
 *  들어 있어 노트가 준비되면 **새 카드**로 뜬다(2026-10-19 사용자 결정 — 읽을 수 있게 된 순간이 의미 있는 변화다). 옛 pending 카드는 다음
 *  회차에 나오지 않아 expireMissing이 닫는다. 되돌리기(src/capture/actions.ts undoCapture)가 같은 키로 그 카드를 바로 닫아야 해서 여기 한 벌을 둔다. */
export function capturedFromChatCardKey(paperId: string, noteReady: boolean): string {
  return `captured_from_chat:${paperId}:${noteReady ? "ready" : "pending"}`;
}

/** 한 논문의 대화 포착 카드가 가질 수 있는 키 전부 — 되돌리기가 준비 여부를 묻지 않고 한 번에 닫는다. 셋째는 준비 여부가 키에 들기 전
 *  (10-19 첫 판)의 옛 키 `captured_from_chat:<논문 id>` — 그 행은 다음 회차에 expireMissing이 닫지만, 그 전에 되돌려도 바로 닫히게. */
export function capturedFromChatCardKeys(paperId: string): string[] {
  return [capturedFromChatCardKey(paperId, false), capturedFromChatCardKey(paperId, true), `captured_from_chat:${paperId}`];
}
