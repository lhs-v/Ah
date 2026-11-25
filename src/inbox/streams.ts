/**
 * 인박스 흐름 정의(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H2 · §2) — 사람이 판단해야 끝나는 일의 여섯 흐름.
 *
 * import 0(순수) — 레일·카드(클라)·홈 판단 대기·/status 대기열·내비 뱃지가 같이 읽는다. 수는 여기 없다(src/inbox/counts.ts).
 *
 *   순서 = 막혀 있는 것의 크기(H2) · 고정(자리 기억):
 *     ① 서재에 못 들어온 논문 — repair
 *     ② 누구·어디인지 모름   — author · alias
 *     ③ 연결이 맞는지        — citation · venue
 *     ④ 어휘 정리           — concept
 *
 * 문구의 정본은 스펙 §2 표("질문"·"바뀌는 것")다. 용어 표(src/app/terms.ts)에 이미 있는 이름(인용 확인·출처 확정·개념 제안)은
 * 그 값과 같은 낱말을 쓴다 — import 0이라 값을 끌어오지 않고 테스트(tests/inbox/streams.test.ts)가 둘이 같음을 핀한다.
 */

export const STREAM_KEYS = ["repair", "author", "alias", "citation", "venue", "concept"] as const;
export type StreamKey = (typeof STREAM_KEYS)[number];

/** 레일 묶음 — 순서·소속 고정(스펙 §0 H2). 여섯 흐름이 정확히 한 번씩 나온다(테스트가 핀한다). */
export const STREAM_GROUPS: readonly { key: string; label: string; streams: readonly StreamKey[] }[] = [
  { key: "intake", label: "서재에 못 들어온 논문", streams: ["repair"] },
  { key: "identity", label: "누구·어디인지 모름", streams: ["author", "alias"] },
  { key: "links", label: "연결이 맞는지", streams: ["citation", "venue"] },
  { key: "vocabulary", label: "어휘 정리", streams: ["concept"] },
];

/**
 * 흐름별 고정 문구.
 *   label     레일·홈 판단 대기·/status 대기열의 이름
 *   question  카드 질문 한 문장(스펙 §2 "질문")
 *   effect    카드 아래 "판단하면: …" 한 줄 — 접두까지 담은 완성 문장이다(무대는 그대로 적는다)
 *   emptyNote 0건일 때 "진행할 목록 없음" 아래에 적는, 이 흐름이 무엇인지 한 줄(대기 술어를 사람 말로)
 *
 * repair의 question은 메타 확인 카드의 질문이다. 같은 흐름의 수집 복구 카드("왜 못 들어왔나")는 단계마다 근거가 달라
 * 카드가 단계별로 적는다(스펙 §2 repair 행의 두 질문 — 태스크 4).
 */
