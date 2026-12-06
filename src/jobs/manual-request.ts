/**
 * 수동 실행 입구 한 벌(실행 구조 리뉴얼 §3·§6 · 판정 R20·R22) — [지금 실행]·[지금 큐레이션]·저자/기관 [갱신]·[재검증]이
 * 모두 이 함수만 부른다. 입구가 여럿이면 한쪽만 표지를 빠뜨리거나 신호 문자열이 갈라진다(구 run_now·curate의 비대칭).
 *
 * 표지 + 신호 **둘 다**: 신호(NOTIFY `run:<id>`)만 보내면 데몬이 없던 사이의 요청이 사라지고, 표지
 * (job_policy.manual_requested_at)만 세우면 데몬이 30초 안전망까지 모른다. 데몬은 둘을 같은 뜻으로 소비하고
 * 표지를 지운다(Task 7). 수동 실행은 창·주기·상한·꺼짐을 무시하고 1단위/1회차를 돈다 — **정지된 공급자만
 * 존중**한다(Task 3). 그래서 정지면 막지 않고 경고만 싣는다: 표지는 서 있고, 공급자가 풀리는 첫 판정에 돈다.
 * 신호 문자열은 Task 3 formatSignal 한 벌로 만든다(R42 — 데몬 parseSignal과 어긋나면 조용히 무시된다).
 * 트랜잭션 핸들(tx)을 넘겨도 된다 — NOTIFY는 커밋 때 나간다(Task 10 저자/기관 경로). 갱신·검증 경로의 웹은 LLM을 부르지 않는다(§7.8 — qa 질문·해설만 예외).
 * ⚠ 한계(tx로 부를 때): 아래 NOTIFY 실패 삼키기는 **tx 밖에서만** 표지를 지킨다. tx 안에서 pg_notify가 실패하면
 * Postgres가 그 트랜잭션을 aborted로 만들어, 이어지는 providerPausedFor 질의가 던지고 커밋이 롤백된다 — 표지도
 * 호출자의 플래그(저자 profile_refresh_requested_at 등)도 함께 사라지고 호출자는 500을 받는다. 반쯤 선 요청이
 * 남지 않으니 정합은 깨지지 않지만 "신호가 실패해도 표지는 남는다"는 약속은 tx 경로에선 성립하지 않는다.
 */
import type { Db } from "@/db/client";
import type { LlmProvider } from "@/db/schema";
import type { JobId } from "./ids";
import { JOB_META } from "./registry-meta";
import { loadCallPolicies, loadJobPolicies, loadLlmPolicy, requestManual } from "./policy";
import { blockingProvider } from "./scheduler";
import { formatSignal } from "./signals";
import { notifyNoteRunner } from "@/notes/notify";

export type RequestJobRunDeps = {
  /** 테스트 주입 — 실 NOTIFY는 테스트에 수신자가 없다. */
  notify?: (db: Db, payload: string) => Promise<void>;
  now?: Date;
};

/**
 * 이 잡이 지금 공급자 정지로 못 도나(R22) — 받을 공급자가 없으면(주 공급자 정지 ∧ (폴백 끔 ∨ 반대편도 정지), 또는 이 잡이 부르는 호출 종류 하나라도 같은 사정) **막는 공급자**를
 * (잡 단위면 그 잡의 주 공급자, 종류 단위면 그 종류의 주 공급자), 그 밖(살아 있음·폴백이 받음·공급자 안 쓰는 잡)은 null.
 * 판정은 데몬과 같은 scheduler blockingProvider 한 벌이다(두 벌이면 경고는 뜨는데 데몬은 도는 — 또는 그 반대인 — 날이 온다).
 */
export async function providerPausedFor(db: Db, jobId: JobId, now: Date = new Date()): Promise<LlmProvider | null> {
  if (!JOB_META[jobId].usesProvider) return null;
  const llm = await loadLlmPolicy(db);
  const policy = (await loadJobPolicies(db, llm))[jobId]; // 같은 전역 스냅샷으로 해석(최종 리뷰 m4)
  const callPolicies = await loadCallPolicies(db, llm);
  return blockingProvider({ policy, meta: JOB_META[jobId] }, callPolicies, { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }, now);
}

export async function requestJobRun(
  db: Db, jobId: JobId, deps: RequestJobRunDeps = {},
): Promise<{ queued: true; providerPaused?: LlmProvider }> {
  const now = deps.now ?? new Date();
  await requestManual(db, jobId, now);
  try {
    await (deps.notify ?? notifyNoteRunner)(db, formatSignal({ kind: "run", jobId }));
  } catch (e) {
    // 삼키는 근거: 표지는 이미 DB에 남았고 데몬은 30초 안전망에서 그것도 읽는다(구 run_now와 같은 규율).
    // 단 tx로 불렸으면 여기서 삼켜도 그 tx는 이미 aborted다 — 머리 도크의 "한계" 참조.
    console.error(`[jobs] run:${jobId} NOTIFY 실패(표지는 남는다)`, e);
  }
  const paused = await providerPausedFor(db, jobId, now);
  return paused == null ? { queued: true } : { queued: true, providerPaused: paused };
}
