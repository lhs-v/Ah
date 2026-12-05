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
  // 대화 포착(2026-10-19) — 논문당 최신 원장 행의 재료. why = Claude가 쓴 이유 · surface = app|code|web|null(화면 낱말은 text.ts가 푼다 —
  // 이 파일은 ./kinds의 타입만 읽는다) · capturedAt = 최신 포착 시각(ISO) · captures = 되돌아볼 창 안 포착 횟수(관심의 반복) ·
  // captureId = 최신 원장 행(카드 행동 [되돌리기]의 주소 — load.ts actionOf) · noteReady = 정리 노트가 준비됐나(paper_notes 행 ∧ 논문
  // status ready — 키에도 들어 준비되면 새 카드, 근거 줄 "노트 준비됨|처리 중"). 갈래는 내 기록(10-19 사용자 결정 — 표 자리는 첫 판 그대로).
  // noteReady가 생기기 전(10-19 첫 판)에 저장된 재료에는 키가 없다(text가 견딘다 — 상태 낱말을 빼고 지어내지 않는다).
  // bibliographyOnly = 서지만 있는 논문(본문이 없어 노트를 기다리지 않는다 — 2026-11-25) — 있을 때만 싣는다(옛 재료에는 없다).
  captured_from_chat: {
    title: string; why: string; surface: string | null; capturedAt: string; captures: number; captureId: string; noteReady: boolean;
    bibliographyOnly?: boolean;
  };
  // fromAt = 이전 값을 읽은 시각(방출 detail — 기록이 없는 옛 이벤트는 null) · toAt = 새 값의 시각(이벤트 createdAt). ISO.
  // 두 시각이 근거 조각의 기간("N일 사이(MM-DD~MM-DD)")이 된다. 필드가 생기기 전에 저장된 재료에는 없을 수 있다(text가 견딘다).
  citation_surge:     { title: string; from: number; to: number; citedInLibrary: number; fromAt: string | null; toAt: string };
  citation_milestone: { title: string; threshold: number; to: number; fromAt: string | null; toAt: string };
  // line = paper_events.title(완성문)에서 논문 제목을 뗀 변화 부분 · byLlm = 출처 지정의 원천이 LLM(verify.venue — 방출 detail.source "llm")
  // 일 때만 true로 싣는다(그 밖·이 필드가 생기기 전 재료에는 키가 없다 — 재료가 같은 옛 카드의 payload를 흔들지 않게).
  venue_rank:         { title: string; line: string; citedInLibrary: number; byLlm?: true };
  author_profile:     { name: string; hIndexDelta: number | null; newPapers: number; enteredTop10: number; papers: number };
  unopened_hub:      { title: string; citedInLibrary: number; citations: number | null };
  author_move:        { name: string; fromInst: string; toInst: string; papers: number; year: string | null }; // year = 도착 논문의 연도(수집기는 논문 칸 이동만 내 늘 있다 — null은 방어)
  // papers = 개념이면 연결 논문 수, 논문이면 서재 내 피인용 수(근거 조각 — R40)
  anchor_bridge:      { name: string; subject: "paper" | "method"; anchorA: string; anchorB: string; shareA: number; shareB: number; papers: number };
  // 이번 주 추천(2026-10-21 추천 2묶음 C) — 묶음 하나의 재료. picks = 편 수 · 자리·중심 종류별 수(활용 자리는 이긴 중심의 종류로 —
  // anchor = 앵커(태스크·개념) · topic = 대화 주제 · recent = 최근 서재 · behavior = 읽은 흔적 · none = 관심 모델 없이 구조로만 / 특수 자리는 자리로 —
  // otherMethod = 같은 과제·다른 방법 · momentum = 흐름) · open = 아직 처리 안 한 편 수 · firstTitle = 첫 편 제목 · trigger = 묶음이 생긴 까닭(어휘는
  // src/recommend/vocab.ts RECOMMEND_TRIGGERS — 이 파일은 ./kinds 타입만 읽어 string으로 둔다).
  weekly_pick: {
    picks: number; anchor: number; topic: number; recent: number; behavior: number; none: number; otherMethod: number; momentum: number;
    open: number; firstTitle: string; trigger: string;
  };
  why_note:           { title: string; note: string; addedAt: string }; // ISO
  highlight:          { title: string; quote: string; at: string };   // at = 밑줄 친 시각(ISO)
  // ── 읽을 거리(10-07 · 2차) — md는 **원문 그대로**(clip 없음 — 카드가 고정 높이로 자르고 "이어 읽기" 링크가 목적지로 보낸다, 사용자 결정 1·2).
  // 화면은 react-markdown(note-view와 같은 플러그인)으로 그린다(CardView.bodyStyle markdown). 키는 md의 해시를 품어 재료가 바뀌면 새 카드다.
  // paper_claim: md = 리드 요약 전체(getNoteSummary — insufficient 제외). 1차의 첫 문장·앵커 인용은 뺐다(사용자 결정 1).
  paper_claim:        { title: string; md: string };
  // note_*: section = 그 절의 키(NOTE_SECTIONS — 절 이름은 text.ts가 거기서 푼다) · md = 절 본문(status ok만). 네 종류가 한 모양.
  note_background:    { title: string; section: "background"; md: string };
  note_problems:      { title: string; section: "problems"; md: string };
  note_limitations:   { title: string; section: "limitations"; md: string };
  note_use_cases:     { title: string; section: "use_cases"; md: string };
  // citingTitle = 인용한 논문 제목 · intent = S2 의도(background·methodology·result·그 밖 — 화면은 셋만 낱말로) · text = 인용 문장(60~300자)
  // · influential = S2 영향력 인용 분류(paper_reception.is_influential — 서명 줄 "영향력 있는 인용"). 화면은 인용 블록 + 서명 줄(bodyStyle quote).
  // · summary(10-07 보조 문맥) = 우리 논문 리드 요약의 **첫 문단** 평문(md 기호 제거 — reading.summaryLead), 없으면 null. 키(재료 해시)에는 들어가지
  //   않는다(요약이 바뀌어도 인용 카드가 새로 뜨지 않는다). 이 필드가 생기기 전 재료에는 키가 없다(text.ts가 빈 문자열로 견딘다).
  paper_reception:    { title: string; citingTitle: string; intent: string | null; text: string; influential: boolean; summary: string | null };
  // 저자는 누구인가: md = author definition 절만(usage 절은 싣지 않는다 — 2026-12-06 멈춤, 호출 종류 설계 §4) · papers = 서재 논문 수(근거 조각 "서재 N편")
  author_intro:       { name: string; md: string; papers: number };
  // 개념 정의: md = method definition 절(+ usage) — status active 개념만 · papers = 연결 논문 수(근거 조각 "논문 N편")
  concept_definition: { name: string; md: string; papers: number };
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
 *  bodyStyle(10-07) = 변화 값 칸의 모양: figure = 숫자·짧은 값(23px 한 줄 말줄임 — 변화 네 갈래) · prose = 짧은 문장(본문 글자 2줄 clamp) ·
 *  markdown(2차) = payload가 md 원문이라 react-markdown으로 그리고 고정 높이에서 자른다(핵심 주장·노트 절·저자·개념) · quote(2차) = 인용 블록
 *  (왼쪽 막대 + 큰 글) + 서명 줄 attribution(남들은 어떻게 쓰나 — 그 밖은 빈 문자열). 종류별 분기 없이 카드 부품이 이 값만 본다
 *  (load.toCardViews가 갈래·종류로 정한다). */
export type CardView = {
  id: string; kind: KindId; family: Family; kindLabel: string; glyph: string; auto: boolean;
  subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string;
  bodyStyle: "figure" | "prose" | "markdown" | "quote";
  /** 인용 블록의 서명 줄("— 인용한 논문 제목 · 방법 · 영향력 있는 인용") — quote가 아니면 빈 문자열. */
  attribution: string;
  /** 보조 문맥(10-07) — 인용 블록 아래 작고 흐리게 붙는 우리 논문 리드 요약 첫 문단(평문). 인용이 주(主)이고 이것은 보조다 — quote가 아니거나 요약이 없으면 빈 문자열. */
  context: string;
  href: string; anchor: { name: string; hue: string } | null;
  occurredAt: string; visited: boolean; dwellMs: number;
  factors: CardFactors; baseScore: number; live: LiveFactors; score: number;
  /** 카드 행동(선택, 2026-10-19) — 목록 행 끝의 버튼 하나: label 글자 + post = POST할 API 주소. 지금은 대화 포착 [되돌리기]뿐이다
   *  (load.actionOf가 종류로 정한다 — 목록 부품은 종류를 모른다). 없으면 버튼 없음. */
  action?: { label: string; post: string };
};
