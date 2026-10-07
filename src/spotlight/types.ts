/**
 * 스포트라이트 형(스펙 §2) — 순수 타입 모듈. import는 ./kinds의 **타입**뿐이다(schema.ts가 상대 경로로 이 파일의 형을 읽는다 —
 * drizzle-kit은 @/를 못 푼다. 타입 import는 번들에서 지워진다).
 *
 * 카드에는 문장이 아니라 **재료**를 저장한다(스펙 §2). PayloadOf는 숫자·이름이고, 문장 조립은 text.ts가 화면에서 한다.
 * 문구를 고쳐도 잡을 다시 돌리지 않는다.
 */
import type { CardStatus, Family, KindId, SubjectKind } from "./kinds";

/** 종류별 문장 재료 — 수집기가 채우고 text.ts가 읽는다. 문장이 아니라 값이다. */
export type PayloadOf = {
  concept_merge:      { fromName: string; toName: string; papers: number };
  concept_rename:     { fromName: string; toName: string; papers: number };
  concept_new:        { name: string; papers: number; firstPaperTitle: string | null };
  definition_change:  { name: string; ratio: number; papers: number };  // ratio = 바뀐 글자 비율 0~1 · papers = 연결 논문 수(근거 조각)
  // overlapK/overlapN = 검증 근거(evidence.overlap)의 겹친 논문 k/n — 재료가 없으면(사용자 setS2 등) null
  author_corrected:   { name: string; papers: number; overlapK: number | null; overlapN: number | null };
  // fromName = 옮겨 온 기관(그날 묶음의 첫 행) · fromOthers = 그 밖에 옮겨 온 기관 수. 옮겨 간 기관은 name(대상)이라 싣지 않는다
  institution_change: { name: string; fromName: string; fromOthers: number; papers: number };
  // 하루치 LLM 인용 판정 — confirmed = 같은 논문(approved) · rejected = 다른 논문(rejected) 쌍 수. sampleTitle = 그날 판정이 가장 많은
  // 피인용 서재 논문의 제목(근거 조각 — 제목이 없으면 null) · citedPapers = 그날 판정된 쌍의 피인용 논문 수(서로 다른).
  citation_verified:  { confirmed: number; rejected: number; sampleTitle: string | null; citedPapers: number };
  // fromAt = 이전 값을 읽은 시각(방출 detail — 기록이 없는 옛 이벤트는 null) · toAt = 새 값의 시각(이벤트 createdAt). ISO.
  // 두 시각이 근거 조각의 기간("N일 사이(MM-DD~MM-DD)")이 된다. 필드가 생기기 전에 저장된 재료에는 없을 수 있다(text가 견딘다).
  citation_surge:     { title: string; from: number; to: number; citedInLibrary: number; fromAt: string | null; toAt: string };
  citation_milestone: { title: string; threshold: number; to: number; fromAt: string | null; toAt: string };
  // line = paper_events.title(완성문)에서 논문 제목을 뗀 변화 부분 · byLlm = 출처 지정의 원천이 LLM(verify.venue — 방출 detail.source "llm")
  // 일 때만 true로 싣는다(그 밖·이 필드가 생기기 전 재료에는 키가 없다 — 재료가 같은 옛 카드의 payload를 흔들지 않게).
  venue_rank:         { title: string; line: string; citedInLibrary: number; byLlm?: true };
  author_profile:     { name: string; hIndexDelta: number | null; newPapers: number; enteredTop10: number; papers: number };
  gap:                { title: string; citedBy: number };
  unopened_hub:       { title: string; citedInLibrary: number; citations: number | null };
  author_move:        { name: string; fromInst: string; toInst: string; papers: number; year: string | null }; // year = 도착 논문의 연도(수집기는 논문 칸 이동만 내 늘 있다 — null은 방어)
  // papers = 개념이면 연결 논문 수, 논문이면 서재 내 피인용 수(근거 조각 — R40)
  anchor_bridge:      { name: string; subject: "paper" | "method"; anchorA: string; anchorB: string; shareA: number; shareB: number; papers: number };
  why_note:           { title: string; note: string; addedAt: string }; // ISO
  highlight:          { title: string; quote: string; at: string };   // at = 밑줄 친 시각(ISO)
  // ── 읽을 거리(10-07) — 수집기가 이미 잘라 싣는다(collectors/reading.ts CLAIM_MAX_CHARS 160 · QUOTE 120): 글은 화면이 2줄로 접고 전문은 도움말이 보인다.
  // summary = 리드 요약 첫 문장(마크다운 기호 제거) · quote = 요약(없으면 principles → experiments 절)의 첫 앵커 인용 · page = 그 앵커의 원문 쪽(없으면 null)
  paper_claim:        { title: string; summary: string; quote: string; page: number | null };
  // citingTitle = 인용한 논문 제목 · intent = S2 의도(background·methodology·result·그 밖 — 화면은 셋만 낱말로) · text = 인용 문장(60~300자)
  // · influential = S2 영향력 인용 분류(paper_reception.is_influential — 근거 조각 "영향력 있는 인용")
  paper_reception:    { title: string; citingTitle: string; intent: string | null; text: string; influential: boolean };
  // 같은 리더보드(dataset·task·metric)의 순위 1·2위 짝 — a가 더 높은 순위(작은 rank). value는 원문 문자열 그대로(방향·단위를 해석하지 않는다).
  // slug = 우리 벤치마크 slug(href의 재료 — 없으면 null, 그때 목적지는 a 논문) · total = 리더보드 항목 수(BenchEval.total — 없으면 null)
  bench_contrast:     {
    dataset: string; task: string; metric: string; slug: string | null;
    a: { title: string; paperId: string; value: string; rank: number };
    b: { title: string; paperId: string; value: string; rank: number };
    total: number | null;
  };
};
export type CardPayload<K extends KindId = KindId> = PayloadOf[K];

