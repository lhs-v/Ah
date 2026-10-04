/**
 * 인용 verdict 파서(2026-10-04 인박스 스펙 §7) — **던지지 않고 빈손(null) 착지**(verifier.ts 파서 계약 · 기관 승격 파서 동형).
 * 묶음 크기는 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다.
 * pairs[] 각 항목 `{id, verdict, reason}` — id가 1..size 정수가 아님·같은 id 둘째 항목·verdict 어휘 밖·reason 없음은 **그 항목만** 버린다
 * (dropped로 세어 결과 로그에 실린다). 읽힌 항목이 하나도 없으면 null(→ 러너 unparsed · noteAttempt가 묶음 쌍 전부 attempts+1).
 * 일부만 읽히면 그 쌍만 적용되고, 답이 없는 쌍은 인입이 "못 읽음"으로 attempts+1 한다(apply.ts).
 */
import { extractJson } from "@/notes/types";

export const CITATION_VERDICTS = ["same", "different", "unsure"] as const;
export type CitationVerdictKind = (typeof CITATION_VERDICTS)[number];

export type CitationDecision = { index: number; verdict: CitationVerdictKind; reason: string };
export type CitationVerdict = { decisions: CitationDecision[]; dropped: number };
export type ParseCitationVerdictCtx = { size: number };

export function parseCitationVerdict(raw: string, ctx: ParseCitationVerdictCtx): CitationVerdict | null {
  let j: unknown;
  try {
    j = extractJson(raw);
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null;
  const items = (j as Record<string, unknown>).pairs;
  if (!Array.isArray(items)) return null;
  const seen = new Set<number>();
  const decisions: CitationDecision[] = [];
  let dropped = 0;
  for (const it of items) {
    const d = it != null && typeof it === "object" && !Array.isArray(it) ? (it as Record<string, unknown>) : null;
    const index = typeof d?.id === "number" ? d.id : typeof d?.id === "string" && /^\d+$/.test(d.id) ? Number(d.id) : NaN;
    const verdict = d?.verdict;
    const reason = typeof d?.reason === "string" ? d.reason.trim() : "";
    const ok = Number.isInteger(index) && index >= 1 && index <= ctx.size && !seen.has(index)
      && typeof verdict === "string" && (CITATION_VERDICTS as readonly string[]).includes(verdict) && reason !== "";
    if (!ok) { dropped++; continue; }
    seen.add(index);
    decisions.push({ index, verdict: verdict as CitationVerdictKind, reason });
  }
  return decisions.length === 0 ? null : { decisions, dropped };
}