export const STREAM_META: Record<StreamKey, { label: string; question: string; effect: string; emptyNote: string }> = {
  repair: {
    label: "수집 복구·메타 확인",
    question: "이 서지가 이 PDF의 논문인가?",
    effect: "판단하면: 논문이 서재에 들어온다",
    // 술어 = getJourneyStage ∈ {repair, confirm_meta}(src/journey/stage.ts) — 실패·검토 대기·까닭 없이 PDF 없음 / 제목 검색 메타 미확인
    // + 대화 포착 unresolved(src/capture/ledger.ts UNRESOLVED_CAPTURE — Semantic Scholar도 모르는 포착, 2026-10-19). 서지만 있는 논문(공개 PDF를 얻지
    // 못한 논문 — 2026-11-25)은 기계가 끝낸 일이라 오지 않는다(여정 단계가 뺀다 — PDF는 논문 페이지에서 올린다).
    emptyNote: "수집에 실패했거나 검토를 기다리는 논문, PDF를 받다 멈춘 논문, 제목 검색으로 붙은 서지를 아직 확인하지 않은 논문, 대화에서 다뤘지만 Semantic Scholar에서 아직 찾지 못한 논문이 여기로 온다 — 공개 PDF가 없어 서지만 있는 논문은 오지 않는다",
  },
  author: {
    label: "저자 신원·소속",
    question: "이 S2 프로필이 서재의 이 저자인가?",
    effect: "판단하면: 프로필·지표와 저자 프로필 변화 카드가 풀린다",
    // 술어 둘(겹치지 않는다): 신원 = authors.identity_verdict = 'ambiguous'(저자 검증기 apply가 세운다 — src/verify/author/apply.ts) ·
    // 지금 소속 = 검증기가 출처로 확인하지 못한 저자(src/verify/author/affiliation-review.ts — 2026-11-16). 소속 카드는 질문·"판단하면" 줄을
    // 카드가 따로 적는다(src/app/inbox/author-card.tsx) — 위 question·effect는 신원 카드의 것.
    // + 셋째 카드(2026-11-18 — 저자 스펙 §17.4): 같은 사람일 수 있는 두 저자 — authors/pair-awaiting PAIR_AWAITING_USER(카드 표 author_merge_candidates).
    // 셋 다 사람에게 물을 만한 저자만(2026-11-24 — src/authors/worth-asking.ts: 팀 보고서 TEAM_REPORT_MIN_AUTHORS(30)명 이상을 뺀 서재 논문
    // WORTH_ASKING_MIN_PAPERS(3)편 이상 · 두 저자는 합쳐서). 나머지는 /status 한 줄에 수만 — import 0이라 숫자는 글자로 적고 테스트가 상수와 대조한다.
    emptyNote: "검증기가 S2 프로필과 같은 사람인지 확정하지 못한 저자, 지금 소속을 출처로 확인하지 못한 저자, 같은 사람인지 규칙만으로 정하지 못한 두 저자가 여기로 온다 — 저자 30명 이상인 논문(팀 보고서)을 빼고 서재 논문이 3편 이상인 저자만(두 저자는 합쳐서 · 나머지는 운영 상태에 수만 적는다)",
  },
  alias: {
    label: "소속 표기",
    question: "이 표기는 어느 기관인가?",
    effect: "판단하면: 그 표기가 기관 페이지·이동 그래프·저자 소속에 반영된다",
    // 술어 = institution_id IS NULL ∧ source='pending' ∧ verify_attempts ≥ INSTITUTION_VERIFY_MAX_ATTEMPTS.
    // "기관 아님" 판정(llm·manual)은 기계가 끝낸 것이라 여기 오지 않는다(스펙 H6).
    emptyNote: "자동 처리가 재시도 상한까지 실패해 어느 기관으로도 접지 못한 소속 표기가 여기로 온다",
  },
  citation: {
    label: "인용 확인",
    question: "이 참고문헌이 서재의 이 논문인가?",
    effect: "판단하면: 지도의 인용 선과 서재 내 피인용 수가 확정된다",
    // 술어 = citations.status = 'pending'(재구축이 certainty가 certain이 아닌 매칭을 pending으로 둔다 — src/citations/build.ts) 중 사람 차례
    // (src/citations/awaiting.ts citationAwaitingUser — verify.citation이 켜져 있으면 LLM이 못 정함·판정 못 함(시도 소진)·사람이 LLM 판정을
    // 취소한 것만, 꺼져 있으면 pending 전부 — 스펙 §7).
    emptyNote: "규칙과 LLM이 확정하지 못한 참고문헌 매칭이 여기로 온다",
  },
  venue: {
    label: "출처 확정",
    question: "이 논문은 어디에 실렸나?",
    effect: "판단하면: 그 논문이 지도의 출처 축과 출처 소식에 잡힌다",
    // 술어 = venue_id IS NULL ∧ map_status='active' ∧ isVenueCandidate 중 사람 차례(src/ops/venue-confirm.ts loadVenueGap의 awaitingUser —
    // verify.venue가 켜져 있으면 LLM이 끝내지 못한 것만, 스펙 §7 · 술어는 src/ops/venue-awaiting.ts) + 출처는 있는데 실린 해가 없는 논문 중
    // LLM이 못 정한 것(잡이 켜져 있을 때만 — 2026-11-19 isYearlessVenueTarget).
    // arXiv 전용·출처 문자열 없는 논문은 대기가 아니다(스펙 H6 — 원하면 하는 선택 목록).
    emptyNote: "출처 문자열은 있는데 정본 출처에 연결되지 않았고 LLM도 정하지 못한 지도 위 논문, 출처는 있는데 실린 해를 LLM이 찾지 못한 논문이 여기로 온다",
  },
  concept: {
    label: "개념 제안",
    question: "이 정리를 적용할까?",
    effect: "판단하면: 개념 페이지와 논문 링크가 바뀐다",
    // 술어 = listProposals(src/curate/proposals.ts) — 처음부터 자동으로 하지 않는 분리·폐기 + 안전장치가 강등한 병합·개명.
    emptyNote: "큐레이터가 자동으로 하지 않고 넘긴 개념 병합·개명·분리·폐기 제안이 여기로 온다",
  },
};

/** 인박스 주소 — 흐름 없이는 "/inbox"(첫 흐름은 화면이 고른다). */
export function inboxHref(stream?: StreamKey): string {
  return stream ? `/inbox?stream=${stream}` : "/inbox";
}

/** ?stream= 값 해석 — 여섯 키 밖(오타·옛 값·빈 값)은 null. */
export function parseStream(v: string | undefined): StreamKey | null {
  return v != null && (STREAM_KEYS as readonly string[]).includes(v) ? (v as StreamKey) : null;
}

/** 기계 차례 줄의 목적지 — LLM 검증 잡의 켜기·상한·[지금 실행]이 있는 곳(인용·출처 흐름 아래 줄 — 스펙 §7). */
export const LLM_TURN_HREF = "/status/jobs";

/** 수가 있는 첫 흐름(STREAM_KEYS 순서). 전부 0이면 첫 흐름 — 빈 상태도 자리는 같다(스펙 §3). */
export function firstStream(counts: Record<StreamKey, number>): StreamKey {
  return STREAM_KEYS.find((k) => counts[k] > 0) ?? STREAM_KEYS[0];
}