/** 수집기 출력 — 아직 점수 전. */
export type CardDraft<K extends KindId = KindId> = {
  key: string;                 // `${kind}:${대상 id 또는 식별자}:${판별자}` — 같은 일은 같은 키
  kind: K;
  subjectKind: SubjectKind;
  subjectId: string | null;    // external은 null
  payload: PayloadOf[K];
  href: string;
  anchorKey: string | null;    // 앵커 id | "residual" | null
  occurredAt: Date;
  magnitudeRaw: number;        // 종류별 원값(스펙 §3 표의 "크기" 열)
  verify: number;              // 1.0~1.2
  paperIds: string[];          // 거리 계산용 연결 논문
  actor: "llm" | "user" | "system"; // filters가 user를 뺀다
  subjectAlive: boolean;       // 목적지가 살아 있나(폐기·흡수면 false)
  /** 낮춤 배수 0~1(없으면 1) — 소식이긴 하나 첫 장을 차지하면 안 되는 카드(표기만 다른 병합 등). 기본 점수에 곱한다. */
  demote?: number;
};
/** demote는 수집기가 낮춘 카드에만 있다(10-04 — jsonb라 옛 행엔 키가 없다. 읽는 쪽은 없으면 1). */
export type CardFactors = { kind: number; magnitude: number; rarity: number; distance: number; verify: number; demote?: number };
export type ScoredDraft = CardDraft & { family: Family; factors: CardFactors; baseScore: number };

/** 저장 행. */
export type Card = {
  id: string; key: string; kind: KindId; family: Family;
  subjectKind: SubjectKind; subjectId: string | null;
  payload: CardPayload; href: string; anchorKey: string | null;
  occurredAt: Date; factors: CardFactors; baseScore: number; status: CardStatus;
  seenCount: number; lastSeenAt: Date | null; clickedAt: Date | null;
  createdAt: Date; updatedAt: Date;
};
export type LiveFactors = { freshness: number; seen: number; pref: number; novelty: number };
/** score = baseScore × freshness × seen × pref × novelty (덱 추첨·/spotlight 순서 — 목록은 지금 덱 그대로, SP9) */
export type ScoredCard = Card & { live: LiveFactors; score: number };

/** 화면으로 내려가는 직렬화형(Date → ISO, 문장 조립 끝). 점수 재료(factors·baseScore·live·score — ScoredCard의 것 그대로)도
 *  싣는다: 홈 카드의 호버 도움말이 /spotlight와 같은 글자(factor-text.factorLine)로 "왜 이 점수인가"를 말한다.
 *  bodyStyle(10-07) = 변화 값 칸의 모양: figure = 숫자·짧은 값(23px 한 줄 말줄임 — 변화 네 갈래) · prose = 문장(본문 글자 2줄 — 읽을 거리
 *  갈래). 종류별 분기 없이 카드 부품이 이 값만 본다(load.toCardViews가 갈래로 정한다). */
export type CardView = {
  id: string; kind: KindId; family: Family; kindLabel: string; glyph: string; auto: boolean;
  subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string;
  bodyStyle: "figure" | "prose";
  href: string; anchor: { name: string; hue: string } | null;
  occurredAt: string; visited: boolean; dwellMs: number;
  factors: CardFactors; baseScore: number; live: LiveFactors; score: number;
};
