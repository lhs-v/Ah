/**
 * 업로드 독의 전이·폴링 술어(스펙 §3.2 · 리뷰 라운드 1 C1·C2) — 순수. React도 fetch도 모른다.
 *
 * 컴포넌트에서 떼어 낸 이유는 여기가 **틀리기 쉬운 자리**라서다. 첫 구현은
 * `status === "ready" || stage !== "repair"`로 넘어갔는데, `getJourneyStage`의 `done`은
 * "사람이 할 일이 없다"는 뜻이지 "수집이 끝났다"가 아니다(§3.1 3번 규칙은 ready만 분류로 보내므로
 * processing 논문은 4·5번으로 흘러 done이 된다). 그래서 방금 올린 PDF가 첫 틱에 "끝남"으로 읽혀
 * 큐에 없는 논문의 /inbox 링크로 바뀌었다 — 사람은 빈 큐에 착지한다.
 *
 * 그래서 세 값으로 가른다. 판정 재료는 status와 stage **둘 다**다(하나로는 못 가른다):
 *   processing  아직 기다릴 것이 있다(수집 중) — 독은 "처리 중" 한 줄을 유지한다
 *   queued      여정 큐에 섰다(확인·분류·제안) 또는 복구가 필요하다(실패·검토 대기) → /inbox?paper=
 *   ready       사람 할 일 없이 끝났다 → /papers/<id>
 */
import type { JourneyStage } from "@/journey/stage";

export type DockPhase = "processing" | "queued" | "ready";
export type DockStatusInput = {
  status: "processing" | "needs_review" | "ready" | "failed";
  stage: JourneyStage;
};

export function dockPhaseFor(s: DockStatusInput): DockPhase {
  // 큐에 선 단계 셋 — repair는 아래에서 status로 한 번 더 가른다(수집 중인 논문도 repair이므로).
  if (s.stage === "confirm_meta" || s.stage === "classify" || s.stage === "suggest") return "queued";
  if (s.status === "ready" && s.stage === "done") return "ready";
  // 실패·검토 대기는 "기다리면 되는 상태"가 아니다 — 복구 카드가 큐에서 사람을 기다린다.
  if (s.status === "failed" || s.status === "needs_review") return "queued";
  return "processing";
}

/** 폴링 주기·상한(§3.2). 상한은 포기가 아니라 "기다릴 곳을 알려주고 물러남"이다. */
export const POLL_MS = 3000;
export const POLL_CAP_MS = 60_000;
/** 틱 상한 — 경과 시간만 보면 effect가 재시작돼 startedAt이 젊어질 때 영원히 돈다(C2의 실제 결함). */
export const POLL_MAX_TICKS = POLL_CAP_MS / POLL_MS;

/** 경과가 상한에 닿았거나 틱이 상한에 닿으면 멈춘다. 시계가 뒤로 가는 경우(음수 경과)는 계속. */
export function shouldKeepPolling(startedAt: number, now: number, ticks: number): boolean {
  return now - startedAt < POLL_CAP_MS && ticks < POLL_MAX_TICKS;
}
