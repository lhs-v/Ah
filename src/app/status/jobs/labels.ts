/**
 * /status/jobs 화면 어휘·순수 헬퍼 한 벌(실행 구조 리뉴얼 §5·§6 · T9).
 *
 * 왜 한 파일인가: 잡 표·이력 표·상단 띠와 /status 이력 요약이 **같은 상태를 같은 말**로 불러야 한다
 * (entity-labels.ts·format-time.ts와 같은 판단 — 라벨이 두 벌이면 같은 회차가 화면마다 다르게 읽힌다.
 * 구 /status가 blocked·aborted를 "실패"로 적던 것(스펙 §1)이 바로 그 두 벌의 결과였다).
 *
 * 이 파일은 **조립만** 한다(R18·R19·R27): 잡 라벨 조회 함수·옛 잡 라벨 표는 두지 않는다 — 그 표
 * (LEGACY_JOB_LABELS)와 조회 함수(jobLabelOf)는 @/jobs/registry-meta 한 벌이고, 화면은 T8 RunView.label
 * (toRunView가 이미 채운 값)을 그대로 쓴다(옛 초안의 runJobLabel은 폐기). 톤 색도 @/jobs/status-vocab의
 * TONE_COLOR 한 벌을 import만 한다(자체 표 폐기). 이력 행 타입은 T8 RunView 한 벌 — 여기도 사본을 두지 않는다.
 *
 * 클라 번들 규율(§6 끝): 클라 컴포넌트가 이 파일을 import하므로 **값 import는 순수 모듈**
 * (registry-meta·status-vocab·ids·llm-vocab·policy-bounds·format-time)뿐이다. 서버 모듈(@/jobs/view)은 `import type`만 —
 * 번들에서 지워진다. tests/home/status-jobs-structure.test.ts가 이 규율을 지킨다.
 *
 * 서버 컴포넌트(jobs-table·/status page)도 여기서 값을 가져간다 — "use client" 파일의 비컴포넌트 export는
 * 서버에서 클라 참조로 바뀌어 값으로 못 쓰므로, 공용 상수(JOB_GRID 등)는 반드시 이 중립 모듈에 둔다.
 */
import { JOB_META, JOB_ORDER, type JobGroup, type JobMode } from "@/jobs/registry-meta";
import { FAILING_STATUSES, IN_PROGRESS_VOCAB, STATUS_VOCAB, TONE_COLOR, stopReasonText } from "@/jobs/status-vocab";
import { isJobId, type JobId, type JobRunStatus } from "@/jobs/ids";
import { LLM_PROVIDERS, otherProvider, type LlmProvider } from "@/jobs/llm-vocab";
import { fmtAbs, fmtSpan, fmtWhen, fmtYmd } from "@/app/format-time";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { DaemonView, JobRowView, KindRowView } from "@/jobs/view";
import type { KindTally } from "@/jobs/kind-tally";

/** 화면 새로 고침 주기 — 현행 /status처럼 서버 컴포넌트를 router.refresh()로 다시 읽는다(auto-refresh.tsx). */
export const JOBS_REFRESH_MS = 30_000;
/** 이력 표 행 수(스펙 §5 "최근 50"). */
export const HISTORY_LIMIT = 50;
/** 잡 행 펼침의 최근 회차 수(스펙 §6-3 "최근 5회차"). */
export const RECENT_PER_JOB = 5;

/** 잡 표 격자 — 열 5(잡·상태·주기/상한·마지막·다음) + 행 끝 조작 칸. 머리와 행이 같은 값을 써야 칸이 맞는다.
 *  열 순서 = 중요도(NN/g data tables — 무엇이 → 지금 어떤 상태로 → 어떤 규칙으로 → 마지막에 어땠고 → 다음은 언제 → 조작). 폭은 그 칸의 가장 긴
 *  내용이 한 줄에 들게 잡은 값(상태 "진행 중"·주기 "시간당 12"·다음 "MM-DD HH:mm 예정"·조작 = 켜짐 + [지금 실행]) — 10-07 통일 3묶음에서 값은 유지. */
