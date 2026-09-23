/**
 * 데몬 기동 순서(스펙 §7.3) — 인박스 여정 T9에서 세우고 실행 구조 리뉴얼 Task 7에서 현행화. 잠금 → 좌초 회차
 * 종결 → 공급자 정지 안내의 **순서와 분기**만 담고 연결·LISTEN·타이머는 호출부(scripts/note-run.ts)에
 * 남긴다: 그 셋은 프로세스 수명에 묶여 테스트가 못 닿지만, 순서는 틀리면 조용히 망가지는 자리다(잠금을
 * 못 쥐고도 남의 회차를 닫는다든지). `--once`도 같은 순서를 탄다 — 잠금을 쥐었으면 살아 있는 데몬이
 * 없다는 뜻이라 미완 행은 좌초가 확실하다.
 *
 * Task 7에서 달라진 것: 정지는 "러너 전체"가 아니라 **공급자별**이다(llm_policy.paused_<provider>_until).
 * 기동 시 정지는 안내일 뿐이고 판정은 매 걸음 pickNextJob이 한다(until이 지나면 스스로 풀린다).
 */
import type { LlmProvider } from "@/db/schema";

export type DaemonStartupDeps = {
  /** pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 전용 연결에서. false면 다른 러너가 살아 있다. */
  tryLock: () => Promise<boolean>;
  /** 잠금 실패 시의 손잡이: 살아 있는 데몬을 깨우고 끝난다(§7.2). 데몬 기동은 `tick`, `--once --job <id>`는
   *  수동 요청 표지(job_policy.manual_requested_at) + `run:<id>` — 무엇을 보낼지는 호출부가 정한다. */
  wake: () => Promise<void>;
  abortUnfinishedRuns: () => Promise<number>;
  /** 지금 한도로 정지 중인 공급자(until이 미래) — 안내용. */
  loadPaused: () => Promise<LlmProvider[]>;
  log: (msg: string) => void;
};

export type DaemonStartupResult =
  | { ok: false; reason: "locked" }
  | { ok: true; aborted: number; paused: LlmProvider[] };

export async function runDaemonStartup(d: DaemonStartupDeps): Promise<DaemonStartupResult> {
  if (!(await d.tryLock())) {
    d.log("이미 러너가 살아 있다(advisory lock 획득 실패) — 깨우기 신호만 보내고 종료");
    // 알림 실패는 종료 사유가 아니다: 데몬의 30초 안전망이 어차피 다시 판정한다(§7.4).
    try { await d.wake(); } catch (e) { d.log(`깨우기 알림 실패(무시): ${e instanceof Error ? e.message : String(e)}`); }
    return { ok: false, reason: "locked" };
  }
  // 잠금을 쥔 **뒤에만** 남의 행을 닫는다 — 순서가 뒤집히면 살아 있는 데몬의 진행 중 회차를 지운다.
  const aborted = await d.abortUnfinishedRuns();
  if (aborted > 0) d.log(`좌초 회차 ${aborted}건을 aborted로 종결(이전 프로세스가 강제 종료됐다)`);
  const paused = await d.loadPaused();
  if (paused.length > 0) {
    d.log(`공급자 ${paused.join("·")} 한도 정지 중 — 그 공급자를 쓰는 잡만 재개(예정 시각 자동 · /status/jobs [재개])까지`
      + " 건너뛴다(폴백이 살아 있으면 그쪽으로 돈다 · Ollama·수확 잡은 계속)");
  }
  return { ok: true, aborted, paused };
}
