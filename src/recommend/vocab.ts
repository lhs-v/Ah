/**
 * 추천 어휘(2026-10-21 "추천 — 관심 모델 기반" 스펙 §2·§3·§5b) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 후보 풀·원장 표의 TS enum(schema.ts)·순위(rank.ts)·잡 러너·홈 블록·/recommend가 같은 값을 본다.
 * schema.ts가 상대 경로("../recommend/vocab")로 읽으므로 import 0이다(drizzle-kit은 `@/` 별칭을 못 푼다 —
 * src/capture/vocab.ts·src/spotlight/kinds.ts 전례). "use client" 화면도 이 모듈을 값으로 읽는다.
 */

/** 후보의 원천(스펙 §2·§5b) — gap = 서재 참고문헌 빈틈 · reception = 서재 논문을 인용한 밖 논문 · s2rec = S2 추천 API ·
 *  search = 과제 중심 이름으로 S2 검색(최근 2년 — 그래프 밖, 2묶음 A). */
export const RECOMMEND_SOURCES = ["gap", "reception", "s2rec", "search"] as const;
export type RecommendSource = (typeof RECOMMEND_SOURCES)[number];

/** 후보를 순위에서 뺀 사유 — in_library = 서재에 있음(s2_id·arxiv_id) · dismissed = 지난 묶음에서 [관심 없음] · withdrawn = 철회 표기. */
export const RECOMMEND_EXCLUDED = ["in_library", "dismissed", "withdrawn"] as const;
export type RecommendExcluded = (typeof RECOMMEND_EXCLUDED)[number];

/** 묶음이 생긴 까닭(스펙 §0·§5) — weekly = 주기 회차 · consumed = 소비 트리거 · topic = 주제 트리거 · manual = [새로 뽑기].
 *  consumed·topic은 2묶음 범위라 지금은 쓰는 곳이 없다(어휘만 먼저 — text enum이라 DDL이 없다). */
export const RECOMMEND_TRIGGERS = ["weekly", "consumed", "topic", "manual"] as const;
export type RecommendTrigger = (typeof RECOMMEND_TRIGGERS)[number];

/** 묶음의 자리(스펙 §5b 3 + 1 + 1) — exploit = 지금 관심에 가장 가까움 · other_method = 같은 과제·다른 방법 · momentum = 분야의 흐름. */
export const RECOMMEND_SLOTS = ["exploit", "other_method", "momentum"] as const;
export type RecommendSlot = (typeof RECOMMEND_SLOTS)[number];

/** 사람이 한 행동 — collected = [+ 수집] · dismissed = [관심 없음]. null = 미처리. */
export const RECOMMEND_ACTIONS = ["collected", "dismissed"] as const;
export type RecommendAction = (typeof RECOMMEND_ACTIONS)[number];

/** 바깥 논문 링크 — arXiv가 있으면 abs, 없으면 S2 논문 페이지(홈 블록·/recommend가 새 탭으로 연다). 서버·클라 공용(순수). */
export function outsideHref(r: { s2Id: string; arxivId: string | null }): string {
  return r.arxivId ? `https://arxiv.org/abs/${r.arxivId}` : `https://www.semanticscholar.org/paper/${r.s2Id}`;
}

/** 화면 낱말 — /recommend 표의 자리·트리거 칸. */
export const SLOT_LABEL: Record<RecommendSlot, string> = { exploit: "활용", other_method: "같은 과제·다른 방법", momentum: "흐름" };
export const TRIGGER_LABEL: Record<RecommendTrigger, string> = { weekly: "주기", consumed: "소비", topic: "주제", manual: "수동" };
