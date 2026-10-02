/**
 * 홈 경보 줄(스펙 §6 · SP2) — 카드가 아니라 요청 시점 로더. 이상이 없으면 null(줄 자체가 없다 — 정상일 때 조용하게).
 * 여러 건이면 가장 심각한 것 하나 + "외 N건"(전역 사항은 한 화면에 1개, 행동 1개).
 *
 * 가벼운 질의만(스펙 §6): loadJobsState는 잡마다 질의 2~3개를 순서대로 돌려 웹 풀을 오래 잡고, loadLlmPolicy는 행이 없으면
 * INSERT한다 — 홈 요청이 DB에 쓰면 안 된다. 그래서 여기서는
 *   · 데몬 = view.daemonLockHeld(pg_locks 한 줄) + heartbeat 한 행(데몬 칸 loadDaemonView와 같은 두 사실, lastWork 질의는 뺀다)
 *   · 실패 중 = job_policy 행 + 잡별 최근 종결 회차를 DISTINCT ON 한 질의 + (실패한 잡이 있을 때만) 마지막 성공 한 질의
 *   · 수집 실패 = ingest_jobs failed의 논문 수 한 질의
 *   · 한도 정지 = llm_policy 직접 select(행이 없으면 정지도 없다)
 * 판정 술어는 화면들과 한 벌이다: 실패 어휘 status-vocab FAILING_STATUSES(/status/jobs 띠) · 틱 지연 heartbeat.tickStale ·
 * 정지 view.pausedUntilOf(지난 시각은 정지가 아니다) · 켜짐 = 잡 행 enabled, 없으면 메타 기본(policy.resolveJobPolicy와 같은 규칙).
 *
 * @/jobs/view는 loadHomeAlert 안에서 동적 import한다(판정 R33 — view → registry → 러너 전부가 홈 모듈 그래프에 실리지
 * 않게. src/ops/status-data.ts와 같은 관례). 여기서 정적으로 읽는 jobs 모듈은 DB 질의·상수뿐이다.
 */
import { and, countDistinct, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ingestJobs, jobRuns, llmPolicy } from "@/db/schema";
import { loadHeartbeat, tickStale } from "@/jobs/heartbeat";
import { loadJobPolicyRows } from "@/jobs/policy";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { FAILING_STATUSES } from "@/jobs/status-vocab";
import { LLM_PROVIDERS } from "@/jobs/llm-vocab";
import type { JobId } from "@/jobs/ids";
import { fmtAbs, fmtDate, fmtSpan } from "@/app/format-time";

export type HomeAlert = { severity: "action" | "info"; label: string; text: string; href: string; more: number };

/** 등급 낱말(스펙 §5 요소 2 — 색만으로 전달하지 않는다, 낱말 병기). */
export const ALERT_LABEL = { daemonDown: "데몬 정지", failing: "실패 중", ingestFailed: "수집 실패", info: "참고" } as const;

/** 같은 action 안의 순서 = 스펙 §6 표 순서. 표에 없는 낱말은 그 뒤(입력 순서). */
const ACTION_ORDER: readonly string[] = [ALERT_LABEL.daemonDown, ALERT_LABEL.failing, ALERT_LABEL.ingestFailed];
const JOBS_HREF = "/status/jobs";

function rank(a: Omit<HomeAlert, "more">): number {
  if (a.severity !== "action") return ACTION_ORDER.length + 1;
  const i = ACTION_ORDER.indexOf(a.label);
  return i < 0 ? ACTION_ORDER.length : i;
}

/** 순수 — action 먼저, 같은 등급은 표 순서, 같은 자리끼리는 입력 순서(안정 정렬 — ES2019부터). 입력은 바꾸지 않는다. */
export function pickAlert(found: Omit<HomeAlert, "more">[]): HomeAlert | null {
  if (found.length === 0) return null;
  const [top] = [...found].sort((x, y) => rank(x) - rank(y));
  return { ...top, more: found.length - 1 };
}

/**
 * 켜진 잡 중 최근 종결 회차가 실패·좌초인 것(JOB_ORDER 순) + 그 잡의 마지막 성공 시각.
 * 알려진 성질(그대로 둔다): 데몬 재시작은 진행 중이던 회차를 aborted로 닫으므로, 도중에 끊긴 잡은 다음 회차가 끝날
 * 때까지 "실패 중"으로 보인다 — /status/jobs 띠(failingJobsView)와 같은 판정이다(어휘를 공유하는 이유가 이것 —
 * 홈과 운영 화면이 같은 잡을 다르게 부르지 않는다).
 */
