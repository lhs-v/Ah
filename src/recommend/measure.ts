/**
 * 추천 측정 한 줄(2026-10-21 추천 스펙 §6) — /recommend 머리. 지난 묶음 N개의 수집률·무시율·자리별 수집률. **순수**(입력 = 묶음 요약 + 행).
 * 자리를 못 채워 활용으로 메운 편(slotFallback)은 slot = exploit이라 활용에 센다 — 그 자리가 실제로 낸 편만 탐색 자리의 수집률이 된다.
 * 묶음이 기준 수(MEASURE_BATCHES)보다 적으면 그 사실을 앞에 적는다 — 비율이 몇 편에서 나왔는지 숨기지 않는다.
 */
import { RECOMMEND_SLOTS, SLOT_LABEL, type RecommendAction, type RecommendSlot } from "./vocab";

/** 측정 창 — 지난 4묶음(스펙 §6). */
export const MEASURE_BATCHES = 4;

const pct = (n: number, d: number) => `${Math.round((n / d) * 100)}%`;

export function measureLine(rows: readonly { slot: RecommendSlot; action: RecommendAction | null }[], batches: number): string {
  if (batches === 0) return "아직 묶음이 없습니다 — [새로 뽑기]나 주기 회차(7일)가 첫 묶음을 만든다.";
  const total = rows.length;
  const collected = rows.filter((r) => r.action === "collected").length;
  const dismissed = rows.filter((r) => r.action === "dismissed").length;
  const head = batches < MEASURE_BATCHES ? `아직 묶음 ${batches}개(${total}편)` : `지난 ${batches}묶음(${total}편)`;
  if (total === 0) return `${head} — 측정할 편이 없다.`;
  const bySlot = RECOMMEND_SLOTS.map((slot) => {
    const of = rows.filter((r) => r.slot === slot);
    return of.length === 0 ? `${SLOT_LABEL[slot]} —` : `${SLOT_LABEL[slot]} ${of.filter((r) => r.action === "collected").length}/${of.length}`;
  });
  return `${head} — 수집 ${collected}편(${pct(collected, total)}) · 무시 ${dismissed}편(${pct(dismissed, total)}) · 자리별 수집 ${bySlot.join(" · ")}`;
}
