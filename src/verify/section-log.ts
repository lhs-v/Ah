/**
 * 검증기 회차 로그 줄의 칸 조각(2026-12-02 — 사용자 "바꿀 것 없음이야 찾을 수 없음이야"): 칸마다 눈여겨볼 갈래만 칸 이름과 함께 —
 * 찾지 못함(not_found — 처음 쓰는 칸에 쓸 자료가 없다는 답) · 버림(판정 없음 — 이유 없는 본문·한국어가 아닌 글 등). 평소 회차(씀·바꿀 것 없음)의
 * 로그 바이트는 그대로다. 갈래는 저장이 칸마다 채운다(section-write.ts applySectionProposals opts.outcomes). 칸 이름은 화면 정본(entity-labels).
 */
import { SECTION_KEYS } from "@/db/schema";
import type { SectionKey } from "@/classify/entity-description";
import type { SectionOutcome } from "@/classify/section-write";
import { INTRO_HEAD, SECTION_LABEL_BY_KIND } from "@/app/entity-labels";

export type SectionOutcomes = Partial<Record<SectionKey, SectionOutcome>>;

export function sectionOutcomeParts(kind: "author" | "institution", outcomes: SectionOutcomes | undefined): string[] {
  if (outcomes == null) return [];
  const name = (k: SectionKey) => (k === "definition" ? INTRO_HEAD : SECTION_LABEL_BY_KIND[kind][k]);
  return SECTION_KEYS.flatMap((k) => {
    const o = outcomes[k];
    return o === "not_found" ? [`${name(k)} 찾지 못함`] : o === "unparsed" ? [`${name(k)} 버림`] : [];
  });
}
