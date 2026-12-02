export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { db } = await import("@/db/client");
    const { runNextJob, resetStaleJobs } = await import("@/ingest/queue");
    const { cleanupLegacyMilestones } = await import("@/corpus/cleanup");
    const { seedCorpusOnBoot } = await import("@/corpus/seed");
    // 부팅 시드 실패 시 fail-fast(앱 기동 중단)가 의도 — try/catch로 삼키면 정리/시드 없이 뜬다.
    await cleanupLegacyMilestones(db); // 구 이정표 시드 정리 (일회성·idempotent — 코퍼스 안착 후 제거 가능)
    const { dedupeByArxivId } = await import("@/corpus/dedupe");
    await dedupeByArxivId(db); // 중복 병합 — 시드 백필 전에 실행해야 승자에게 메타가 붙는다
    await seedCorpusOnBoot(db); // 서재가 비었을 때 한 번만(SEED_CORPUS=off면 안 넣는다) — 코퍼스 논문 + fetch_pdf 실물화
    await resetStaleJobs(db);
    const { backfillMissingReferences } = await import("@/ingest/backfill-references");
    // 일회성 백필: 부팅을 막지 않도록 대기하지 않는다(fail-fast 예외 — 실패해도 앱은 뜬다).
    void backfillMissingReferences(db).catch((e) => console.error("[backfill-references]", e));
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        while (await runNextJob(db)) {
          /* drain */
        }
        // (구 이정표 제안 시스템은 07-18 완전 철거 — 사용자 "걷어내자". 백업
        //  storage/backup-milestones-2026-07-18.sql. 추천은 별도 방향으로 재논의.)
      } catch (e) {
        console.error("[worker]", e);
      } finally {
        running = false;
      }
    }, 2000);
    console.log("[worker] ingest worker started");
  }
}
