/**
 * 추천 측정 한 줄(2026-10-21 추천 스펙 §6) — /recommend 머리. 지난 묶음 N개의 수집률·무시율·자리별 수집률. **순수**(입력 = 묶음 요약 + 행).
 * 자리를 못 채워 활용으로 메운 편(slotFallback)은 slot = exploit이라 활용에 센다 — 그 자리가 실제로 낸 편만 탐색 자리의 수집률이 된다.
 * 묶음이 기준 수(MEASURE_BATCHES)보다 적으면 그 사실을 앞에 적는다 — 비율이 몇 편에서 나왔는지 숨기지 않는다.
 */
import { RECOMMEND_SLOTS, SLOT_LABEL, type RecommendAction, type RecommendSlot } from "./vocab";
import type { PickComponents } from "./types";

const f2 = (x: number) => x.toFixed(2);
/** 백분위(0~1) → "72"(정수). 칸이 생기기 전(2묶음 E 이전) 행은 "—" — 지어내지 않는다. */
const pctText = (x: number | undefined) => (x == null || !Number.isFinite(x) ? "—" : String(Math.round(x * 100)));

/**
 * /recommend "이번 묶음" 표의 자리별 지표 한 칸(2026-10-21 추천 2묶음 E) — 점수는 자리마다 뜻이 달라(흐름 = 인용 속도, 다른 방법 = 과제 축 × 속도)
 * 한 열에 섞으면 견줄 수 없다. 그 자리가 실제로 잰 값을 그 자리의 말로 적는다(**순수**):
 *   활용        "관심 0.56 · 구조 pct 72"            — 가중 관심 · 구조 점수의 풀 안 백분위
 *   다른 방법   "과제 0.41 / 방법 0.12 · 속도 pct 85" — 과제 축 / 방법 축(가중 전 코사인) · 인용 속도 백분위
 *   흐름        "속도 +15.5/주 · 관심 0.34"          — 주당 인용 증가 · 가중 관심
 * 자리를 못 채워 활용으로 메운 편(slotFallback)은 slot = exploit이라 활용의 지표다.
 */
export function pickMetric(slot: RecommendSlot, c: Pick<PickComponents, "interest" | "taskAffinity" | "methodAffinity" | "velocity" | "pctStructural" | "pctVelocity">): string {
  if (slot === "other_method") return `과제 ${f2(c.taskAffinity)} / 방법 ${f2(c.methodAffinity)} · 속도 pct ${pctText(c.pctVelocity)}`;
  if (slot === "momentum") {
    const v = c.velocity == null ? "—" : `${c.velocity >= 0 ? "+" : ""}${c.velocity.toFixed(1)}/주`;
    return `속도 ${v} · 관심 ${f2(c.interest)}`;
  }
  return `관심 ${f2(c.interest)} · 구조 pct ${pctText(c.pctStructural)}`;
}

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
