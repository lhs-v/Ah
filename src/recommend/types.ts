/**
 * 추천 형(2026-10-21 추천 스펙 §1·§2·§3) — **타입만**. schema.ts가 jsonb 칸의 모양으로 `import type`한다(번들에서 지워진다 —
 * spotlight/types.ts 전례). 값은 vocab.ts, 계산은 profile.ts·pool.ts·rank.ts.
 */
import type { RecommendSlot, RecommendSource } from "./vocab";

/** 관심 중심의 종류(스펙 §1 표) — anchor_task·anchor_concept = 앵커(태스크·개념) · topic = 대화 포착 주제 · recent = 최근 서재 · behavior = 행동. */
export type CentroidKind = "anchor_task" | "anchor_concept" | "topic" | "recent" | "behavior";

/**
 * 관심 중심 하나. vector는 **centered**(서재 평균 mean을 뺀 값 — 앵커 사이클의 교훈: 서재 논문끼리 plain cosine이 0.8 이상).
 * paperIds = 중심의 재료 논문(벡터 있는 것만). seedPaperId = S2 추천 API에 넣을 대표 논문(앵커: 연결 논문 중 인용 최다 · 주제: 최근 포착 논문 —
 * s2_id가 있는 것만; recent·behavior는 null). at = 주제의 마지막 포착 시각(ISO — 이유 문구 "(10-20)").
 */
export type Centroid = {
  id: string;
  kind: CentroidKind;
  label: string;
  vector: number[];
  weight: number;
  paperIds: string[];
  seedPaperId: string | null;
  at: string | null;
};

/** 관심 모델(스펙 §1) — mean = 서재 임베딩 평균(원 척도), centroids = 중심 묶음. 중심이 0개면 빈 프로필(구조 점수만으로 뽑는다).
 *  newTopics(2묶음 B — 스펙 §0 주제 트리거) = 계산 때 "새 주제"로 판정된 포착 주제 중심 id(profile.ts NEW_TOPIC_*). 칸이 생기기 전의 캐시엔 없다. */
export type InterestProfile = { computedAt: string; model: string; mean: number[]; centroids: Centroid[]; newTopics?: string[] };

/** 묶음에 남기는 프로필 스냅숏(recommendation_batches.profile) — 벡터는 빼고 중심·가중만(재현·진단용 — 한 묶음 수 KB). */
export type ProfileSnapshot = {
  computedAt: string;
  centroids: { id: string; kind: CentroidKind; label: string; weight: number; papers: number }[];
  /** 주제 트리거 묶음(2묶음 B)이 순위에 쓴 중심 하나 — 그 중심만으로 뽑았다. 그 밖의 묶음엔 없다. */
  focus?: string;
};

/** LLM 가점(2묶음 A — 스펙 §5b, recommendation_candidates.llm_hint) — 그 과제의 서재 방법과 **다른** 접근인가(otherApproach)와 그 접근 한 줄
 *  (approach — "서재는 … — 이 논문은 …" 꼴의 한국어). centroidId = 물은 과제 중심 · at = 물은 시각(ISO — 7일 안이면 다시 묻지 않는다). */
export type LlmHint = { otherApproach: boolean; approach: string; centroidId: string; at: string };

/** 후보의 원천별 재료(recommendation_candidates.sources) — kinds = 이번에 걸린 원천들, citers = 서재 몇 편이 인용(빈틈),
 *  citedBy = 서재 몇 편을 인용(피인용), seedPaperId = S2 추천의 대표 논문(서재 논문 id — 여럿이면 첫 것). */
export type CandidateSources = { kinds: RecommendSource[]; citers: number; citedBy: number; seedPaperId: string | null };

/** 한 편이 그 자리에 뽑힌 근거(recommendations.components) — /recommend 요인 표가 읽는다.
 *  interest = 가중 관심 점수(max_c w_c·cos) · similarity = 이긴 중심과의 centered cosine(가중 전 — 이유 문구의 숫자) ·
 *  structural = 구조 점수(원천별 합) · velocity = 인용 속도(주당) · slotFallback = 이 자리를 채우지 못해 활용으로 메운 원래 자리. */
export type PickComponents = {
  interest: number;
  similarity: number;
  structural: number;
  velocity: number | null;
  centroidId: string | null;
  centroidLabel: string | null;
  centroidKind: CentroidKind | null;
  sources: CandidateSources;
  taskAffinity: number;
  methodAffinity: number;
  titleOnly: boolean;
  slotFallback?: Exclude<RecommendSlot, "exploit">;
  /** 다른 방법 자리에서 LLM 가점(×1.5)을 받았으면 그 접근 한 줄(2묶음 A). 그 밖엔 없다. */
  llmApproach?: string;
  /** 풀 안 백분위(0~1) — 구조 점수·인용 속도(2묶음 E: /recommend 자리별 지표 열 "구조 pct 72"·"속도 pct 85"). 칸이 생기기 전 행엔 없다. */
  pctStructural?: number;
  pctVelocity?: number;
};
