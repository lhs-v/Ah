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
 *   queued      여정 큐에 섰다(도착 확인) 또는 복구가 필요하다(실패·검토 대기) → /inbox?paper=
 *   ready       사람 할 일 없이 끝났다 → /papers/<id>
 * 폴링 상한(POLL_CAP_MS)에 닿아도 processing이면 "아직 수집 중"을 **논문 페이지**(/papers/<id>)로 잇는다 — 처리 중 논문은
 * 인박스 큐에 서지 않으므로(src/journey/queue.ts, 2026-10-04 인박스 H6) /inbox?paper=는 그 논문이 없는 덱에 떨어진다.
 */
import type { JourneyStage } from "@/journey/stage";

export type DockPhase = "processing" | "queued" | "ready";
export type DockStatusInput = {
  status: "processing" | "needs_review" | "ready" | "failed";
  stage: JourneyStage;
};

export function dockPhaseFor(s: DockStatusInput): DockPhase {
  // 큐에 선 단계 하나 — repair는 아래에서 status로 한 번 더 가른다(수집 중인 논문도 repair이므로).
  if (s.stage === "confirm_meta") return "queued";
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

/** 한 틱에 동시에 물어보는 최대 항목 수(브리프 §5) — 묶음 10편을 3초마다 10방으로 묻지 않는다. */
export const POLL_MAX_CONCURRENT = 3;

/**
 * 묶음 폴링의 회전 선택(리뷰 1 #3) — cursor에서 시작해 **최대 size개**를 고리처럼 집는다.
 *
 * 왜 회전인가: 앞에서 size개만 잘라 쓰면(`slice(0, 3)`) 4번째부터는 앞 셋이 끝날 때까지 한 번도
 * 못 묻고, 그 사이 60초 상한이 지나 **한 번도 조회되지 않은 채 "아직 수집 중"으로 물러난다**.
 * 커서를 size만큼 밀며 돌면 항목 수 N, 한 틱 size일 때 ⌈N/size⌉ 틱 안에 전부 한 번씩 묻는다.
 *
 * 같은 항목을 한 틱에 두 번 집지 않는다(N < size면 N개만 — 고리를 한 바퀴 넘게 돌지 않는다).
 */
export function rotateBatch<T>(ids: readonly T[], cursor: number, size: number): T[] {
  if (ids.length === 0 || size <= 0) return [];
  const take = Math.min(size, ids.length);
  // 음수·초과 커서도 고리 안으로 접는다(항목이 줄어든 다음 틱의 커서가 그렇다).
  const start = ((cursor % ids.length) + ids.length) % ids.length;
  const out: T[] = [];
  for (let i = 0; i < take; i++) out.push(ids[(start + i) % ids.length]);
  return out;
}
