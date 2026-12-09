/**
 * 모델 추천표 — 저장소 기본값(호출 종류 설계 §5.1). 종류마다 공급자별 (모델 · effort)과 그것을 고른 한 줄 근거다.
 *
 * 값은 model-recommendations.json에 있다 — 그 파일은 모델 비교의 결과를 싣는다. 사람이 손으로 맞추지 않고 비교를 다시 돌려 바꾼다(바뀌면 커밋으로 남고, 무엇이 왜 바뀌었는지는
 * 커밋 메시지에 쓴다). 이 파일은 거기에 타입을 씌우고 한 칸을 찾는 함수 하나를 준다.
 * 해석 순서에서 이 표는 셋째 층이다: 종류 칸 → 집 잡 칸 → **추천표** → 전역 칸(§5 — 해석은 policy.ts 한 자리). 사람이 칸을 비워 두면 이 표를
 * 따르므로 새 설치본도 운영도 같은 값으로 돌고, DB에는 사람이 다르게 둔 값만 남는다.
 *
 * - 주 공급자는 대개 정하지 않는다(전역 칸). 정할 때는 primary 칸에 적고, 그 종류의 폴백 공급자도 fallback 칸에 함께 적는다(§13.3 — 지금은 agy 일곱 종류 · 폴백 codex).
 *   공급자 셋(claude · codex · agy)은 시스템에서 같은 줄이다 — 어느 공급자를 어느 종류에 먼저 두나는 이 표(저장소 기본값)와 사람이 둔 칸이 정하고, 코드에는 짝 표가 없다.
 * - 칸이 없는 것이 정상이다. 기관 프로필 쓰기(institution-profile)는 재지 못해 줄이 없다 — 전역 칸을 따른다.
 * - 한 시험에서 함께 잰 종류(저자 지금 소속 · 실린 해)는 따로 잰 값이 아니다 — why에 그렇게 적혀 있다.
 * - 공급자마다 칸을 둔다(설치본마다 주 공급자가 다르다 — 주 공급자의 칸이 주 호출에, 폴백 공급자의 칸이 폴백에 붙는다).
 * - claude 칸은 별칭(sonnet · opus)이다. 비교 때 실제로 답한 id를 answeredIds에 적어, 별칭이 다른 모델로 옮겨 가면 알린다(§7.3).
 * - 어휘는 여기서 확인하지 않는다. 추천 모델이 어휘(llm-vocab.ts)에서 사라졌는지는 해석기가 보고, 그 층을 건너뛰어 전역 칸을 쓰며
 *   화면에 알린다(§5.1 "쓸 수 없는 추천"). 지금 표가 어휘 안인지는 tests/jobs/model-recommendations.test.ts가 핀한다.
 *
 * ⚠ "use client" 화면이 읽는다(§7.3 "고른 근거" · 새 모델 알림) — 값 import 금지(drizzle·@/db). 읽는 것은 JSON과 타입뿐이다
 * (tests/jobs/registry-meta.test.ts "클라 번들 규율"이 소스를 읽어 핀한다).
 */
import type { CallKindId } from "./call-kind-ids";
import type { LlmProvider } from "./llm-vocab";
import data from "./model-recommendations.json";

/** 추천 한 칸 — 이 종류를 이 공급자로 부를 때의 모델 · effort(그 공급자 어휘의 값)와 고른 근거 한 줄(화면 "고른 근거"가 그대로 보인다). */
export type RecommendedSlot = { model: string; effort: string; why: string };

export type ModelRecommendations = {
  /** 비교한 날(절대 날짜) — 화면이 "추천 2026-12-05"로 적는다. */
  comparedAt: string;
  /** 근거 보고서 경로(git 밖 reports/) — 화면이 한 줄 근거와 함께 적는다. */
  report: string;
  /** 비교에 든 모델 — 목록에 이 밖의 모델이 생기면 "비교에 없던 새 모델"이다(§7.3). */
  compared: Record<LlmProvider, readonly string[]>;
  /** 비교 때 별칭이 실제로 가리킨 모델 id(별칭을 쓰는 claude만) — 지금 별칭이 가리키는 모델이 다르면 알린다(§7.3). */
  answeredIds: { claude: Record<string, string> };
  /** 종류 → 공급자 → 추천. 종류 줄이나 공급자 칸이 없는 것이 정상이다(전역 칸을 따른다). */
  kinds: Partial<Record<CallKindId, Partial<Record<LlmProvider, RecommendedSlot>>>>;
  /** 종류 → 추천 주 공급자(호출 종류 설계 §13.3). 지금은 agy 일곱 종류다 — 나머지는 전역 주 공급자(설치본이 가진 CLI로 사람이 고른 값)를 따른다.
   *  해석 순서: 종류 칸 → 집 잡 칸 → **이 칸** → 전역 칸(policy.ts resolveCallPolicy). 이 칸이 가리키는 공급자의 kinds 칸이 그 종류의 주 칸이 된다. */
  primary: Partial<Record<CallKindId, LlmProvider>>;
  /** 종류 → 추천 폴백 공급자(§13.3) — 주 공급자와 같은 자리에서 함께 적는다. 해석은 종류 칸 → 집 잡 칸 → **이 칸** → 전역 폴백 → 전역 주 가운데 처음으로 주와 다른 공급자다
   *  (policy.ts fallbackProviderOf). 없으면 전역 폴백을 따른다. */
  fallback?: Partial<Record<CallKindId, LlmProvider>>;
  /** 추천 주 공급자를 고른 근거 한 줄(화면 · 문서가 읽는다). */
  primaryWhy?: string;
};

export const RECOMMENDATIONS: ModelRecommendations = data as ModelRecommendations;

/** 그 종류를 그 공급자로 부를 때의 추천. 없으면 null — 어휘 확인은 하지 않는다(위 설명: 해석기가 어휘 밖 추천을 건너뛰고 알린다).
 *  `recs`는 해석기 테스트가 고정 표를 끼우는 자리다(운영은 기본값 RECOMMENDATIONS). */
export function recommendationFor(kind: CallKindId, provider: LlmProvider, recs: ModelRecommendations = RECOMMENDATIONS): RecommendedSlot | null {
  return recs.kinds[kind]?.[provider] ?? null;
}

/** 그 종류의 추천 주 공급자 — 없으면 null(전역 주 공급자를 따른다). 어휘 확인은 하지 않는다(isLlmProvider는 해석기가 본다). */
export function recommendedPrimary(kind: CallKindId, recs: ModelRecommendations = RECOMMENDATIONS): LlmProvider | null {
  return recs.primary?.[kind] ?? null;
}

/** 그 종류의 추천 폴백 공급자 — 없으면 null(전역 폴백을 따른다). 주와 같은지는 해석기가 본다(같으면 그 층을 건너뛴다). */
export function recommendedFallback(kind: CallKindId, recs: ModelRecommendations = RECOMMENDATIONS): LlmProvider | null {
  return recs.fallback?.[kind] ?? null;
}