export const JOB_GRID = "minmax(150px, 1.3fr) 64px 88px minmax(170px, 2fr) 104px 184px";
export const JOB_HEADERS = ["잡", "상태", "주기/상한", "마지막", "다음"] as const;
/** 숫자 열(주기/상한 — "7일마다"·"시간당 12") — 머리와 칸이 같이 우측 정렬 + tabular-nums(자릿수가 세로로 선다; 홈 비율 설계 §2 "견주기(표)"). */
export const JOB_NUM_HEADERS: ReadonlySet<string> = new Set(["주기/상한"]);
export const NUM_CELL = { textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;
/** 이력 행 "결과"(회차 상태) 칸 폭 — 5어휘 중 가장 긴 라벨이 한 줄에 드는 폭(산식 그대로 — 옛 64는 "막힘(한도)" 기준).
 *  2026-10-19 aborted 라벨이 "중단(프로세스 종료)"로 길어져: 13px 한글 8자 ≈ 104 + 괄호·공백 ≈ 13 → 117 → 8pt 올림 120.
 *  /status 실행 이력(page RUN_COL)과 /status/jobs 이력 표(history-table GRID)가 같은 값을 쓴다. */
export const STATUS_COL_W = 120;

/** 화면의 공급자 어휘 — @/jobs/llm-vocab 한 벌의 별칭(사본 아님 — 최종 리뷰 m7·m8). 폴백 상대는 llm-vocab otherProvider. */
export type Provider = LlmProvider;
export const PROVIDERS: readonly Provider[] = LLM_PROVIDERS;

/** 잡 행의 현재 상태(스펙 §6-3 "대기·진행 중·막힘·꺼짐·백오프"). 회차 결과(STATUS_VOCAB)와 다른 축이다 —
 *  "지금 무엇을 하고 있나". 막힘은 한도(고장 아님)라 오류색을 쓰지 않는다(blocked ≠ failed). */
export const ROW_STATUS_VIEW: Record<JobRowView["status"], { label: string; color: string }> = {
  idle: { label: "대기", color: "var(--muted)" },
  running: { label: "진행 중", color: "var(--accent-teal)" },
  blocked: { label: "막힘", color: "var(--accent-gold)" },
  off: { label: "꺼짐", color: "var(--muted)" },
  backoff: { label: "백오프", color: "var(--warn-soft)" },
};

export const GROUP_ORDER: readonly JobGroup[] = ["llm", "harvest"];
export const GROUP_LABEL: Record<JobGroup, string> = { llm: "LLM 잡", harvest: "수확 잡" };

/** ⓘ 호버 세 줄(J6) — 무엇·언제·왜. title 속성에 "\n"으로 이어 붙이면 브라우저 툴팁이 세 줄로 선다. */
export function describeLines(d: { what: string; when: string; why: string }): [string, string, string] {
  return [`무엇 — ${d.what}`, `언제 — ${d.when}`, `왜 — ${d.why}`];
}

/** 끝난 회차의 상태 → 라벨·색(STATUS_VOCAB·TONE_COLOR 한 벌). 잡 행 "마지막"·큐레이터 카드가 쓴다. */
export function doneStatusView(status: JobRunStatus): { label: string; color: string } {
  const v = STATUS_VOCAB[status];
  return { label: v.label, color: TONE_COLOR[v.tone] };
}

/** 회차 상태 → 라벨·색. 진행 중 행의 status는 여는 쪽이 적은 자리값(ok — 기본값은 0056에서 없앴다)이거나 다시 연 버킷의
 *  직전 집계라 뜻이 없다 — finishedAt null로 먼저 가른다(IN_PROGRESS_VOCAB).
 *  finishedAt은 RunView의 ISO 문자열 그대로(null 여부만 본다). */
export function runStatusView(status: JobRunStatus, finishedAt: string | null): { label: string; color: string } {
  if (finishedAt == null) return { label: IN_PROGRESS_VOCAB.label, color: TONE_COLOR[IN_PROGRESS_VOCAB.tone] };
  return doneStatusView(status);
}

/** 소요 — RunView.durationMs를 사람 말로(구 /status page.tsx fmtDuration의 표기를 이었다 — 두 화면이 한 벌).
 *  미완(finishedAt null)은 "진행 중", 끝났는데 소요를 모르면 "—"(지어내지 않는다).
 *  aborted(좌초)도 "—": 그 행의 finished_at은 회차가 끝난 시각이 아니라 다음 기동이 좌초 행을 닫은 시각이라, 두 시각의 간격은
 *  걸린 시간이 아니라 "프로세스가 죽어 있던 시간"까지 더한 값이다(10-18 저자 프로필 회차가 "20시간"으로 보였다 — 2026-10-19). */
export function fmtRunDuration(durationMs: number | null, finishedAt: string | null, status?: JobRunStatus): string {
  if (finishedAt == null) return "진행 중";
  if (status === "aborted") return "—";
  if (durationMs == null) return "—";
  const s = Math.round(durationMs / 1000);
  if (s < 60) return `${s}초`;
  return `${Math.floor(s / 60)}분 ${s % 60}초`;
}

export function providerModelText(r: { provider: string | null; model: string | null }): string {
  if (!r.provider) return "—";
  return r.model ? `${r.provider} · ${r.model}` : r.provider;
}

/** 잡 행을 그룹(LLM → 수확)으로 나누고 그룹 안은 JOB_ORDER 순. 입력 순서를 믿지 않는다(로더가 바뀌어도 화면 순서 고정). */
export function groupRows<T extends { id: JobId; group: JobGroup }>(
  rows: readonly T[],
): { group: JobGroup; label: string; rows: T[] }[] {
  const rank = (id: JobId) => {
    const i = JOB_ORDER.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return GROUP_ORDER
    .map((group) => ({
      group,
      label: GROUP_LABEL[group],
      rows: rows.filter((r) => r.group === group).sort((a, b) => rank(a.id) - rank(b.id)),
    }))
    .filter((g) => g.rows.length > 0);
}

/** 이력 잡 필터 — ""는 전체. */
export function filterRuns<T extends { job: string }>(runs: readonly T[], job: string): T[] {
  return job === "" ? [...runs] : runs.filter((r) => r.job === job);
}

/** 이력 필터 선택지 — 현행 잡 전부(JOB_ORDER) + 이력에 실제로 있는 구 이름만(라벨은 RunView.label 그대로). */
export function historyJobOptions(runs: readonly { job: string; label: string }[]): { value: string; label: string }[] {
  const legacy = new Map<string, string>();
  for (const r of runs) if (!isJobId(r.job) && !legacy.has(r.job)) legacy.set(r.job, r.label);
  return [
    ...JOB_ORDER.map((id) => ({ value: id as string, label: JOB_META[id].label })),
    ...[...legacy].map(([value, label]) => ({ value, label })),
  ];
}

/** "다음" 칸 — 시간당 상한에 닿았으면 재개 시각(백로그가 있어도 지금은 안 뽑히므로 먼저), 백로그가 있으면 그 수(즉시·배치 잡),
 *  없으면 예정 시각(주기 잡·백오프), 모두 없으면 —. 지난 rateResetAt(30초 새로고침 사이)은 무시한다.
 *  next.at·rateResetAt은 R17·R32대로 ISO 문자열이다 — 여기서만 Date로 바꿔 비교·포맷한다. HH:MM은 fmtAbs의 시각 부분. */
export function nextText(next: JobRowView["next"], now: number): string {
  if (next.rateResetAt) {
    const at = new Date(next.rateResetAt);
    if (at.getTime() > now) return `상한 · ${fmtAbs(at).slice(6)} 재개`;
  }
  if (next.backlog != null && next.backlog > 0) return `백로그 ${next.backlog}`;
  if (next.at) {
    const at = new Date(next.at);
    return at.getTime() <= now ? "지금 가능" : `${fmtAbs(at)} 예정`;
  }
  return "—";
}

/** 펼침의 "범위" 줄(수확 커버리지 — src/jobs/coverage.ts). 예: `대상 95 · 가장 오래된 수확 3일 전 · 목표 10일`, 목표의 두 배를
 *  넘긴 대상이 있으면 ` · 지연 k개`(경보는 비율로 따로 판정 — 몇 개는 영구 실패일 수 있다), 아직 안 본 대상이 있으면 ` · 아직 안 본 2`,
 *  목표를 못 지키면 그 원인대로 — 예산이 회차를 잘랐으면(budgetBound — github 무인증) ` · 예산으로는 P일(GitHub 토큰이면 한 회차에 전부)`,
 *  아니면 주기가 길어서다(예산 없는 s2·cwc도 같다) ` · 지금 주기로는 P일`.
 *  일수는 view가 이미 계산해 내린다 — 여기는 조립만. 수확 기록이 하나도 없으면 나이 대신 "수확 기록 없음"(대상 0이면 생략). */
export function coverageLine(c: NonNullable<JobRowView["coverage"]>): string {
  const parts = [`대상 ${c.targets}`];
  if (c.oldestDays != null) parts.push(c.oldestDays === 0 ? "가장 오래된 수확 오늘" : `가장 오래된 수확 ${c.oldestDays}일 전`);
  else if (c.targets > 0) parts.push("수확 기록 없음");
  parts.push(`목표 ${c.targetDays}일`);
  if (c.stale > 0) parts.push(`지연 ${c.stale}개`);
  if (c.never > 0) parts.push(`아직 안 본 ${c.never}`);
  if (c.achievableDays > c.targetDays) {
    parts.push(c.budgetBound ? `예산으로는 ${c.achievableDays}일(GitHub 토큰이면 한 회차에 전부)` : `지금 주기로는 ${c.achievableDays}일`);
  }
  return parts.join(" · ");
}

/** 펼침의 "소요" 줄(한 바퀴에 얼마나 걸리나 — src/jobs/view.ts PaceView, 10-05). 수는 view가 계산해 내린다 — 여기는 조립만.
 *   curate: `안 본 개념 269종 · 이번 회차 2장(30종씩) · 지금 주기로 약 5회차(약 35일)에 한 바퀴` · 없으면 `안 본 개념 없음`.
 *           굴림 상한 안에 안 끝나면 회차·일수에 "이상". 다시 볼 개념(이미 실렸지만 개별로 안 봤거나 본문이 바뀐 것)이 있으면 끝에
 *           ` · 다시 볼 개념 98종`(0이면 그 조각 없음 — 앞의 장 수·한 바퀴는 안 본 개념만의 수다).
 *   rate:  `백로그 논문 12 · 시간당 최대 5 → 약 3시간` · 조용한 시간 창이 하루 일부만 열려 있으면
 *           ` · 창 안에서(하루 6시간 — 약 2일)` · 백로그가 세는 상한에 닿았으면 수와 시간에 "이상".
 *           일일 호출 상한·공급자 정지·다른 잡과의 교대는 반영하지 않은 값이라 "약"이다. */
export function paceLine(p: NonNullable<JobRowView["pace"]>): string {
  if (p.kind === "curate") {
    const recheck = p.recheck > 0 ? ` · 다시 볼 개념 ${p.recheck}종` : "";
    if (p.fresh === 0) return `안 본 개념 없음${recheck}`;
    const more = p.more ? " 이상" : "";
    return `안 본 개념 ${p.fresh}종 · 이번 회차 ${p.batches}장(${p.batchSize}종씩) · 지금 주기로 약 ${p.rounds}회차${more}(약 ${p.days}일${more})에 한 바퀴${recheck}`;
  }
  const more = p.atLeast ? " 이상" : "";
  const parts = [`백로그 ${p.unit} ${p.backlog}${more}`, `시간당 최대 ${p.perHour} → 약 ${p.hours}시간${more}`];
  if (p.windowHours != null && p.days != null) parts.push(`창 안에서(하루 ${p.windowHours}시간 — 약 ${p.days}일${more})`);
  return parts.join(" · ");
}

/** 공급자 배지(스펙 §6-1). until null = 정지 아님(R2). reset_at을 못 읽은 정지는 until = 지금+1h(추정) —
 *  JobsStateView.providers.<p>.estimated(R18)가 참이면 "(추정)"을 붙인다. pausedUntil은 R17·R32대로 ISO
 *  문자열이다 — 여기서만 Date로 바꿔 비교·포맷한다. */
export function providerState(
  p: { pausedUntil: string | null; estimated: boolean },
  now: number,
): { paused: boolean; label: string; color: string } {
  if (p.pausedUntil) {
    const until = new Date(p.pausedUntil);
    if (until.getTime() > now) {
      return {
        paused: true,
        label: `막힘 · 재개 예정${p.estimated ? "(추정)" : ""} ${fmtAbs(until)}`,
        color: "var(--accent-gold)",
      };
    }
  }
  return { paused: false, label: "정상", color: "var(--ok)" };
}

/** 띠의 용어 풀이(브리프 B1) — 데몬 칸 title 툴팁 두 줄. 두 낱말은 이 둘로만 부른다(옛 "마지막 틱"은 작업 기록을
 *  가리켜 살아 있는 한가한 데몬을 죽은 것처럼 읽히게 했다). */
export const DAEMON_TERMS: readonly [string, string] = [
  "틱 — 데몬이 안전망 주기마다 찍는 맥박(살아서 할 일을 판정하고 있다). 할 일이 없어도 찍힌다.",
  "마지막 작업 — 데몬이 실제로 잡을 돌린 가장 최근 기록(잡·결과). 할 일이 없으면 오래된 값이 정상이다.",
];

export type DaemonStripView = {
  head: { label: string; color: string };
  tick: { text: string; color: string };
  /** lead = 앞말(평문), status = 색을 입힐 낱말(STATUS_VOCAB·진행 중 어휘) — 기록이 없으면 null. */
  work: { lead: string; status: { label: string; color: string } | null };
  lock: string;
  /** "기동 MM-DD HH:mm" — heartbeat 행이 없거나 데몬 정지면 null. */
  started: string | null;
  /** 정지 줄(2026-10-25 후속 5) — 정지 ∧ heartbeat 행이 있을 때만: `종료 사유: <사유 | 기록 없음(급정지)>`와 `마지막 로그: <줄>`(없으면 null). */
  stop: { reason: string; crashed: boolean; log: string | null } | null;
};

/** 정지 시각의 시계 — 오늘이면 "HH:mm", 아니면 "MM-DD HH:mm"(날짜가 다르면 시:분만으로는 언제인지 모른다 — alerts.ts resumeClock과 같은 규칙). */
function clockOf(d: Date, now: number): string {
  const abs = fmtAbs(d);
  return abs.slice(0, 5) === fmtAbs(new Date(now)).slice(0, 5) ? abs.slice(6) : abs;
}

/**
 * 띠의 데몬 칸(브리프 B1) — "틱"(heartbeat — 살아서 판정 중)과 "마지막 작업"(job_runs — 실제로 돌렸다)을 따로 말한다.
 *   가동: `데몬 가동 · 틱 12초 전 · 마지막 작업 2시간 전 — 개념 큐레이션 실패 · 잠금 보유`
 *         틱 지연(tickStale)이면 경고색 `틱 지연 4분`, heartbeat 행이 없으면 `틱 기록 없음`.
 *   정지: `데몬 정지 · 마지막 틱 16:29(3시간 전) · 마지막 작업 …` (잠금 없음 — 지연이 아니라 멎었다. 기동 시각은 싣지 않는다) +
 *         정지 줄 `종료 사유: <stop_reason | 기록 없음(급정지)> · 마지막 로그: <logs/notes-run.log 마지막 줄 120자>`(2026-10-25 후속 5 —
 *         맥박이 끊긴 것만으로는 왜 멈췄는지 몰랐다. 낱말은 "맥박"이 아니라 띠의 정해진 용어 "틱"이다 — DAEMON_TERMS).
 *   작업: 상태 낱말·색은 STATUS_VOCAB 한 벌(doneStatusView), 진행 중이면 `지금 <잡> 실행 중`(IN_PROGRESS_VOCAB 색),
 *         기록이 없으면 `작업 기록 없음`.
 * 시각은 ISO 문자열(R17·R32) — 여기서만 Date로 바꾼다. 틱 길이는 초까지(fmtSpan), 작업 시각은 fmtWhen.
 */
export function daemonStripView(d: DaemonView, now: number): DaemonStripView {
  const tickAge = d.tickAt == null ? null : fmtSpan(now - new Date(d.tickAt).getTime());
  const tick = tickAge == null
    ? { text: "틱 기록 없음", color: "var(--muted)" }
    : !d.alive
      ? { text: `마지막 틱 ${clockOf(new Date(d.tickAt!), now)}(${tickAge} 전)`, color: "var(--muted)" }
      : d.tickStale
        ? { text: `틱 지연 ${tickAge}`, color: TONE_COLOR.warn }
        : { text: `틱 ${tickAge} 전`, color: "var(--muted)" };
  const w = d.lastWork;
  const work: DaemonStripView["work"] = w == null
    ? { lead: "작업 기록 없음", status: null }
    : w.status === "running"
      ? { lead: "", status: { label: `지금 ${w.label} 실행 중`, color: TONE_COLOR[IN_PROGRESS_VOCAB.tone] } }
      : { lead: `마지막 작업 ${fmtWhen(new Date(w.at), now)} — ${w.label} `, status: doneStatusView(w.status) };
  return {
    head: d.alive ? { label: "데몬 가동", color: "var(--ok)" } : { label: "데몬 정지", color: "var(--err)" },
    tick,
    work,
    lock: d.lockHeld ? "잠금 보유" : "잠금 없음",
    // 정지면 기동 시각을 보이지 않는다 — 그것은 죽은 프로세스의 기동이라 "지금 돌고 있다"로 오독된다.
    started: d.startedAt == null || !d.alive ? null : `기동 ${fmtAbs(new Date(d.startedAt))}`,
    stop: d.alive || d.stop == null ? null : {
      reason: `종료 사유: ${stopReasonText(d.stop.reason)}`,
      crashed: d.stop.reason == null,
      log: d.stop.lastLog == null ? null : `마지막 로그: ${d.stop.lastLog}`,
    },
  };
}

/** "실패 중" 칸에 이름으로 적는 잡 수 — 넘으면 "외 N"(툴팁에는 전부). */
export const FAILING_NAMES_SHOWN = 3;

/** failingJobsView 입력 — JobRowView에서 쓰는 칸만(띠는 잡 행을 그대로 넘긴다). */
export type FailingInput = Pick<JobRowView, "label" | "last"> & { policy: Pick<JobRowView["policy"], "enabled"> };

/**
 * 띠의 "실패 중" 칸 — 최근 회차(잡 행의 last — 마지막 종결 회차)가 실패·좌초로 끝난 **켜진** 잡. 마지막 작업(전 잡 최신
 * 1행)만으로는 하루 1회 도는 잡의 실패가 다음 잡의 성공 행에 곧바로 가려진다(09-27~ curate가 나흘 매 회차 실패했는데
 * 아무도 몰랐다). 새 질의 없이 loadJobsState의 잡 행만 쓴다. 꺼 둔 잡의 옛 실패는 세지 않고, 하나도 없으면 null —
 * 칸 자체를 두지 않는다(늘 보이는 "실패 0"은 소음이다). 이름 순서는 입력(JOB_ORDER) 그대로, 색은 STATUS_VOCAB 실패색.
 */
export function failingJobsView(jobs: readonly FailingInput[]): { text: string; color: string; title: string } | null {
  const hit = jobs.flatMap((j) =>
    j.policy.enabled && j.last != null && FAILING_STATUSES.includes(j.last.status) ? [{ label: j.label, status: j.last.status }] : []);
  if (hit.length === 0) return null;
  const rest = hit.length - FAILING_NAMES_SHOWN;
  const names = hit.slice(0, FAILING_NAMES_SHOWN).map((h) => h.label).join("·");
  return {
    text: `실패 중 ${hit.length} — ${names}${rest > 0 ? ` 외 ${rest}` : ""}`,
    color: TONE_COLOR[STATUS_VOCAB.failed.tone],
    title: hit.map((h) => `${h.label} — ${STATUS_VOCAB[h.status].label}`).join("\n"),
  };
}

/** 전역 정책 카드 폼 = llm_policy의 편집 가능한 9칸(스펙 §4). paused_*·updated_at은 폼이 아니다. */
export type LlmPolicyForm = {
  provider: Provider;
  fallback: boolean;
  claudeModel: string | null;
  claudeEffort: string | null;
  codexModel: string | null;
  codexEffort: string | null;
  windowStartHour: number;
  windowEndHour: number;
  dailyCap: number | null;
};

/** 저장 본문 — 9칸을 **이름으로 나열**한다. LlmPolicy 행 전체를 넘겨받아도 id·paused·updatedAt이 새지 않는다. */
export function llmPatchOf(f: LlmPolicyForm): LlmPolicyForm {
  return {
    provider: f.provider,
    fallback: f.fallback,
    claudeModel: f.claudeModel,
    claudeEffort: f.claudeEffort,
    codexModel: f.codexModel,
    codexEffort: f.codexEffort,
    windowStartHour: f.windowStartHour,
    windowEndHour: f.windowEndHour,
    dailyCap: f.dailyCap,
  };
}

/** 공급자별 칸 읽기 — claude_model/effort · codex_model/effort가 따로다(구 공용 effort 폐지 — §1). */
export function providerField(f: LlmPolicyForm, p: Provider, field: "model" | "effort"): string | null {
  if (p === "claude") return field === "model" ? f.claudeModel : f.claudeEffort;
  return field === "model" ? f.codexModel : f.codexEffort;
}

export function withProviderField(
  f: LlmPolicyForm, p: Provider, field: "model" | "effort", v: string | null,
): LlmPolicyForm {
  if (p === "claude") return field === "model" ? { ...f, claudeModel: v } : { ...f, claudeEffort: v };
  return field === "model" ? { ...f, codexModel: v } : { ...f, codexEffort: v };
}

/** 잡·종류의 "다르게"(J3 덮어쓰기) 초안 — 공급자·모델·effort 세 칸을 한 묶음으로 켜고 끈다. 주 묶음과 폴백 묶음이 같은 모양이다. 켜져 있으면 공급자는
 *  구체 값이다(검증기: provider 없이 model·effort 불가). model·effort가 둘 다 null이면 칸을 두지 않은 것이라 다음 층(잡 칸 · 추천값)을 따르고,
 *  한 칸만 채우면 빈 칸은 그 공급자의 전역 칸의 같은 칸이다(src/jobs/policy.ts resolveSlot). */
export type OverrideDraft = { on: boolean; provider: Provider; model: string | null; effort: string | null };

/** 잡 행 펼침 편집 초안 — 숫자 칸(rate: 주기 잡은 intervalDays, 나머지는 perHour; null = 레지스트리 기본값) + 주 "다르게" + 폴백 "따로". */
export type JobPolicyDraft = { rate: number | null; override: OverrideDraft; fallback: OverrideDraft };

/** 종류 칸 편집 초안 — 주 "다르게" + 폴백 "따로"(숫자 칸은 잡 것이라 없다). */
export type KindPolicyDraft = { override: OverrideDraft; fallback: OverrideDraft };

/** 빈 칸 이름 — 비운 칸은 그 공급자의 전역 칸의 같은 칸이다. 잡 칸: 둘 다 비우면 묶음을 두지 않은 것이라 추천값을 따른다. 종류 칸: 둘 다 비우면 그 종류의 집 잡 칸(어느 잡인지 이름을 밝힌다 —
 *  KindRowView.homeLabel), 그것도 없으면 추천값. (src/jobs/policy.ts resolveSlot — 주 칸도 폴백 칸도 같은 순서 · 상태와 무관하게 맞는 말) */
export const EMPTY_SLOT_JOB = "전역 칸(둘 다 비우면 추천값)";
export const emptySlotKind = (homeLabel: string): string => `전역 칸(둘 다 비우면 ${homeLabel} 잡 설정 · 추천값)`;

/** 저장 칸 한 묶음 → 초안. 공급자·모델·effort 중 하나라도 차 있으면 켜진 것이고, 공급자가 비었으면 `fallbackProvider`에서 출발한다("다르게"를 켜는 순간 고를 값이 있어야 한다). */
function draftOf(b: { provider: Provider | null; model: string | null; effort: string | null }, fallbackProvider: Provider): OverrideDraft {
  return { on: b.provider != null || b.model != null || b.effort != null, provider: b.provider ?? fallbackProvider, model: b.model, effort: b.effort };
}

/** 주 묶음 초안 시작값 = job_policy 행 **그대로**(JobRowView.raw — 수정 라운드 1 M1). 유효 정책(row.policy)으로 시작하면
 *  빈(null) 칸이 폼에 지금 풀린 값으로 서고, 저장 한 번에 그 값이 덮어쓰기로 박힌다(추천표나 전역 칸을 바꿔도 안
 *  따라간다). 공급자 칸만은 "다르게"를 켜는 순간 고를 값이 있어야 하므로 행에 없으면 유효 공급자에서 출발한다. */
export function initialDraft(row: JobRowView): OverrideDraft {
  return draftOf(row.raw, row.policy.provider);
}

/** 폴백 묶음 초안 시작값 = job_policy 행의 폴백 칸 그대로. 공급자가 비었으면 이 잡의 주 공급자의 반대편에서 출발한다(폴백은 주와 다른 공급자다). */
export function initialFallbackDraft(row: JobRowView): OverrideDraft {
  return draftOf(
    { provider: row.raw.fallbackProvider, model: row.raw.fallbackModel, effort: row.raw.fallbackEffort },
    otherProvider(row.raw.provider ?? row.inheritedProvider),
  );
}

/** 종류 칸 초안 시작값 = llm_kind_policy 행 그대로(KindRowView.raw). 공급자 칸의 출발은 잡과 같은 규칙이다(주는 물려받는 공급자 · 폴백은 주의 반대편). */
export function initialKindDraft(row: KindRowView): KindPolicyDraft {
  const primary = row.raw.provider ?? row.inheritedProvider;
  return {
    override: draftOf(row.raw, row.inheritedProvider),
    fallback: draftOf({ provider: row.raw.fallbackProvider, model: row.raw.fallbackModel, effort: row.raw.fallbackEffort }, otherProvider(primary)),
  };
}

/** 주 공급자를 바꾸면 꺼진 폴백 칸의 공급자를 새 주의 반대편으로 맞춘다 — 폴백을 켤 때 처음부터 주와 겹치지 않게. 켜진 폴백은 사람이 고른 값이라 그대로 둔다(겹치면 저장이 말한다). */
export function withPrimaryProvider<D extends KindPolicyDraft>(d: D, inheritedProvider: Provider): D {
  if (d.fallback.on) return d;
  const primary = d.override.on ? d.override.provider : inheritedProvider;
  return { ...d, fallback: { on: false, provider: otherProvider(primary), model: null, effort: null } };
}

/** 숫자 칸 시작값 = 행 그대로(null = 기본값 — 입력칸은 비고 placeholder가 기본값을 말한다). */
export function rateOf(row: JobRowView): number | null {
  return row.mode === "periodic" ? row.raw.intervalDays : row.raw.perHour;
}

type Cells = { provider: Provider | null; model: string | null; effort: string | null };
const NO_CELLS: Cells = { provider: null, model: null, effort: null };
/** 묶음 초안 → 저장 칸 셋. 끄면 셋 다 null(= 이 층은 공급자를 따로 정하지 않는다). */
function overrideCells(d: OverrideDraft): Cells {
  return d.on ? { provider: d.provider, model: d.model, effort: d.effort } : NO_CELLS;
}
const sameCells = (a: Cells, b: Cells) => a.provider === b.provider && a.model === b.model && a.effort === b.effort;

/**
 * 주 묶음 · 폴백 묶음 저장 본문 — 둘 중 하나라도 바뀌면 **여섯 칸을 함께** 보낸다(바뀐 것이 없으면 빈 객체). 함께 보내는 까닭: 저장 검사는 저장한 뒤의 행에서 폴백 공급자가
 * 그 순간의 실효 주 공급자와 같은지 보므로(src/jobs/policy.ts kindFallbackProviderError · jobFallbackProviderError), 주 묶음만 바꾸는 저장이 옛 폴백 때문에 거부될 수 있다.
 *
 * 묵은 폴백: 주 "다르게"를 끄면 실효 주 공급자는 물려받는 공급자(`inheritedProvider`)가 된다. 사람이 건드리지 않은 폴백 묶음이 그 공급자와 같으면(주를 다른 공급자로 덮어쓰고 있어서만
 * 가능했던 짝) 이 저장에서 폴백 묶음도 비운다 — 안 비우면 "덮어쓰기를 끄는" 저장이 거부된다. 비워도 읽는 값은 달라지지 않는다: 주와 같은 폴백 층은 해석이 건너뛰기 때문이다(resolveCallPolicy).
 * 사람이 폴백을 직접 고쳤으면 그대로 보낸다 — 겹침은 서버가 말한다.
 */
function bundlePatchOf(initial: KindPolicyDraft, current: KindPolicyDraft, inheritedProvider: Provider): Record<string, unknown> {
  const a = overrideCells(initial.override);
  const b = overrideCells(current.override);
  const fa = overrideCells(initial.fallback);
  const fb = overrideCells(current.fallback);
  if (sameCells(a, b) && sameCells(fa, fb)) return {};
  const stale = !current.override.on && current.fallback.on && sameCells(fa, fb) && fb.provider === inheritedProvider;
  const f = stale ? NO_CELLS : fb;
  return { ...b, fallbackProvider: f.provider, fallbackModel: f.model, fallbackEffort: f.effort };
}

/** POST /api/jobs/[id]/policy 본문 — **사용자가 바꾼 칸만** 보낸다(초기 vs 현재). 숫자 칸은 모드별 한 칸
 *  (rate null = 레지스트리 기본값으로). 덮어쓰기는 규약대로 묶음이다: 주·폴백 묶음 가운데 하나라도 바뀌면 여섯 칸을 함께 보낸다(bundlePatchOf — 검증기: model·effort는 provider와 함께).
 *  usesProvider가 아닌 잡(판정·수확)은 덮어쓰기 칸을 아예 보내지 않는다. 바뀐 것이 없으면 빈 객체(화면이 요청을 보내지 않는다 — 검증기는 빈 패치를 거부한다).
 *  inheritedProvider = JobRowView.inheritedProvider(전역 주 공급자). */
export function jobPolicyPatchOf(
  meta: { mode: JobMode; usesProvider: boolean },
  initial: JobPolicyDraft,
  current: JobPolicyDraft,
  inheritedProvider: Provider,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (current.rate !== initial.rate) {
    out[meta.mode === "periodic" ? "intervalDays" : "perHour"] = current.rate;
  }
  if (meta.usesProvider) Object.assign(out, bundlePatchOf(initial, current, inheritedProvider));
  return out;
}

/** POST /api/jobs/kinds/[kind]/policy 본문 — 주·폴백 여섯 칸(바뀐 것이 없으면 빈 객체). inheritedProvider = KindRowView.inheritedProvider(집 잡 칸 → 전역). */
export function kindPolicyPatchOf(initial: KindPolicyDraft, current: KindPolicyDraft, inheritedProvider: Provider): Record<string, unknown> {
  return bundlePatchOf(initial, current, inheritedProvider);
}

// ── 호출 종류 보이기 시안(?kinds= · ?model= — 호출 종류 설계 §7.2 · §7.3) ──────────────────────────────────────────────
// 사용자가 실제 주소에서 시안을 골라 보고 정하면 고르지 않은 시안과 이 어휘를 걷는다(지도 시안 ?spread=·?cam=과 같은 관례).

/** 종류 보이기 시안 — detail 잡 펼침 안 표(기본) · rows 잡 줄 아래 들여 쓴 줄 · table 잡 표 아래 "호출 종류" 표 한 장. */
export const KINDS_VARIANTS = ["detail", "rows", "table"] as const;
export type KindsVariant = (typeof KINDS_VARIANTS)[number];
/** 모델 근거 시안 — chip 칩 + 상태 낱말(기본) · column 근거 칸 · panel 잡 표 위 점검 카드. */
export const MODEL_VARIANTS = ["chip", "column", "panel"] as const;
export type ModelVariant = (typeof MODEL_VARIANTS)[number];

/** ?kinds= 값 → 시안. 모르는 값·없음은 기본(detail). */
export function kindsVariantOf(raw?: string): KindsVariant {
  return (KINDS_VARIANTS as readonly string[]).includes(raw ?? "") ? (raw as KindsVariant) : "detail";
}
/** ?model= 값 → 시안. 모르는 값·없음은 기본(chip). */
export function modelVariantOf(raw?: string): ModelVariant {
  return (MODEL_VARIANTS as readonly string[]).includes(raw ?? "") ? (raw as ModelVariant) : "chip";
}

/** 시안 막대 낱말 — 묶음 이름 · 시안 이름. */
export const KINDS_BAR_TITLE = "종류 보이기";
export const MODEL_BAR_TITLE = "모델 근거";
export const KINDS_VARIANT_LABEL: Record<KindsVariant, string> = { detail: "펼침 안", rows: "줄 아래", table: "표 한 장" };
export const MODEL_VARIANT_LABEL: Record<ModelVariant, string> = { chip: "칩", column: "근거 칸", panel: "점검 카드" };

/** 지금 주소의 검색 칸을 그대로 두고 set만 바꾼 주소 — set의 값이 null이면 그 칸을 지운다. 칸 순서는 지금 주소대로, set에만 있는 칸은 끝에 붙는다. */
export function protoHref(path: string, params: Record<string, string | string[] | undefined>, set: Record<string, string | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k in set) {
      const s = set[k];
      if (s != null) q.append(k, s);
    } else if (v != null) {
      for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
    }
  }
  for (const [k, v] of Object.entries(set)) if (v != null && !(k in params)) q.append(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** 종류 표 열 머리(9칸) · 좁은 칸 폭에서 숨는 둘(토큰 · 웹 검색)은 KIND_WIDE_HEADERS · 숫자 열은 KIND_NUM_HEADERS(머리와 칸이 같이 우측). */
export const KIND_HEADERS = ["종류", "하는 일", "지난 7일 호출", "모델", "큰 모델로 다시", "실패", "못 읽은 답", "토큰", "웹 검색"] as const;
export const KIND_WIDE_HEADERS: ReadonlySet<string> = new Set(["토큰", "웹 검색"]);
export const KIND_NUM_HEADERS: ReadonlySet<string> = new Set(["지난 7일 호출", "큰 모델로 다시", "실패", "못 읽은 답"]);
/** 표 아래 한 줄 — 칸의 뜻(개수 그대로 · 평균의 범위). */
export const KIND_NOTE = "실패 = 실패로 끝난 단위 수(회차 잡은 회차 수) · 못 읽은 답 = 큰 모델로 다시 물은 뒤에도 못 읽은 답 수 · 모두 개수 그대로이고 비율로 바꾸지 않습니다. 토큰은 사용량을 알려 준 호출 한 번의 평균입니다.";

/** 잡 줄들의 종류 줄을 한 장으로 — 같은 종류가 여러 잡 줄에 있어도(정리 노트 잡이 연결 제안도 부른다) 처음 자리에 한 번. */
export function uniqueKindRows<T extends { id: string }>(jobs: readonly { kinds: readonly T[] }[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const j of jobs) for (const k of j.kinds) if (!seen.has(k.id)) { seen.add(k.id); out.push(k); }
  return out;
}

/** 표 머리 곁말 — 종류별 기록이 7일보다 짧으면 시작 날짜를 절대 날짜로 밝힌다(지어내지 않는다). since = JobsStateView.kindsSince(ISO). */
export function kindsHeadNote(since: string | null, now: number): string {
  if (since == null) return "지난 7일 · 종류별 기록이 아직 없음";
  const from = new Date(since);
  return now - from.getTime() < 7 * 86_400_000 ? `지난 7일 · 기록 시작 ${fmtYmd(from)}` : "지난 7일";
}

/** 호출 칸 — 지난 7일에 부른 기록이 없으면 "호출 없음"(0을 지어내지 않는다). */
export function kindCallsText(week: KindTally | null): string {
  return week == null ? "호출 없음" : String(week.calls);
}

const comma = (n: number): string => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** 지난 7일에 두 공급자가 다 답했나 — byModelShare의 이름은 "공급자:모델"이다(replyLabel). */
export function providersMixed(shares: KindRowView["byModelShare"]): boolean {
  return LLM_PROVIDERS.every((p) => shares.some((s) => s.label.startsWith(`${p}:`)));
}

/** 토큰 칸 — 사용량을 알려 준 호출(호출 − 사용량 모름) 한 번의 평균 `입력 N(캐시 M) · 출력 K`(캐시 읽기는 입력에 든 것을 따로 보인다 — 설계 §8 · 평균의 분모가 같다).
 *  사용량 모름이 있으면 그 수를 덧붙이고, 전부 모르면 평균을 지어내지 않는다. 지난 7일에 두 공급자가 섞여 답했으면 "공급자 섞임"을 달아 토큰 규모를 공급자끼리 견주지 않게 한다(두 CLI가 세는 법이 다르다). 값(달러)은 없다(설계 §8). */
export function kindTokensText(week: KindTally | null, shares: KindRowView["byModelShare"]): string {
  if (week == null) return "";
  const known = week.calls - week.untracked;
  const parts: string[] = [];
  if (known > 0) {
    parts.push(`입력 ${comma(week.tokens.input / known)}(캐시 ${comma(week.tokens.cached / known)})`, `출력 ${comma(week.tokens.output / known)}`);
    if (providersMixed(shares)) parts.push("공급자 섞임");
  }
  if (week.untracked > 0) parts.push(`사용량 모름 ${week.untracked}`);
  return parts.join(" · ");
}

const WEB_SEARCH_WORD: Record<KindRowView["webSearch"], string> = { always: "늘 씀", never: "안 씀", "benchmark-only": "벤치마크만" };
/** 웹 검색 칸 — 지난 7일 합계 + 이 종류의 설정. 기록이 없으면 빈 칸. */
export function webSearchText(setting: KindRowView["webSearch"], week: KindTally | null): string {
  return week == null ? "" : `${week.toolUses.webSearch}회 · ${WEB_SEARCH_WORD[setting]}`;
}

/** 지난 7일 실제로 답한 모델 비율 한 줄 — 받은 비율 그대로(합이 1보다 작아도 맞추지 않는다). */
export function modelShareText(shares: readonly { label: string; share: number }[]): string {
  return shares.map((s) => `${s.label} ${Math.round(s.share * 100)}%`).join(" · ");
}

// ── 모델 점검 머리 한 줄 · 칩 상태 낱말(호출 종류 설계 §7.3 — 세 시안 공통) ──────────────────────────────────

/**
 * 페이지 머리 한 줄 — 알림이 있으면 "다시 볼 종류 N개", 없으면 "다시 볼 모델 없음". comparedAt = 추천을 비교한 날(JobsStateView.comparedAt),
 * listRead = codex 모델 목록을 읽었나(JobsStateView.modelListRead), fetchedAt = 그 목록을 받은 때(ISO — 이 기기의 로컬 날짜로 줄여 적는다(fmtYmd — 은퇴일과 한 기준 · tz는 시험이 시간대를 못 박는 자리).
 * 읽은 목록에 받은 때가 없으면 null — 그 경우는 "읽지 못함"이 아니라 날짜를 모른다고 적는다). 목록을 못 읽었으면 새 모델은 셀 수 없으니
 * 그렇다고 적는다("새 모델 알림 없음"이 아니라 "목록을 읽지 못함"이 먼저 보이게 — 0을 지어내지 않는다).
 * 목록 없이도 셀 수 있는 알림(별칭 이동 · 쓸 수 없는 추천)이 있으면 센 만큼은 말한다.
 */
export function headerLine(p: { alertsKinds: number; comparedAt: string; listRead: boolean; fetchedAt: string | null; tz?: string }): string {
  if (!p.listRead) {
    return p.alertsKinds > 0
      ? `다시 볼 종류 ${p.alertsKinds}개 — ${p.comparedAt} 비교 · codex 모델 목록을 읽지 못함`
      : "codex 모델 목록을 읽지 못함 — 새 모델 알림 없음";
  }
  const listed = `모델 목록 받은 날 ${p.fetchedAt == null ? "알 수 없음" : fmtYmd(new Date(p.fetchedAt), p.tz)}`;
  return p.alertsKinds > 0
    ? `다시 볼 종류 ${p.alertsKinds}개 — ${p.comparedAt} 비교 · ${listed}`
    : `다시 볼 모델 없음 — ${p.comparedAt} 비교 기준 · ${listed}`;
}

/** 칩 곁 상태 낱말(chip 시안) — 알림이 먼저(새 모델 있음 · 그 밖의 알림은 다시 볼 것 있음), 없으면 칸의 출처: 추천이면 "비교함 <날짜>" · 사람이 따로 둠이면 "따로 둠" ·
 *  전역 칸 · 기본값은 그 말 그대로(비교했다고 말하지 않는다). */
export function modelStatusWord(row: Pick<KindRowView, "source" | "alerts">, comparedAt: string): string {
  if (row.alerts.some((a) => a.type === "new-model")) return "새 모델 있음";
  if (row.alerts.length > 0) return "다시 볼 것 있음";
  return { recommended: `비교함 ${comparedAt}`, kind: "따로 둠", job: "따로 둠", global: "전역 칸", default: "기본값" }[row.source];
}
