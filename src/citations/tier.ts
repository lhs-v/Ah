import type { Section } from "./structure";

export const MENTION_STRONG_COUNT = 3; // 초기값 — 운용 보정 대상 (스펙 §11)

export type TierSignals = {
  influential: boolean;
  intents: string[];
  mentionCount: number;
  sections: Section[]; // citation_mentions의 section 집합 (Section 유니온으로 조임 — build가 흘려보냄)
  triangleImplied: boolean;
};
export type TierResult = { tier: "load" | "nominal"; grade: number; needsLlm: boolean };

/** 명목 확정의 "맥락 절" — 언급이 이 절들에만 있으면 배경 인용의 긍정 증거(2026-09-24 사용자 결정). `other`는 미지라 제외. */
export const NOMINAL_CONTEXT_SECTIONS: readonly Section[] = ["intro", "related"];

/** 하중 = influential ∨ methodology ∨ 멘션 강함. grade = 성립 신호 수(1~3, 시각 §3.3).
 * 삼각형은 단독 판정 금지(이중 조건): 빗변 && 신호 전무일 때만 명목 확정.
 * 명목 확정(needsLlm=false)의 긍정 증거 3갈래 — 하중 신호가 전무할 때만 본다:
 *  ① 빗변(구조 증거) ② S2 intent `background`(methodology→load의 대칭 갈래) ③ 언급이 intro·related 절에만 있음.
 *  2026-09-24 실측(회색지대 50쌍 → LLM 판정 49쌍 nominal): ②·③이 24쌍이라 규칙으로 흡수, 진공 25쌍만 LLM에 남긴다.
 * needsLlm: 하중 신호도 명목 증거도 없어 판단 근거가 진공인 회색지대만 true. */
export function decideTier(s: TierSignals): TierResult {
  const sigInfluential = s.influential;
  const sigMethod = s.intents.includes("methodology");
  const sigMention = s.sections.some((x) => x === "method" || x === "experiment") || s.mentionCount >= MENTION_STRONG_COUNT;
  const grade = [sigInfluential, sigMethod, sigMention].filter(Boolean).length;
  if (grade > 0) return { tier: "load", grade, needsLlm: false };
  // 하중 신호 전무: 명목 증거가 하나라도 있으면 확정(§2.4 이중 조건 — 구조·증거 모두 부정), 없으면 회색지대
  const bgIntent = s.intents.includes("background");
  const contextOnly = s.mentionCount > 0 && s.sections.length > 0 && s.sections.every((x) => NOMINAL_CONTEXT_SECTIONS.includes(x));
  return { tier: "nominal", grade: 0, needsLlm: !(s.triangleImplied || bgIntent || contextOnly) };
}

/** LLM 판정 적용 임계 — load 판정은 이 값 이상이어야 적용, 미만은 사람 검토(pending)로 승격. */
export const JUDGE_APPLY_CONFIDENCE = 0.7;

/** LLM 판정이 자동 적용되는가(judgeBatch와 rebuild 보존 분기가 **이 하나**를 쓴다 — 규칙이 바뀌면 옛 promoted 행도
 *  rebuild가 같은 규칙으로 되읽는다). nominal은 컬럼 기본값이라 확신과 무관하게 적용 — 낮은 확신의 nominal을
 *  사람에게 보내도 바뀌는 것이 없다(2026-09-24 실측: 판정 50건 중 46건이 0.3~0.6 nominal로 인박스행). load만 문턱. */
export function verdictApplies(v: { tier: "load" | "nominal"; confidence: number }): boolean {
  return v.tier === "nominal" || v.confidence >= JUDGE_APPLY_CONFIDENCE;
}

/** 방향쌍 목록에서 "A→C가 A→B→C 2홉으로도 도달되는" 빗변 집합("citing|cited" 키). */
export function computeTriangleImplied(pairs: [string, string][]): Set<string> {
  const out = new Set<string>();
  const outAdj = new Map<string, Set<string>>();
  for (const [a, b] of pairs) {
    if (a === b) continue; // self-loop 방어 — 자기 인용은 삼각형 성립에 무의미(무한 빗변 오탐 차단)
    if (!outAdj.has(a)) outAdj.set(a, new Set());
    outAdj.get(a)!.add(b);
  }
  for (const [a, c] of pairs) {
    for (const b of outAdj.get(a) ?? []) {
      if (b !== c && outAdj.get(b)?.has(c)) { out.add(`${a}|${c}`); break; }
    }
  }
  return out;
}
