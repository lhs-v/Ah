/**
 * 잡 스케줄러 판정(실행 구조 리뉴얼 스펙 §3·§9). 데몬은 테스트가 못 들어가는 자리라 판정만 순수 함수로
 * 뽑아 표로 못박는다 — 모드 3종(즉시·배치·주기) × 조건(켜짐·창·상한·백오프·정지·수동·일일 총량·일감)과
 * 라운드로빈(백로그 큰 즉시 잡이 있어도 배치·주기 잡의 차례가 돌아온다 — §1 굶김 경로의 반례).
 */
import { describe, it, expect } from "vitest";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import type { EffectiveJobPolicy } from "@/jobs/policy";
import type { Signal } from "@/jobs/signals";
import {
  pickNextJob, jobVerdict, routeProvider, isPaused, inWindow,
  type JobState, type SchedulerInput, type JobVerdict,
} from "@/jobs/scheduler";

const NOW = new Date("2026-09-23T12:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const later = (ms: number) => new Date(NOW.getTime() + ms);

type JobPatch = Partial<Omit<JobState, "id" | "meta" | "policy">> & { policy?: Partial<EffectiveJobPolicy> };

/** 기본 = 켜짐·claude·폴백 끔·일감 1·상한 여유 5·한 번도 안 돎·백오프 없음·수동 아님.
 *  폴백 칸(fallbackProvider·Model·Effort)은 T2 resolveJobPolicy의 규칙대로 provider·fallback에서 파생한다
 *  (fallback=false면 셋 다 null, 켜짐이면 반대편 공급자 — 판정은 provider·fallbackProvider를 읽는다). */
function job(id: JobId, p: JobPatch = {}): JobState {
  const { policy, ...rest } = p;
  const d = JOB_META[id].defaults;
  const provider = policy?.provider ?? "claude";
  const fallback = policy?.fallback ?? false;
  return {
    id,
    meta: JOB_META[id],
    policy: {
      jobId: id, enabled: true, perHour: d.perHour ?? null, intervalDays: d.intervalDays ?? null,
      provider, fallback, model: null, effort: null, escalation: null, manualRequestedAt: null,
      fallbackProvider: fallback ? (provider === "claude" ? "codex" : "claude") : null,
      fallbackModel: null, fallbackEffort: null,
      ...policy,
    },
    hasWork: 1, lastRunAt: null, lastOkAt: null, backoffUntil: null, rateRemaining: 5, manual: false,
    ...rest,
  };
}

type InputPatch = Partial<Omit<SchedulerInput, "jobs">>;

/** 기본 = 지금·창 안·정지 없음·총량 없음·신호 없음. */
function input(jobs: JobState[], p: InputPatch = {}): SchedulerInput {
  return {
    jobs, now: NOW, inWindow: true, paused: { claude: null, codex: null }, dailyRemaining: null, signals: [],
    ...p,
  };
}

const P = (claude: Date | null, codex: Date | null = null): InputPatch => ({ paused: { claude, codex } });

describe("전제 — 표가 기대는 메타 사실(T2 registry-meta)", () => {
  it("모드·공급자·창 표지가 스펙 §2 표 그대로다", () => {
    expect(JOB_META.note).toMatchObject({ mode: "immediate", usesProvider: true, usesWindow: false });
    expect(JOB_META.enrich).toMatchObject({ mode: "batch", usesProvider: true, usesWindow: true });
    expect(JOB_META["verify.author"]).toMatchObject({ mode: "batch", usesProvider: true, usesWindow: true });
    expect(JOB_META.curate).toMatchObject({ mode: "periodic", usesProvider: true, usesWindow: true });
    expect(JOB_META.cwc).toMatchObject({ mode: "periodic", usesProvider: false, usesWindow: false });
    expect(JOB_META.conferences).toMatchObject({ mode: "periodic", usesProvider: false, usesWindow: false });
    expect(JOB_META.curate.defaults.intervalDays).toBe(7);
    expect(JOB_META.conferences.defaults.intervalDays).toBe(14);
    // 주간 추천(2026-10-21) — 2묶음에서 LLM 가점이 들어와 공급자 잡(batch 회차 잡 · 도는 때 = hasWork 데이터 조건, perHour 2)
    expect(JOB_META.recommend).toMatchObject({ mode: "batch", usesProvider: true, usesWindow: true });
    expect(JOB_META.recommend.defaults.perHour).toBe(2);
  });
  it("JOB_ORDER는 잡 전부(JOB_IDS)를 한 번씩 담는다(동률 판정이 빠지는 잡이 없게)", () => {
    expect([...JOB_ORDER].sort()).toEqual([...JOB_IDS].sort());
  });
  it("recommend는 다른 LLM 잡과 같은 틀 — 공급자 둘 다 정지면 paused · 일감(hasWork) 있으면 ready · 없으면 no_work · 상한 소진이면 rate", () => {
    expect(jobVerdict(job("recommend"), input([], P(later(DAY), later(DAY))))).toBe("paused");
    expect(jobVerdict(job("recommend"), input([]))).toBe("ready");
    expect(jobVerdict(job("recommend", { hasWork: 0 }), input([]))).toBe("no_work");
    expect(jobVerdict(job("recommend", { rateRemaining: 0 }), input([]))).toBe("rate");
  });
  it("citations.snapshot(2026-10-23)은 수확 주기 잡 — 마지막 성공에서 3일이 지나야 ready · 공급자 정지와 무관 · 대상 0이면 no_work", () => {
    expect(JOB_META["citations.snapshot"]).toMatchObject({ mode: "periodic", usesProvider: false, usesWindow: false });
    expect(JOB_META["citations.snapshot"].defaults.intervalDays).toBe(3);
    expect(jobVerdict(job("citations.snapshot", { lastOkAt: ago(2 * DAY) }), input([]))).toBe("not_due");
    expect(jobVerdict(job("citations.snapshot", { lastOkAt: ago(3 * DAY) }), input([]))).toBe("ready");
    expect(jobVerdict(job("citations.snapshot"), input([], P(later(DAY), later(DAY))))).toBe("ready");
    expect(jobVerdict(job("citations.snapshot", { hasWork: 0 }), input([]))).toBe("no_work");
  });
});

describe("jobVerdict — 판정 표(처음 걸린 사유가 답)", () => {
  const table: Array<[string, JobState, InputPatch, JobVerdict]> = [
    // ── 즉시(note) — 창은 안 보고(D9) 예산·정지·총량은 본다
    ["즉시: 일감 있으면 ready", job("note", { hasWork: 3 }), {}, "ready"],
    ["즉시: 창 밖이어도 ready(도착 즉시 처리)", job("note"), { inWindow: false }, "ready"],
    ["즉시: 일감 0이면 no_work", job("note", { hasWork: 0 }), {}, "no_work"],
    ["즉시: 시간당 상한 소진이면 rate(즉시 잡도 perHour 20을 지킨다)", job("note", { rateRemaining: 0 }), {}, "rate"],
    ["즉시: 꺼짐", job("note", { policy: { enabled: false } }), {}, "off"],
    ["즉시: 꺼짐이 정지보다 먼저 보인다", job("note", { policy: { enabled: false } }), P(later(HOUR)), "off"],
    ["즉시: claude 정지 중이면 paused", job("note"), P(later(HOUR)), "paused"],
    ["즉시: 정지 until이 정확히 지금이면 자동 재개(경계)", job("note"), P(NOW), "ready"],
    ["즉시: 정지 until이 지났으면 자동 재개", job("note"), P(ago(MIN)), "ready"],
    ["즉시: 폴백 켜짐 ∧ codex 살아 있음 → 돈다", job("note", { policy: { fallback: true } }), P(later(HOUR)), "ready"],
    ["즉시: 폴백 켜짐이어도 둘 다 정지면 paused", job("note", { policy: { fallback: true } }), P(later(HOUR), later(HOUR)), "paused"],
    ["즉시: 유효 공급자가 codex면 claude 정지와 무관", job("note", { policy: { provider: "codex" } }), P(later(HOUR)), "ready"],
    ["즉시: codex 공급자 ∧ codex 정지 ∧ 폴백 끔 → paused", job("note", { policy: { provider: "codex" } }), P(null, later(HOUR)), "paused"],
    ["즉시: 일일 총량 0이면 daily_cap", job("note"), { dailyRemaining: 0 }, "daily_cap"],
    ["즉시: 일일 총량 1 남음이면 ready", job("note"), { dailyRemaining: 1 }, "ready"],
    ["즉시: 백오프 중", job("note", { backoffUntil: later(MIN) }), {}, "backoff"],
    ["즉시: 백오프가 정확히 지금 끝나면 ready(경계)", job("note", { backoffUntil: NOW }), {}, "ready"],
    ["즉시: 수동 표지는 jobVerdict가 보지 않는다(pickNextJob의 몫)", job("note", { manual: true, hasWork: 0 }), {}, "no_work"],
    // ── 배치(enrich·verify.*) — 창·상한·일감
    ["배치: 창 안 ∧ 여유 ∧ 일감 → ready", job("enrich"), {}, "ready"],
    ["배치: 창 밖이면 window", job("enrich"), { inWindow: false }, "window"],
    ["배치: 상한 소진이면 rate", job("enrich", { rateRemaining: 0 }), {}, "rate"],
    ["배치: 일감 0이면 no_work", job("enrich", { hasWork: 0 }), {}, "no_work"],
    ["배치: 창 밖 ∧ 상한 소진이면 window가 먼저 보인다", job("enrich", { rateRemaining: 0 }), { inWindow: false }, "window"],
    ["배치: 꺼짐", job("enrich", { policy: { enabled: false } }), {}, "off"],
    ["배치: 정지", job("enrich"), P(later(HOUR)), "paused"],
    ["배치: 일일 총량 소진", job("enrich"), { dailyRemaining: 0 }, "daily_cap"],
    ["배치: 백오프", job("enrich", { backoffUntil: later(HOUR) }), {}, "backoff"],
    ["배치: verify.author도 같은 규칙(검증기 3종 = 잡 3개)", job("verify.author"), { inWindow: false }, "window"],
    // R8 — T6은 비싼 hasWork를 창 밖·상한 소진·주기 전에는 부르지 않고 0을 싣는다. 그 자리표시 0이
    // "일감 없음"으로 잘못 읽히지 않게 창·상한·주기 사유가 no_work보다 먼저 보여야 한다.
    ["R8: 창 밖 ∧ hasWork 자리표시 0 → window(no_work 아님)", job("enrich", { hasWork: 0 }), { inWindow: false }, "window"],
    ["R8: 상한 소진 ∧ hasWork 자리표시 0 → rate(no_work 아님)", job("enrich", { hasWork: 0, rateRemaining: 0 }), {}, "rate"],
    // ── 비공급자(수확 cwc — 구 Ollama judge는 2026-09-24 은퇴) — 창·정지·총량 무관
    ["cwc: 창 밖이어도 ready(usesWindow=false)", job("cwc"), { inWindow: false }, "ready"],
    ["cwc: 두 공급자 다 정지여도 ready(공급자 안 쓰는 잡은 한도 정지의 영향 밖)", job("cwc"), P(later(HOUR), later(HOUR)), "ready"],
    ["cwc: 일일 총량 0이어도 ready(총량은 usesProvider 잡 합)", job("cwc"), { dailyRemaining: 0 }, "ready"],
    ["cwc: 꺼짐", job("cwc", { policy: { enabled: false } }), {}, "off"],
    // ── 주기(curate) — 주기·창·일감, 상한 무관
    ["curate: 한 번도 성공 없음 → ready", job("curate"), {}, "ready"],
    ["curate: 마지막 성공 + 7일 = 지금 → ready(경계 포함 — '이제 돌릴까')", job("curate", { lastOkAt: ago(7 * DAY) }), {}, "ready"],
    ["curate: 7일에 1ms 모자라면 not_due", job("curate", { lastOkAt: ago(7 * DAY - 1) }), {}, "not_due"],
    ["curate: 잡별 덮어쓰기 intervalDays 1이 메타 기본 7을 이긴다", job("curate", { lastOkAt: ago(DAY), policy: { intervalDays: 1 } }), {}, "ready"],
    ["curate: 창 밖이면 window(주기 잡이어도 usesWindow면 창을 지킨다)", job("curate"), { inWindow: false }, "window"],
    ["curate: 시간당 상한 0이어도 주기 잡은 무관", job("curate", { rateRemaining: 0 }), {}, "ready"],
    ["curate: 일감 0이면 no_work", job("curate", { hasWork: 0 }), {}, "no_work"],
    ["R8: 주기 전 ∧ hasWork 자리표시 0 → not_due(no_work 아님)", job("curate", { hasWork: 0, lastOkAt: ago(DAY) }), {}, "not_due"],
    ["curate: 주기가 됐어도 백오프 중이면 backoff", job("curate", { backoffUntil: later(HOUR) }), {}, "backoff"],
    ["curate: 정지", job("curate"), P(later(HOUR)), "paused"],
    ["curate: 일일 총량 소진", job("curate"), { dailyRemaining: 0 }, "daily_cap"],
    // ── 주기 수확(conferences·cwc) — 공급자·창·총량 무관
    ["conferences: 7일 전 성공 → not_due(14일 주기)", job("conferences", { lastOkAt: ago(7 * DAY) }), {}, "not_due"],
    ["conferences: 14일 전 성공 → ready", job("conferences", { lastOkAt: ago(14 * DAY) }), {}, "ready"],
    ["cwc: 창 밖·두 공급자 정지·총량 소진이어도 ready", job("cwc"),
      { inWindow: false, dailyRemaining: 0, paused: { claude: later(HOUR), codex: later(HOUR) } }, "ready"],
    ["cwc: 꺼짐", job("cwc", { policy: { enabled: false } }), {}, "off"],
    ["cwc: 백오프", job("cwc", { backoffUntil: later(HOUR) }), {}, "backoff"],
  ];
  for (const [name, j, patch, expected] of table) {
    it(name, () => { expect(jobVerdict(j, input([j], patch))).toBe(expected); });
  }
});

describe("pickNextJob — 후보 중 가장 오래 기다린 잡", () => {
  it("잡이 없거나 후보가 없으면 null", () => {
    expect(pickNextJob(input([]))).toBeNull();
    expect(pickNextJob(input([job("note", { hasWork: 0 }), job("enrich")], { inWindow: false }))).toBeNull();
  });

  it("후보가 하나면 그 잡(수동 아님)", () => {
    expect(pickNextJob(input([job("note")]))).toEqual({ jobId: "note", manual: false });
  });

  it("lastRunAt 오름차순 — 더 오래 기다린 잡이 먼저", () => {
    const jobs = [job("note", { lastRunAt: ago(MIN) }), job("enrich", { lastRunAt: ago(10 * MIN) })];
    expect(pickNextJob(input(jobs))?.jobId).toBe("enrich");
  });

  it("한 번도 안 돈 잡(lastRunAt null)이 먼저", () => {
    const jobs = [job("note", { lastRunAt: ago(DAY) }), job("cwc", { lastRunAt: null })];
    expect(pickNextJob(input(jobs))?.jobId).toBe("cwc");
  });

  it("동률(둘 다 null·같은 시각)은 JOB_ORDER가 가른다 — 입력 배열 순서와 무관", () => {
    const pairs: Array<[JobId, JobId]> = [
      ["note", "enrich"], ["enrich", "curate"], ["verify.benchmark", "verify.institution"], ["cwc", "rebuild"],
    ];
    for (const [a, b] of pairs) {
      const first = JOB_ORDER.indexOf(a) < JOB_ORDER.indexOf(b) ? a : b;
      for (const lastRunAt of [null, ago(HOUR)]) {
        const jobs = [job(a, { lastRunAt }), job(b, { lastRunAt })];
        expect(pickNextJob(input(jobs))?.jobId).toBe(first);
        expect(pickNextJob(input([...jobs].reverse()))?.jobId).toBe(first);
      }
    }
  });

  it("후보가 아닌 잡은 아무리 오래 기다렸어도 안 뽑힌다", () => {
    const jobs = [job("enrich", { lastRunAt: null }), job("note", { lastRunAt: ago(MIN) })];
    expect(pickNextJob(input(jobs, { inWindow: false }))).toEqual({ jobId: "note", manual: false });
  });

  it("수동(job.manual) — 꺼짐·일감 0·창 밖·상한·주기 전·백오프·총량 소진을 전부 무시하고 최우선", () => {
    const curate = job("curate", {
      manual: true, hasWork: 0, lastRunAt: ago(MIN), lastOkAt: ago(MIN), rateRemaining: 0,
      backoffUntil: later(HOUR), policy: { enabled: false },
    });
    const note = job("note", { lastRunAt: null });
    expect(pickNextJob(input([note, curate], { inWindow: false, dailyRemaining: 0 })))
      .toEqual({ jobId: "curate", manual: true });
  });

  it("run:<id> 신호도 같은 수동이다(NOTIFY가 표지보다 먼저 닿아도)", () => {
    const jobs = [job("note"), job("enrich", { lastRunAt: ago(MIN) })];
    const signals: Signal[] = [{ kind: "run", jobId: "enrich" }];
    expect(pickNextJob(input(jobs, { inWindow: false, signals }))).toEqual({ jobId: "enrich", manual: true });
  });

  it("수동도 공급자 정지는 못 넘는다 — 그 요청은 남겨 두고 일반 후보로 내려간다", () => {
    const jobs = [job("curate", { manual: true }), job("cwc")];
    expect(pickNextJob(input(jobs, P(later(HOUR))))).toEqual({ jobId: "cwc", manual: false });
  });

  it("수동 + 주 공급자 정지여도 폴백 경로가 살아 있으면 간다", () => {
    const jobs = [job("curate", { manual: true, policy: { fallback: true } }), job("cwc")];
    expect(pickNextJob(input(jobs, P(later(HOUR))))).toEqual({ jobId: "curate", manual: true });
  });

  it("Ollama·수확 잡의 수동은 두 공급자 정지 중에도 간다", () => {
    const jobs = [job("cwc", { manual: true, lastOkAt: ago(MIN) }), job("note")];
    expect(pickNextJob(input(jobs, P(later(HOUR), later(HOUR))))).toEqual({ jobId: "cwc", manual: true });
  });

  it("수동이 여럿이면 그 안에서도 가장 오래 기다린 쪽", () => {
    const jobs = [job("enrich", { manual: true, lastRunAt: ago(MIN) }), job("cwc", { manual: true, lastRunAt: ago(HOUR) })];
    expect(pickNextJob(input(jobs))).toEqual({ jobId: "cwc", manual: true });
  });

  it("목록에 없는 잡의 run: 신호는 무시한다(--job 필터로 잡을 좁힌 경우)", () => {
    const signals: Signal[] = [{ kind: "run", jobId: "curate" }];
    expect(pickNextJob(input([job("note")], { signals }))).toEqual({ jobId: "note", manual: false });
  });

  it("run: 밖의 신호(paper_ready·resume·tick)는 판정을 바꾸지 않는다 — 깨우기일 뿐", () => {
    const jobs = [job("note", { lastRunAt: ago(MIN) }), job("enrich", { lastRunAt: ago(HOUR) })];
    const base = pickNextJob(input(jobs));
    expect(base).toEqual({ jobId: "enrich", manual: false });
    const others: Signal[] = [
      { kind: "tick" },
      { kind: "paper_ready", paperId: "0f3b1f6a-0000-4000-8000-000000000000" },
      { kind: "resume", provider: "claude" },
    ];
    for (const sig of others) expect(pickNextJob(input(jobs, { signals: [sig] }))).toEqual(base);
  });

  it("입력을 바꾸지 않는다(순수)", () => {
    const s = input([job("note", { manual: true }), job("enrich")], { signals: [{ kind: "run", jobId: "enrich" }] });
    const snapshot = JSON.stringify(s);
    pickNextJob(s);
    expect(JSON.stringify(s)).toBe(snapshot);
  });
});

/**
 * 라운드로빈(스펙 §3·§9) — 데몬 루프 흉내. 뽑힌 잡의 한 단위를 끝냈다고 치고(일감-1·상한-1·lastRunAt=지금,
 * 주기 잡은 lastOkAt도) 1분 뒤 다시 묻는다. 종전 사다리에서는 백로그가 있는 한 배치가 한 번도 못 돌았다.
 */
function simulate(jobs: JobState[], steps: number, p: Omit<InputPatch, "now"> = {}): JobId[] {
  let cur = jobs;
  const picks: JobId[] = [];
  for (let i = 0; i < steps; i++) {
    const now = new Date(NOW.getTime() + i * MIN);
    const got = pickNextJob(input(cur, { ...p, now }));
    if (got == null) break;
    picks.push(got.jobId);
    cur = cur.map((j) => j.id !== got.jobId ? j : {
      ...j,
      hasWork: j.hasWork - 1,
      rateRemaining: j.rateRemaining - 1,
      lastRunAt: now,
      lastOkAt: j.meta.mode === "periodic" ? now : j.lastOkAt,
    });
  }
  return picks;
}

describe("라운드로빈 — 한 단위마다 재판정", () => {
  it("백로그 100인 즉시 잡과 배치 잡이 교대하고, 배치가 비면 즉시 잡이 상한까지 돈다", () => {
    const picks = simulate([
      job("note", { hasWork: 100, rateRemaining: 20, lastRunAt: null }),
      job("enrich", { hasWork: 3, rateRemaining: 10, lastRunAt: ago(HOUR) }),
    ], 40);
    expect(picks).toEqual([
      "note", "enrich", "note", "enrich", "note", "enrich",
      ...Array<JobId>(17).fill("note"), // note 상한 20 중 3을 교대 중에 썼다
    ]);
  });

  it("즉시·배치·주기 셋이 첫 세 번에 한 번씩 돌고, 주기 잡은 한 번 뒤 주기 전으로 빠진다", () => {
    const picks = simulate([
      job("note", { hasWork: 100, rateRemaining: 20 }),
      job("enrich", { hasWork: 5, rateRemaining: 10 }),
      job("curate", { hasWork: 1 }),
    ], 13);
    expect(new Set(picks.slice(0, 3))).toEqual(new Set<JobId>(["note", "enrich", "curate"]));
    expect(new Set(picks.slice(3, 5))).toEqual(new Set<JobId>(["note", "enrich"]));
    expect(picks.filter((id) => id === "curate")).toHaveLength(1);
  });

  it("창 밖에서는 즉시 잡만 돈다(배치는 창을 기다린다)", () => {
    const picks = simulate([job("note", { hasWork: 5 }), job("enrich", { hasWork: 5 })], 20, { inWindow: false });
    expect(picks).toEqual(Array<JobId>(5).fill("note"));
  });

  it("두 공급자가 다 정지여도 수확은 교대로 돈다(LLM 잡만 선다)", () => {
    const picks = simulate(
      [job("note", { hasWork: 5 }), job("github", { hasWork: 1 }), job("cwc", { hasWork: 1 })],
      20,
      P(later(DAY), later(DAY)),
    );
    expect([...picks].sort()).toEqual(["cwc", "github"]);
    expect(picks).not.toContain("note");
  });
});

describe("inWindow — 조용한 시간 창(로컬 시, start 포함·end 제외)", () => {
  const table: Array<[number, number, number, boolean, string]> = [
    [0, 0, 13, true, "0·0 = 하루 종일(스펙 §4 기본)"],
    [5, 5, 4, true, "start==end면 어느 값이든 하루 종일"],
    [0, 8, 0, true, "start 포함"],
    [0, 8, 7, true, "창 안"],
    [0, 8, 8, false, "end 제외"],
    [22, 6, 23, true, "자정 넘김 — 밤"],
    [22, 6, 5, true, "자정 넘김 — 새벽"],
    [22, 6, 12, false, "자정 넘김 — 낮은 창 밖"],
  ];
  for (const [start, end, hour, expected, why] of table) {
    it(`${start}~${end}시, ${hour}시 → ${expected} (${why})`, () => {
      expect(inWindow(start, end, hour)).toBe(expected);
    });
  }
});

describe("isPaused · routeProvider — 정지와 폴백 경로", () => {
  it("isPaused: null = 정지 아님, 미래 = 정지, 정확히 지금·과거 = 자동 재개", () => {
    expect(isPaused(null, NOW)).toBe(false);
    expect(isPaused(later(1), NOW)).toBe(true);
    expect(isPaused(NOW, NOW)).toBe(false);
    expect(isPaused(ago(HOUR), NOW)).toBe(false);
  });

  it("routeProvider: 주 공급자가 살아 있으면 주, 막히면 fallbackProvider(non-null일 때만), 둘 다 막히면 null", () => {
    const free = { claude: null, codex: null };
    const claudeOut = { claude: later(HOUR), codex: null };
    const codexOut = { claude: null, codex: later(HOUR) };
    const bothOut = { claude: later(HOUR), codex: later(HOUR) };
    expect(routeProvider({ provider: "claude", fallbackProvider: null }, free, NOW)).toBe("claude");
    expect(routeProvider({ provider: "claude", fallbackProvider: null }, claudeOut, NOW)).toBeNull();
    expect(routeProvider({ provider: "claude", fallbackProvider: "codex" }, claudeOut, NOW)).toBe("codex");
    expect(routeProvider({ provider: "claude", fallbackProvider: "codex" }, bothOut, NOW)).toBeNull();
    expect(routeProvider({ provider: "codex", fallbackProvider: null }, claudeOut, NOW)).toBe("codex");
    expect(routeProvider({ provider: "codex", fallbackProvider: "claude" }, codexOut, NOW)).toBe("claude");
  });
});
