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

/**
 * job_run.summary 한 줄 요약 — 잡별 주요 카운트만 뽑는다(전체 JSON은 노이즈). /status 이력 ②.
 *
 * 화면(status/page.tsx)에 살던 것을 여기로 옮겼다. 러너가 회차마다 무엇을 남기는지는 **계약**인데
 * 화면 안 private 함수로 두면 아무도 못 잡는다 — 실제로 Pass D를 러너에 배선한 뒤에도 이 함수가
 * `doneD`를 모르는 바람에 개념 3종을 보강한 회차가 이력에 "완료" 한 단어로 남았고, 그것을 발견한
 * 것은 테스트가 아니라 사람이 함수를 손으로 복사해 먹여 본 것이었다.
 *
 * 규율: **단위가 다른 숫자는 갈라 보인다.** doneA/doneB를 가른 이유가 "B 백로그가 줄고 있나"를
 * 이력에서 읽기 위해서고, D는 단위가 논문이 아니라 개념·분야라 더더욱 합칠 수 없다. 실패도
 * 같은 이유로 논문(`failed`)과 개념(`failedD`)을 따로 보인다 — 러너가 굳이 나눠 센 것이
 * 표시 단계에서 도로 뭉개지면 나눈 일이 무효가 된다.
 */
export function summarizeRun(summary: Record<string, unknown>): string {
  if (typeof summary.error === "string") return `오류: ${summary.error.slice(0, 80)}`;
  const parts: string[] = [];
  const pick = (key: string, label: string) => {
    const v = summary[key];
    if (typeof v === "number" && v > 0) parts.push(`${label} ${v}`);
  };
  pick("auto", "확정");
  pick("pending", "대기");
  pick("updated", "갱신");
  pick("promoted", "승격");
  pick("judged", "판정");
  pick("steps", "스텝");
  // 노트 러너는 한 회차에 세 큐를 돈다(both) — 합계만 보이면 어느 큐가 밀렸는지 이력에서 못 읽는다.
  pick("doneA", "Pass A");
  pick("doneB", "Pass B");
  pick("doneD", "Pass D");
  pick("failed", "실패"); // 논문(A·B) 실패. 지금은 notes 잡만 이 키를 남긴다.
  pick("failedD", "Pass D 실패");
  pick("value", "결과"); // authors 등 숫자 원반환은 recordRun이 {value:N}으로 감싼다.
  if (Array.isArray(summary.unrecognizedStyle) && summary.unrecognizedStyle.length > 0) {
    parts.push(`형식 미인식 ${summary.unrecognizedStyle.length}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "완료";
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
