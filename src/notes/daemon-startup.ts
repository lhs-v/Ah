/**
 * T9 — 데몬 기동 순서(스펙 §7.3). 잠금 → 좌초 회차 종결 → 정책 로드의 **순서와 분기**만 담고
 * 연결·LISTEN·타이머는 호출부(scripts/note-run.ts)에 남긴다: 그 셋은 프로세스 수명에 묶여 있어
 * 테스트가 못 닿지만, 순서는 틀리면 조용히 망가지는 자리다(잠금을 못 쥐고도 남의 회차를 닫는다든지).
 */
export type DaemonStartupDeps = {
  /** pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 전용 연결에서. false면 다른 러너가 살아 있다. */
  tryLock: () => Promise<boolean>;
  /** 잠금 실패 시의 손잡이: 수동 실행이 살아 있는 데몬을 깨우고 끝난다(§7.2). */
  notifyRunNow: () => Promise<void>;
  abortUnfinishedRuns: () => Promise<number>;
  /** note_run_policy의 paused_reason이 있는가(§8.3). */
  loadPaused: () => Promise<boolean>;
  log: (msg: string) => void;
};

export type DaemonStartupResult =
  | { ok: false; reason: "locked" }
  | { ok: true; aborted: number; paused: boolean };

export async function runDaemonStartup(d: DaemonStartupDeps): Promise<DaemonStartupResult> {
  if (!(await d.tryLock())) {
    d.log("이미 러너가 살아 있다(advisory lock 획득 실패) — run_now 신호만 보내고 종료");
    // 알림 실패는 종료 사유가 아니다: 데몬의 30초 안전망이 어차피 백로그를 다시 본다(§7.4).
    try { await d.notifyRunNow(); } catch (e) { d.log(`run_now 알림 실패(무시): ${e instanceof Error ? e.message : String(e)}`); }
    return { ok: false, reason: "locked" };
  }
  // 잠금을 쥔 **뒤에만** 남의 행을 닫는다 — 순서가 뒤집히면 살아 있는 데몬의 진행 중 회차를 지운다.
  const aborted = await d.abortUnfinishedRuns();
  if (aborted > 0) d.log(`좌초 회차 ${aborted}건을 aborted로 종결(이전 프로세스가 강제 종료됐다)`);
  const paused = await d.loadPaused();
  if (paused) d.log("정책이 한도로 일시정지 상태 — /status [재개]까지 새 논문을 시도하지 않는다");
  return { ok: true, aborted, paused };
}
