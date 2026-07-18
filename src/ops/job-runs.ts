/**
 * §10 job_runs 기록 계층 — 실행 사실의 단일 원천(신선도·이력 20 모두 여기서).
 *
 * recordRun: 잡을 감싸 startedAt→실행→ok/summary/finishedAt을 기록한다. 예외는 요약에 남기고
 * 재던진다(호출부의 부분 실패 문법 유지 — 던지되 사실은 관찰 가능). §6.5 ④ 예외 아님(사실 기록).
 */
import { desc, eq, and } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns } from "@/db/schema";
import type { JobName } from "./schedule";

export type JobRunRow = typeof jobRuns.$inferSelect;

/** fn 반환을 summary jsonb로 정규화 — 객체는 그대로, 비객체(숫자 등)는 {value}로 감싼다. */
function toSummary(value: unknown): Record<string, unknown> {
  if (value != null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { value };
}

/** 잡 실행을 감싸 이력을 남긴다 — fn의 반환을 그대로 통과시키므로 기존 호출부를 감싸기만 하면 된다. */
export async function recordRun<T>(db: Db, job: JobName, fn: () => Promise<T>): Promise<T> {
  const [run] = await db.insert(jobRuns).values({ job }).returning({ id: jobRuns.id });
  try {
    const out = await fn();
    await db
      .update(jobRuns)
      .set({ ok: true, finishedAt: new Date(), summary: toSummary(out) })
      .where(eq(jobRuns.id, run.id));
    return out;
  } catch (e) {
    const message = String(e instanceof Error ? e.message : e).slice(0, 300);
    await db
      .update(jobRuns)
      .set({ ok: false, finishedAt: new Date(), summary: { error: message } })
      .where(eq(jobRuns.id, run.id));
    throw e;
  }
}

/** 최근 실행 이력(startedAt 내림) — 상태 탭 ②. */
export async function recentRuns(db: Db, limit: number = 20): Promise<JobRunRow[]> {
  return db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(limit);
}

/** 잡별 마지막 성공(ok=true)의 startedAt — 신선도 판정의 입력. 실패 실행은 제외. */
export async function lastOkBySource(db: Db): Promise<Partial<Record<JobName, Date>>> {
  const rows = await db
    .select({ job: jobRuns.job, startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(eq(jobRuns.ok, true))
    .orderBy(desc(jobRuns.startedAt));
  const map: Partial<Record<JobName, Date>> = {};
  for (const r of rows) {
    // 내림차순이므로 소스별 최초 등장이 곧 마지막 성공.
    if (!(r.job in map)) map[r.job as JobName] = r.startedAt;
  }
  return map;
}

/** 특정 잡의 마지막 성공 시각(없으면 null) — 러너 신선도 가드용. */
export async function lastOkOf(db: Db, job: JobName): Promise<Date | null> {
  const [row] = await db
    .select({ startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(and(eq(jobRuns.job, job), eq(jobRuns.ok, true)))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  return row?.startedAt ?? null;
}
