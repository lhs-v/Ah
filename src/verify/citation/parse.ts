/**
 * 인용 verdict 파서(2026-10-04 인박스 스펙 §7) — **던지지 않고 빈손(null) 착지**(verifier.ts 파서 계약 · 기관 승격 파서 동형).
 * 묶음의 쌍 대조 키 목록은 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다(keys[i] = 쌍 P<i+1>의 대조 키 — select.ts pairCheckKeyOf).
 * pairs[] 각 항목 `{id: "P<n>", key, verdict, reason}` — 다음은 **그 항목만** 버린다(dropped로 세어 결과 로그에 실린다):
 *   · id가 `P<n>` 꼴이 아님(맨 숫자 17 같은 답 — 발췌 속 참고문헌 번호와 헷갈린 것) · n이 1..묶음 크기 밖 · 같은 id 둘째 항목
 *   · key가 그 쌍의 대조 키와 다름(번호를 다른 쌍과 헷갈린 답 — 어떤 쌍에도 적용하지 않는다)
 *   · verdict 어휘 밖 · reason 없음.
 * reason은 앞뒤 공백을 걷고 CITATION_REASON_MAX자로 자른다(벤치마크 검증기와 같은 상한 — 화면 한 줄·jsonb 크기).
 * 읽힌 항목이 하나도 없으면 null(→ 러너 unparsed · noteAttempt가 묶음 쌍 전부 attempts+1).
 * 일부만 읽히면 그 쌍만 적용되고, 답이 없는(버려진) 쌍은 인입이 "못 읽음"으로 attempts+1 한다(apply.ts).
 */
import { extractJson } from "@/notes/types";

export const CITATION_VERDICTS = ["same", "different", "unsure"] as const;
export type CitationVerdictKind = (typeof CITATION_VERDICTS)[number];
/** 사유 길이 상한(src/verify/benchmark/parse.ts의 reason slice와 같은 값). */
export const CITATION_REASON_MAX = 300;

export type CitationDecision = { index: number; key: string; verdict: CitationVerdictKind; reason: string };
export type CitationVerdict = { decisions: CitationDecision[]; dropped: number };
export type ParseCitationVerdictCtx = { keys: readonly string[] };

const PAIR_ID = /^P(\d+)$/i;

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
    const m = typeof d?.id === "string" ? PAIR_ID.exec(d.id.trim()) : null;
    const index = m ? Number(m[1]) : NaN;
    const key = typeof d?.key === "string" ? d.key.trim() : "";
    const verdict = d?.verdict;
    const reason = typeof d?.reason === "string" ? d.reason.trim().slice(0, CITATION_REASON_MAX) : "";
    const ok = Number.isInteger(index) && index >= 1 && index <= ctx.keys.length && !seen.has(index)
      && key === ctx.keys[index - 1]
      && typeof verdict === "string" && (CITATION_VERDICTS as readonly string[]).includes(verdict) && reason !== "";
    if (!ok) { dropped++; continue; }
    seen.add(index);
    decisions.push({ index, key, verdict: verdict as CitationVerdictKind, reason });
  }
  return decisions.length === 0 ? null : { decisions, dropped };
}