async function failingJobs(db: Db): Promise<{ id: JobId; lastOkAt: Date | null }[]> {
  const rows = await loadJobPolicyRows(db); // select만 — 행이 없으면 메타 기본값(INSERT 없음)
  const enabled = JOB_ORDER.filter((id) => rows[id]?.enabled ?? JOB_META[id].defaults.enabled);
  if (enabled.length === 0) return [];
  // 미완 행(finished_at null)은 "도는 중"이지 회차 결과가 아니다 — 잡 표의 "마지막"(view jobRow lastRow)과 같은 규칙.
  // 은퇴한 이름(weekly·evolution·notes·judge)은 inArray(켜진 잡)에서 저절로 빠진다.
  const last = await db
    .selectDistinctOn([jobRuns.job], { job: jobRuns.job, status: jobRuns.status })
    .from(jobRuns)
    .where(and(isNotNull(jobRuns.finishedAt), inArray(jobRuns.job, enabled)))
    .orderBy(jobRuns.job, desc(jobRuns.startedAt));
  const lastStatus = new Map(last.map((r) => [r.job, r.status] as const));
  const failing = enabled.filter((id) => {
    const s = lastStatus.get(id);
    return s != null && FAILING_STATUSES.includes(s);
  });
  if (failing.length === 0) return [];
  // 마지막 성공 = 종결된 ok(ops/job-runs isOkRun과 같은 술어).
  const oks = await db
    .selectDistinctOn([jobRuns.job], { job: jobRuns.job, startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(and(eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt), inArray(jobRuns.job, failing)))
    .orderBy(jobRuns.job, desc(jobRuns.startedAt));
  const okAt = new Map(oks.map((r) => [r.job, r.startedAt] as const));
  return failing.map((id) => ({ id, lastOkAt: okAt.get(id) ?? null }));
}

/** 정지 해제 시각 — 오늘이면 "14:00", 아니면 "10-03 09:00"(날짜가 다르면 시:분만으로는 언제인지 모른다). */
function resumeClock(until: Date, now: Date): string {
  const abs = fmtAbs(until);
  return fmtDate(until) === fmtDate(now) ? abs.slice(6) : abs;
}

export async function loadHomeAlert(db: Db, now: Date): Promise<HomeAlert | null> {
  const { daemonLockHeld, pausedUntilOf } = await import("@/jobs/view");
  const found: Omit<HomeAlert, "more">[] = [];

  // ① 데몬 — 잠금이 없으면 정지(행동 필요), 잠금은 있는데 맥박이 멎었으면 지연(참고, 아래 ④에서 넣는다 — 표 순서).
  const held = await daemonLockHeld(db);
  const beat = await loadHeartbeat(db);
  if (!held) {
    found.push({
      severity: "action", label: ALERT_LABEL.daemonDown, href: JOBS_HREF,
      text: beat ? `데몬이 멈춰 있습니다 · 마지막 틱 ${fmtAbs(beat.tickAt)}` : "데몬이 멈춰 있습니다",
    });
  }

  // ② 실패 중 — 잡마다 한 건(가장 앞 잡이 줄에 서고 나머지는 "외 N건"으로 센다).
  for (const f of await failingJobs(db)) {
    found.push({
      severity: "action", label: ALERT_LABEL.failing, href: JOBS_HREF,
      text: `${JOB_META[f.id].label} · ${f.lastOkAt ? `마지막 성공 ${fmtDate(f.lastOkAt)}` : "성공 기록 없음"}`,
    });
  }

  // ③ 수집 실패 — /status failedPapers와 같은 모집단(ingest_jobs failed를 논문으로 묶은 수 — 논문 cascade라 조인 없이 같다).
  const [{ n }] = await db.select({ n: countDistinct(ingestJobs.paperId) }).from(ingestJobs).where(eq(ingestJobs.status, "failed"));
  const failedPapers = Number(n);
  if (failedPapers > 0) found.push({ severity: "action", label: ALERT_LABEL.ingestFailed, text: `논문 ${failedPapers}편`, href: "/status" });

  // ④ 틱 지연(참고) — 잠금이 없으면 tickStale이 false다(정지는 지연이 아니다 — ①이 말한다).
  if (beat && tickStale(held, beat.tickAt, now)) {
    found.push({
      severity: "info", label: ALERT_LABEL.info, href: JOBS_HREF,
      text: `데몬 응답이 늦습니다 · 틱 ${fmtSpan(now.getTime() - beat.tickAt.getTime())} 전`,
    });
  }

  // ⑤ 공급자 한도 정지(참고) — llm_policy는 읽기만(loadLlmPolicy는 행이 없으면 만든다).
  const [llm] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
  if (llm) {
    for (const p of LLM_PROVIDERS) {
      const until = pausedUntilOf(llm, p, now);
      if (until) found.push({ severity: "info", label: ALERT_LABEL.info, href: JOBS_HREF, text: `${p} 한도 정지 · ${resumeClock(until, now)} 자동 재개` });
    }
  }

  return pickAlert(found);
}
