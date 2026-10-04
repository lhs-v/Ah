/**
 * 인박스 기계 차례 줄의 문구(순수) — "LLM이 볼 것이 몇 건이고, 지금 왜 돌거나 안 돌고, 마지막으로 무엇을 했나".
 *
 * 왜 있는가(2026-10-04 사용자): 인박스는 기계가 끝내지 못한 것만 사람에게 올린다. 그래서 카드가 안 뜰 때 "일을 잘해서 안 뜨는지,
 * 일을 안 해서 안 뜨는지"를 화면이 말해 줘야 한다. 상태는 /status/jobs 잡 표의 그 행(JobRowView)과 데몬 칸(DaemonView)을 그대로 읽는다 —
 * 두 화면이 같은 사실을 같은 말로 적는다.
 *
 * 값 import는 순수 모듈뿐(format-time·status-vocab) — 서버 모듈(@/jobs/view)은 타입만.
 */
import { fmtAbs, fmtWhen } from "@/app/format-time";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { DaemonView, JobRowView } from "@/jobs/view";

export type LlmTurnState = {
  row: Pick<JobRowView, "id" | "status" | "last" | "next">;
  daemon: Pick<DaemonView, "alive" | "lastWork">;
};

/** "HH:mm"(fmtAbs의 시각 부분 — /status/jobs nextText와 같은 표기). */
const hhmm = (iso: string) => fmtAbs(new Date(iso)).slice(6);

/** 지금 왜 돌거나 안 도는가 — 처음 걸린 사유가 답(데몬 → 잡 상태 → 시간당 상한 → 다른 잡이 데몬을 쓰는 중 → 곧). */
export function llmTurnNow(s: LlmTurnState, now: number): string {
  if (!s.daemon.alive) return "데몬이 멈춰 있어 돌지 않는 중";
  if (s.row.status === "running") return "지금 처리 중";
  if (s.row.status === "off") return "잡 꺼짐";
  if (s.row.status === "blocked") return "LLM 공급자 한도로 멈춤";
  if (s.row.status === "backoff") return s.row.next.at ? `실패 뒤 쉬는 중 · ${hhmm(s.row.next.at)} 재개` : "실패 뒤 쉬는 중";
  const reset = s.row.next.rateResetAt;
  if (reset && new Date(reset).getTime() > now) return `시간당 상한 · ${hhmm(reset)} 재개`;
  const w = s.daemon.lastWork;
  if (w != null && w.status === "running" && w.job !== s.row.id) return `데몬이 지금 ${w.label} 실행 중 — 끝나면 차례`;
  return "곧 처리";
}

/** 마지막으로 끝낸 회차 — 언제·결과·무엇을 했나(잡 표 "마지막" 칸과 같은 요약 문장). */
export function llmTurnLast(s: LlmTurnState, now: number): string {
  const l = s.row.last;
  if (l == null) return "아직 돈 적 없음";
  return `마지막 회차 ${fmtWhen(new Date(l.at), now)} ${STATUS_VOCAB[l.status].label} — ${l.summary}`;
}

/**
 * 줄 한 문장. n = 기계 차례 수(잡이 꺼져 있으면 0 — 그 대기는 사람 차례로 덱에 있다).
 *   잡 꺼짐      "LLM 검증 꺼짐 — 대기는 전부 사람 차례"
 *   n = 0       "LLM 차례 없음 · 마지막 회차 …"(다 봤다는 사실과 언제 봤는지)
 *   n > 0       "LLM 차례 9쌍 · <지금 상태> · 마지막 회차 …"
 */
export function llmTurnText(n: number, unit: string, s: LlmTurnState, now: number): string {
  if (s.row.status === "off") return "LLM 검증 꺼짐 — 대기는 전부 사람 차례";
  if (n <= 0) return `LLM 차례 없음 · ${llmTurnLast(s, now)}`;
  return `LLM 차례 ${n}${unit} · ${llmTurnNow(s, now)} · ${llmTurnLast(s, now)}`;
}
