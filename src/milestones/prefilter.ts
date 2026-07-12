import type { PaperSignal } from "./types";

/** prefilter가 필요한 제안 이력의 최소 형태 (milestone_proposals 행의 부분집합). */
export type ProposalHistoryItem = {
  paperId: string | null;
  action: "promote" | "demote" | "add";
  status: "pending" | "approved" | "rejected";
  evidence: Record<string, unknown>;
  createdAt: Date;
};

export type PrefilterResult = { promote: PaperSignal[]; demote: PaperSignal[] };

// 스펙 §4.3 정제: 후보 상한 20 = 신호 상위 15 ∪ award/direction 상위 보충 5.
// (스펙 원문 "상위 15 + award/direction 전부"는 현 코퍼스에서 ~55편이 되어
//  같은 절의 num_ctx 32768 상한 원칙과 충돌 — 취지인 프롬프트 상한을 우선한다.)
const TOP_K = 15;
const PROMOTE_CAP = 20;
const LANE_QUOTA = 2; // 레인당 최소 보장 — 전역 top-K의 레인 편향 수리 (스펙 §6.5, 첫 제안 8건 전원 LLM 실측)

const strength = (s: { degree: number; reception: number }) => s.degree + s.reception;

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 재제안 가드 (스펙 §4.2): 같은 논문·같은 action의 '가장 최근 거절' evidence 대비
 * 신호가 해당 방향(승격=증가, 강등=감소)으로 |Δ|/max(then,1) ≥ 0.5 변해야 재후보. */
function passesReproposalGuard(
  s: PaperSignal,
  action: "promote" | "demote",
  history: ProposalHistoryItem[],
): boolean {
  const lastRejected = history
    .filter((h) => h.paperId === s.id && h.action === action && h.status === "rejected")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (!lastRejected) return true;
  const then = Number(lastRejected.evidence.degree ?? 0) + Number(lastRejected.evidence.reception ?? 0);
  const now = strength(s);
  const delta = action === "promote" ? now - then : then - now;
  return delta / Math.max(then, 1) >= 0.5;
}

export function prefilter(signals: PaperSignal[], history: ProposalHistoryItem[]): PrefilterResult {
  const pending = new Set(
    history.filter((h) => h.status === "pending" && h.paperId).map((h) => `${h.paperId}:${h.action}`),
  );
  const eligible = (s: PaperSignal, action: "promote" | "demote") =>
    !pending.has(`${s.id}:${action}`) && passesReproposalGuard(s, action, history);

  // 승격: (1) 레인별 신호 상위 LANE_QUOTA 보장 → (2) 남는 슬롯 전역 신호순(TOP_K 상한) → (3) award/direction 보충
  const nonMilestones = signals
    .filter((s) => !s.isMilestone && eligible(s, "promote"))
    .sort((a, b) => strength(b) - strength(a));
  const chosen = new Set<string>();
  const promote: PaperSignal[] = [];
  const byLane = new Map<string, PaperSignal[]>();
  for (const s of nonMilestones) {
    const arr = byLane.get(s.lane) ?? [];
    arr.push(s);
    byLane.set(s.lane, arr);
  }
  for (const arr of byLane.values()) {
    for (const s of arr.slice(0, LANE_QUOTA)) {
      if (promote.length >= PROMOTE_CAP) break;
      promote.push(s);
      chosen.add(s.id);
    }
  }
  for (const s of nonMilestones) {
    // 전역 신호순은 TOP_K까지만 — 남는 슬롯(PROMOTE_CAP−TOP_K)은 phase 3의 award/direction 보충 몫
    if (promote.length >= TOP_K) break;
    if (!chosen.has(s.id)) {
      promote.push(s);
      chosen.add(s.id);
    }
  }
  for (const s of nonMilestones) {
    if (promote.length >= PROMOTE_CAP) break;
    if (chosen.has(s.id)) continue;
    if (s.corpusAxis === "award" || s.corpusAxis === "direction") {
      promote.push(s);
      chosen.add(s.id);
    }
  }

  // 강등: 현 이정표 중 신호가 전체 중앙값 미만
  const med = median(signals.map(strength));
  const demote = signals.filter((s) => s.isMilestone && strength(s) < med && eligible(s, "demote"));

  return { promote, demote };
}
