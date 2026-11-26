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

/** "확정된 인용"의 상태 — 자동 확정(auto)과 사람이 승인한 것(approved). 사람이 거절한 것(rejected)·판정 대기(pending)는
 *  세지 않는다. status 술어는 이 한 벌이다(두 벌이면 같은 논문의 "서재 N편이 인용"이 화면마다 갈린다): 계보·서재 내 피인용 수·
 *  그래프·노트 문맥은 이것만, 지도(entity-map/load)의 선·학회 렌즈(venue-lens)는 status는 같고 여기에 tier='load'를 더 건다.
 *  서재 인용 수(논문·사람·기관 — citations/library-cited-by.ts 한 셈)는 tier를 가리지 않는다. */
export const CONFIRMED_CITATION_STATUSES = ["auto", "approved"] as const;

/** 명목 확정의 "맥락 절" — 언급이 이 절들에만 있으면 배경 인용의 긍정 증거(2026-09-24 사용자 결정). `other`는 미지라 제외. */
export const NOMINAL_CONTEXT_SECTIONS: readonly Section[] = ["intro", "related"];

/** 강멘션 = method·experiment 절 언급 또는 MENTION_STRONG_COUNT회 이상 — decideTier와 화면 칩(계보 카드·인용 검토)이
 *  같은 술어를 쓴다(audit A32: 사본이 리터럴 3으로 상수를 우회했다). type-only import라 클라 번들에서도 안전하다. */
export function isStrongMention(sections: readonly string[], mentionCount: number): boolean {
  return sections.some((x) => x === "method" || x === "experiment") || mentionCount >= MENTION_STRONG_COUNT;
}

/** 강멘션 절 표기(서지 관용 — method 우선, 다음 experiment). 칩 라벨 "Mentions N·Methods§" 꼬리. */
export function mentionSuffix(sections: readonly string[]): string {
  return sections.includes("method") ? " ·Methods§" : sections.includes("experiment") ? " ·Exp§" : "";
}

/** 하중 = influential ∨ methodology ∨ 멘션 강함. grade = 성립 신호 수(1~3, 시각 §3.3).
 * 삼각형은 단독 판정 금지(이중 조건): 빗변 && 신호 전무일 때만 명목 확정.
 * 명목 확정(needsLlm=false)의 긍정 증거 3갈래 — 하중 신호가 전무할 때만 본다:
 *  ① 빗변(구조 증거) ② S2 intent `background`(methodology→load의 대칭 갈래) ③ 언급이 intro·related 절에만 있음.
 *  2026-09-24 실측(회색지대 50쌍 → 구 Ollama 판정 49쌍 nominal): ②·③이 24쌍이라 규칙으로 흡수했다.
 * needsLlm: 하중 신호도 명목 증거도 없어 판단 근거가 진공인 회색지대만 true. 이름은 역사(구 judge 잡의 후보 표지 — 2026-09-24
 *  은퇴)이고 지금 뜻은 "규칙 미판정": 컬럼은 nominal(auto)로 두고 인박스 인용 확인 흐름의 중요도 카드(src/inbox/load-citation.ts —
 *  선택)가 이 표지를 골라 사람이 올린다. */
export function decideTier(s: TierSignals): TierResult {
  const sigInfluential = s.influential;
  const sigMethod = s.intents.includes("methodology");
  const sigMention = isStrongMention(s.sections, s.mentionCount);
  const grade = [sigInfluential, sigMethod, sigMention].filter(Boolean).length;
  if (grade > 0) return { tier: "load", grade, needsLlm: false };
  // 하중 신호 전무: 명목 증거가 하나라도 있으면 확정(§2.4 이중 조건 — 구조·증거 모두 부정), 없으면 회색지대
  const bgIntent = s.intents.includes("background");
  const contextOnly = s.mentionCount > 0 && s.sections.length > 0 && s.sections.every((x) => NOMINAL_CONTEXT_SECTIONS.includes(x));
  return { tier: "nominal", grade: 0, needsLlm: !(s.triangleImplied || bgIntent || contextOnly) };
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
