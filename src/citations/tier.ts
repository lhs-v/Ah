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

/** 하중 = influential ∨ methodology ∨ 멘션 강함. grade = 성립 신호 수(1~3, 시각 §3.3).
 * 삼각형은 단독 판정 금지(이중 조건): 빗변 && 신호 전무일 때만 명목 확정.
 * needsLlm: 신호도 없고 구조 증거(빗변)도 없어 판단 근거가 진공인 회색지대만 true. */
export function decideTier(s: TierSignals): TierResult {
  const sigInfluential = s.influential;
  const sigMethod = s.intents.includes("methodology");
  const sigMention = s.sections.some((x) => x === "method" || x === "experiment") || s.mentionCount >= MENTION_STRONG_COUNT;
  const grade = [sigInfluential, sigMethod, sigMention].filter(Boolean).length;
  if (grade > 0) return { tier: "load", grade, needsLlm: false };
  // 신호 전무: 빗변이면 명목 확정(구조+증거 모두 부정 — §2.4 이중 조건 충족), 아니면 회색지대
  return { tier: "nominal", grade: 0, needsLlm: !s.triangleImplied };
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
