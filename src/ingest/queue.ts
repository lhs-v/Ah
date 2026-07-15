import { eq, asc, and, lte } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { steps } from "./steps";

export type StepRegistry = Record<
  "fetch_pdf" | "extract" | "metadata" | "embed" | "reception" | "references" | "graph" | "wiki" | "cwc",
  (db: Db, paperId: string) => Promise<void>
>;

const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 30_000;
// 이 스텝들의 영구 실패는 논문을 failed로 만든다(본문 자체를 못 만든 상태) — reception/wiki 실패는 등록을 막지 않는다 (스펙 §8).
// fetch_pdf도 포함: arXiv 이정표는 PDF를 못 받으면 본문이 없어 처리 자체가 불가하므로 UI에 failed로 노출돼야 한다.
export const PAPER_CRITICAL_STEPS = new Set(["fetch_pdf", "extract", "metadata"]);

export async function resetStaleJobs(db: Db): Promise<void> {
  // 단일 프로세스 앱: 기동 시점에 running인 잡은 전부 크래시 잔재다
  // 크래시 복구는 의도적으로 백오프를 건너뛴다(runAfter 유지) — 크래시는 레이트리밋이 아니라 코드 문제일 가능성이 높다
  await db.update(ingestJobs).set({ status: "pending" }).where(eq(ingestJobs.status, "running"));
}

export async function runNextJob(db: Db, registry: StepRegistry = steps): Promise<boolean> {
  const [job] = await db
    .select()
    .from(ingestJobs)
    .where(and(eq(ingestJobs.status, "pending"), lte(ingestJobs.runAfter, new Date())))
    .orderBy(asc(ingestJobs.createdAt))
    .limit(1);
  if (!job) return false;

  const attempts = job.attempts + 1;
  await db.update(ingestJobs).set({ status: "running", attempts }).where(eq(ingestJobs.id, job.id));
  try {
    await registry[job.step](db, job.paperId);
    await db.update(ingestJobs).set({ status: "done" }).where(eq(ingestJobs.id, job.id));
  } catch (e) {
    // 에러 메시지가 저장 불가 문자(NUL)나 거대한 실패 쿼리 파라미터(본문 전체)를 담을 수 있다 —
    // 기록 UPDATE 자체가 실패하면 잡이 running 좀비로 남으므로 정화·절단한다 (NUL PDF 실측 사고).
    const error = (e instanceof Error ? e.message : String(e)).replace(/\u0000/g, "").slice(0, 2000);
    if (attempts >= MAX_ATTEMPTS) {
      await db.update(ingestJobs).set({ status: "failed", error }).where(eq(ingestJobs.id, job.id));
      if (PAPER_CRITICAL_STEPS.has(job.step)) {
        await db.update(papers).set({ status: "failed" }).where(eq(papers.id, job.paperId));
      }
    } else {
      // 지수 백오프: 30s, 60s (S2 429 등 일시 장애가 같은 창에 몰리지 않도록)
      const runAfter = new Date(Date.now() + BACKOFF_BASE_MS * 2 ** (attempts - 1));
      await db.update(ingestJobs).set({ status: "pending", error, runAfter }).where(eq(ingestJobs.id, job.id));
    }
  }
  return true;
}
