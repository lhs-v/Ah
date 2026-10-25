/**
 * 홈 경보 줄(스펙 §6 · SP2) — 카드가 아니라 요청 시점 로더. 이상이 없으면 null(줄 자체가 없다 — 정상일 때 조용하게).
 * 여러 건이면 가장 심각한 것 하나 + "외 N건"(전역 사항은 한 화면에 1개, 행동 1개).
 *
 * 가벼운 질의만(스펙 §6 — coverage는 5분 캐시): loadJobsState는 잡마다 질의 2~3개를 순서대로 돌려 웹 풀을 오래 잡고, loadLlmPolicy는 행이 없으면
 * INSERT한다 — 홈 요청이 DB에 쓰면 안 된다. 그래서 여기서는
 *   · 데몬 = view.daemonLockHeld(pg_locks 한 줄) + heartbeat 한 행(데몬 칸 loadDaemonView와 같은 두 사실, lastWork 질의는 뺀다)
 *   · 실패 중 = job_policy 행 한 질의 + 켜진 잡마다 "최근 종결 회차" limit 1 질의 + 실패한 잡마다 "마지막 성공" limit 1 질의
 *     (둘 다 job_runs_job_started_idx (job, started_at)의 역방향 스캔으로 한 행만 읽는다. DISTINCT ON (job)으로 한 질의에
 *     묶으면 job 오름·started_at 내림이라 인덱스 방향이 섞여, 켜진 잡의 종결 행 전부 — 하루 수백 행씩 쌓인다 — 를 읽어
 *     정렬한다. 홈 요청마다 도는 로더라 잡별 limit 1이 싸다: 켜진 잡 수(JOB_IDS 이하) × 약 1ms)
 *     질의는 순차다 — 병렬(Promise.all)로 돌리면 한 요청이 웹 풀 연결을 여럿 잡는다(저장소의 "웹 풀을 아끼려고 직렬로 읽는다" 관례).
 *   · 수집 실패 = ingest_jobs failed의 논문 수 한 질의
 *   · 한도 정지 = llm_policy 직접 select(행이 없으면 정지도 없다)
 *   · 수확 지연 = 실패 중 섹션이 읽은 job_policy 행 재사용 + coverage.ts loadCoverage(잡 넷 — 잡마다 집계 1~2개, github·authors는
 *     대상 함수가 목록을 먼저 읽는다). coverage는 5분 캐시(COVERAGE_CACHE_TTL_MS — /status/jobs와 한 칸)라 대개 질의 0이다
 * 질의 수: 정상(실패한 잡 없음) = 2(데몬) + 1(job_policy) + 켜진 잡 수(JOB_IDS 이하) + 1(수집) + 1(한도) + 수확 지연분. 실패한 잡이 f개면 + f.
 *
 * 섹션 격리: 여섯 섹션(데몬·실패 중·수집 실패·틱 지연·한도 정지·수확 지연)은 각자 try/catch다. 하나가 던져도 그 섹션만 console.warn
 * 한 줄 남기고 건너뛴다 — 경보가 조용히 꺼지는 것이 가장 나쁜 실패라, 전부 아니면 전무로 두지 않는다.
 *
 * 판정 술어는 화면들과 한 벌이다: 실패 어휘 status-vocab FAILING_STATUSES(/status/jobs 띠) · 틱 지연 heartbeat.tickStale ·
 * 정지 view.pausedUntilOf(지난 시각은 정지가 아니다) · 켜짐 = 잡 행 enabled, 없으면 메타 기본(policy.resolveJobPolicy와 같은 규칙).
 *
 * @/jobs/view는 loadHomeAlert 안에서 동적 import한다(판정 R33 — view → registry → 러너 전부가 홈 모듈 그래프에 실리지
 * 않게. src/ops/status-data.ts와 같은 관례). 여기서 정적으로 읽는 jobs 모듈은 DB 질의·상수뿐이다. @/jobs/coverage도 같은
 * 이유로 수확 지연 섹션 안에서 동적 import한다(수확기 대상 함수 @/ingest/* 를 홈 모듈 그래프에 싣지 않게 — 정적으로는 type만).
 */
import { and, countDistinct, desc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ingestJobs, jobRuns, llmPolicy } from "@/db/schema";
import { loadHeartbeat, tickStale } from "@/jobs/heartbeat";
import { loadJobPolicyRows } from "@/jobs/policy";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { FAILING_STATUSES, stopReasonText } from "@/jobs/status-vocab";
import { LLM_PROVIDERS } from "@/jobs/llm-vocab";
import type { JobId } from "@/jobs/ids";
import type { CoverageJob } from "@/jobs/coverage";
import { fmtAbs, fmtDate, fmtSpan } from "@/app/format-time";

export type HomeAlert = { severity: "action" | "info"; label: string; text: string; href: string; more: number };

/** 등급 낱말(스펙 §5 요소 2 — 색만으로 전달하지 않는다, 낱말 병기). */
export const ALERT_LABEL = {
  daemonDown: "데몬 정지", failing: "실패 중", ingestFailed: "수집 실패", info: "참고", coverageStale: "수확 지연",
} as const;

