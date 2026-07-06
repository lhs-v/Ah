export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { db } = await import("@/db/client");
    const { runNextJob, resetStaleJobs } = await import("@/ingest/queue");
    const { seedMilestones } = await import("@/milestones/seed");
    await seedMilestones(db); // idempotent — 이정표 논문/위키 페이지 보장
    await resetStaleJobs(db);
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        while (await runNextJob(db)) {
          /* drain */
        }
      } catch (e) {
        console.error("[worker]", e);
      } finally {
        running = false;
      }
    }, 2000);
    console.log("[worker] ingest worker started");
  }
}