/** 같은 action 안의 순서 = 스펙 §6 표 순서. 표에 없는 낱말은 그 뒤(입력 순서). */
const ACTION_ORDER: readonly string[] = [ALERT_LABEL.daemonDown, ALERT_LABEL.failing, ALERT_LABEL.ingestFailed];
const JOBS_HREF = "/status/jobs";
/** 수확 지연 문구의 대상 낱말·단위+조사(잡별 수확 단위 — coverage.ts 대상 정의). */
const COVERAGE_NOUN = {
  s2: ["논문", "편이"], cwc: ["논문", "편이"], github: ["저장소", "개가"], authors: ["저자", "명이"],
} as const satisfies Record<CoverageJob, readonly [string, string]>;
type PolicyRows = Awaited<ReturnType<typeof loadJobPolicyRows>>;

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
async function failingJobs(db: Db, rows: PolicyRows): Promise<{ id: JobId; lastOkAt: Date | null }[]> {
  const enabled = JOB_ORDER.filter((id) => rows[id]?.enabled ?? JOB_META[id].defaults.enabled);
  if (enabled.length === 0) return [];
  // 미완 행(finished_at null)은 "도는 중"이지 회차 결과가 아니다 — 잡 표의 "마지막"(view jobRow lastRow)과 같은 규칙.
  // 은퇴한 이름(weekly·evolution·notes·judge)은 켜진 잡 목록(JOB_ORDER)에 없어 저절로 빠진다.
  // 잡별 limit 1을 순차로 — 머리 주석(DISTINCT ON을 피하는 이유 · 병렬 금지).
  const failing: JobId[] = [];
  for (const id of enabled) {
    const [last] = await db
      .select({ status: jobRuns.status })
      .from(jobRuns)
      .where(and(eq(jobRuns.job, id), isNotNull(jobRuns.finishedAt)))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
    if (last && FAILING_STATUSES.includes(last.status)) failing.push(id);
  }
  // 마지막 성공 = 종결된 ok(ops/job-runs isOkRun과 같은 술어) — 실패한 잡에 대해서만 묻는다.
  const out: { id: JobId; lastOkAt: Date | null }[] = [];
  for (const id of failing) {
    const [ok] = await db
      .select({ startedAt: jobRuns.startedAt })
      .from(jobRuns)
      .where(and(eq(jobRuns.job, id), eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt)))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
    out.push({ id, lastOkAt: ok?.startedAt ?? null });
  }
  return out;
}

/** 정지 해제 시각 — 오늘이면 "14:00", 아니면 "10-03 09:00"(날짜가 다르면 시:분만으로는 언제인지 모른다). */
function resumeClock(until: Date, now: Date): string {
  const abs = fmtAbs(until);
  return fmtDate(until) === fmtDate(now) ? abs.slice(6) : abs;
}

type Found = Omit<HomeAlert, "more">[];
type View = Pick<typeof import("@/jobs/view"), "daemonLockHeld" | "pausedUntilOf">;

/** 섹션 하나를 격리해 돌린다 — 던지면 한 줄 warn 후 빈 결과(그 섹션의 경보만 사라진다). */
async function section<T>(name: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.warn(`[home-alert] ${name} 섹션 건너뜀 — ${e instanceof Error ? e.message : String(e)}`);
    return fallback;
  }
}

export async function loadHomeAlert(db: Db, now: Date): Promise<HomeAlert | null> {
  // 동적 import 실패는 view에 기대는 데몬·한도 섹션만 건너뛴다(잡·수집 실패는 view 없이 선다).
  const view = await section<View | null>("view 로드", async () => {
    const { daemonLockHeld, pausedUntilOf } = await import("@/jobs/view");
    return { daemonLockHeld, pausedUntilOf };
  }, null);
  const found: Found = [];

  // ① 데몬 — 잠금이 없으면 정지(행동 필요), 잠금은 있는데 맥박이 멎었으면 지연(참고, 아래 ④에서 넣는다 — 표 순서).
  // ④가 ①의 두 사실(잠금·맥박)을 쓰므로 ①이 실패하면 ④도 못 한다.
  const daemon = view
    ? await section("데몬", async () => {
        const held = await view.daemonLockHeld(db);
        const beat = await loadHeartbeat(db);
        return { held, beat };
      }, null)
    : null;
  if (daemon && !daemon.held) {
    // 종료 사유(2026-10-25 후속 5)는 /status/jobs 띠와 같은 낱말(status-vocab stopReasonText) — 내비 점의 문구(nav-status)도 이 text를 쓴다.
    // 로그 마지막 줄은 싣지 않는다(홈 한 줄에는 길다 — 누르면 /status/jobs 띠가 보인다).
    found.push({
      severity: "action", label: ALERT_LABEL.daemonDown, href: JOBS_HREF,
      text: daemon.beat
        ? `데몬이 멈춰 있습니다 · 마지막 틱 ${fmtAbs(daemon.beat.tickAt)} · 종료 사유: ${stopReasonText(daemon.beat.stopReason)}`
        : "데몬이 멈춰 있습니다",
    });
  }

  // ② 실패 중 — 잡마다 한 건(가장 앞 잡이 줄에 서고 나머지는 "외 N건"으로 센다).
  // 정책 행(select만 — 행이 없으면 메타 기본값, INSERT 없음)은 ②가 읽고 ⑥이 다시 쓴다.
  let policyRows: PolicyRows | null = null;
  for (const f of await section("실패 중", async () => {
    policyRows = await loadJobPolicyRows(db);
    return failingJobs(db, policyRows);
  }, [])) {
    found.push({
      severity: "action", label: ALERT_LABEL.failing, href: JOBS_HREF,
      text: `${JOB_META[f.id].label} · ${f.lastOkAt ? `마지막 성공 ${fmtDate(f.lastOkAt)}` : "성공 기록 없음"}`,
    });
  }

  // ③ 수집 실패 — 논문 수의 모집단은 src/ops/status-data.ts의 failedPapers와 같다(ingest_jobs failed를 논문으로 묶은 수 —
  // 논문 cascade라 조인 없이 같다). 한쪽 정의가 바뀌면 같이 바꾼다(/status와 홈이 같은 수를 말해야 한다).
  const failedPapers = await section("수집 실패", async () => {
    const [{ n }] = await db.select({ n: countDistinct(ingestJobs.paperId) }).from(ingestJobs).where(eq(ingestJobs.status, "failed"));
    return Number(n);
  }, 0);
  if (failedPapers > 0) found.push({ severity: "action", label: ALERT_LABEL.ingestFailed, text: `논문 ${failedPapers}편`, href: "/status" });

  // ④ 틱 지연(참고) — 잠금이 없으면 tickStale이 false다(정지는 지연이 아니다 — ①이 말한다).
  if (daemon?.beat && tickStale(daemon.held, daemon.beat.tickAt, now)) {
    found.push({
      severity: "info", label: ALERT_LABEL.info, href: JOBS_HREF,
      text: `데몬 응답이 늦습니다 · 틱 ${fmtSpan(now.getTime() - daemon.beat.tickAt.getTime())} 전`,
    });
  }

  // ⑤ 공급자 한도 정지(참고) — llm_policy는 읽기만(loadLlmPolicy는 행이 없으면 만든다).
  // 문구의 시각은 llm_policy의 정지 시각 그대로라 추정일 수 있다(/status/jobs는 pauseEstimated로 구분하지만, 그 판정은
  // job_runs 전 표 jsonb 스캔이라 매 요청 도는 홈에서는 쓰지 않는다). 그래서 "자동 재개"는 약속이 아니라 기록된 시각이다.
  if (view) {
    for (const text of await section("한도 정지", async () => {
      const [llm] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
      const out: string[] = [];
      if (llm) {
        for (const p of LLM_PROVIDERS) {
          const until = view.pausedUntilOf(llm, p, now);
          if (until) out.push(`${p} 한도 정지 · ${resumeClock(until, now)} 자동 재개`);
        }
      }
      return out;
    }, [] as string[])) {
      found.push({ severity: "info", label: ALERT_LABEL.info, href: JOBS_HREF, text });
    }
  }

  // ⑥ 수확 지연(참고) — 켜진 수확 잡 중 목표 최대 나이의 두 배를 넘긴 대상이 2개 이상·대상의 1/10 이상인 것(coverage.ts
  // coverageState — /status/jobs 범위 줄과 같은 판정). coverage는 수확기 대상 함수(@/ingest/*)를 끌고 오므로 view처럼 여기서
  // 동적 import한다. 정책 행은 ②가 이미 읽었으면 그것을 쓴다(②가 실패했으면 여기서 다시 읽는다 — 섹션 격리).
  for (const text of await section("수확 지연", async () => {
    const { loadCoverage, coverageState, ageDays } = await import("@/jobs/coverage");
    const rows = policyRows ?? await loadJobPolicyRows(db);
    const out: string[] = [];
    for (const c of Object.values(await loadCoverage(db, { now }))) {
      // stale은 수확 기록이 있는 대상만 센다 — oldestAt 검사는 타입을 좁히려는 것뿐이다.
      if (!(rows[c.job]?.enabled ?? JOB_META[c.job].defaults.enabled) || coverageState(c) !== "stale" || c.oldestAt == null) continue;
      const [noun, unit] = COVERAGE_NOUN[c.job];
      out.push(`${JOB_META[c.job].label} — ${noun} ${c.stale}${unit} 목표 ${c.targetDays}일의 두 배를 넘김(가장 오래된 것 ${ageDays(c.oldestAt, now)}일 전)`);
    }
    return out;
  }, [] as string[])) {
    found.push({ severity: "info", label: ALERT_LABEL.coverageStale, href: JOBS_HREF, text });
  }

  return pickAlert(found);
}
