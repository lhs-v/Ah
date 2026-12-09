/**
 * /status/jobs 화면 어휘 한 벌(src/app/status/jobs/labels.ts) — 순수 헬퍼 전수.
 *
 * 왜 여기서 못박나: 잡 표·이력 표·상단 띠·/status 이력 요약이 이 파일 하나로 같은 말을 한다. 구 /status가
 * blocked(한도)·aborted(좌초)를 "실패"로 적던 것(스펙 §1)은 라벨이 화면마다 따로 있던 결과였다 — 그
 * 회귀를 여기서 막는다(partial·blocked·aborted의 라벨은 failed의 라벨과 달라야 한다).
 */
import { describe, it, expect } from "vitest";
import {
  JOBS_REFRESH_MS, HISTORY_LIMIT, RECENT_PER_JOB, ROW_STATUS_VIEW, GROUP_ORDER, GROUP_LABEL,
  describeLines, runStatusView, fmtRunDuration, providerModelText, groupRows, filterRuns,
  historyJobOptions, nextText, providerState, llmPatchOf, providerField, withProviderField, jobPolicyPatchOf, kindPolicyPatchOf,
  initialDraft, initialFallbackDraft, initialKindDraft, withPrimaryProvider,
  PROVIDERS, daemonStripView, DAEMON_TERMS, failingJobsView, FAILING_NAMES_SHOWN, coverageLine, paceLine,
  kindsHeadNote, kindCallsText,
  kindTokensText, modelShareText, webSearchText, emptySlotKind, EMPTY_SLOT_JOB, otherThan, withGlobalProvider,
  type LlmPolicyForm, type JobPolicyDraft, type KindPolicyDraft, type OverrideDraft, type FailingInput,
} from "@/app/status/jobs/labels";
import type { KindRowView } from "@/jobs/view";
import type { KindTally } from "@/jobs/kind-tally";
import { emptyKindTally } from "@/jobs/kind-tally";
import { LLM_PROVIDERS } from "@/jobs/llm-vocab";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { IN_PROGRESS_VOCAB, STATUS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";
import { JOB_STATUSES, type JobId, type JobRunStatus, type LegacyJobName } from "@/jobs/ids";
import type { DaemonView, JobRowView, RunView } from "@/jobs/view";

const NOW = Date.parse("2026-09-23T12:00:00Z");
const line = (id: string, job: JobId | LegacyJobName, over: Partial<RunView> = {}): RunView => ({
  id, job, label: `라벨-${job}`, startedAt: "2026-09-23T10:00:00.000Z", finishedAt: "2026-09-23T10:01:00.000Z",
  durationMs: 60_000, status: "ok", summary: `요약-${id}`, provider: null, model: null, ...over,
});

describe("상수", () => {
  it("새로고침 30초 · 이력 50 · 잡별 최근 5(스펙 §5·§6)", () => {
    expect(JOBS_REFRESH_MS).toBe(30_000);
    expect(HISTORY_LIMIT).toBe(50);
    expect(RECENT_PER_JOB).toBe(5);
  });
  it("행 상태 어휘 5종 — 대기·진행 중·막힘·꺼짐·백오프(스펙 §6-3)", () => {
    expect(Object.keys(ROW_STATUS_VIEW)).toEqual(["idle", "running", "blocked", "off", "backoff"]);
    expect(Object.values(ROW_STATUS_VIEW).map((v) => v.label)).toEqual(["대기", "진행 중", "막힘", "꺼짐", "백오프"]);
  });
  it("막힘은 오류 색이 아니다 — blocked ≠ failed", () => {
    expect(ROW_STATUS_VIEW.blocked.color).not.toBe("var(--err)");
  });
  it("그룹 2 — LLM → 수확 순", () => {
    expect(GROUP_ORDER).toEqual(["llm", "harvest"]);
    expect(GROUP_LABEL).toEqual({ llm: "LLM 잡", harvest: "수확 잡" });
  });
});

describe("describeLines(ⓘ 세 줄 — J6)", () => {
  it("무엇·언제·왜 순서의 세 줄", () => {
    expect(describeLines({ what: "A", when: "B", why: "C" })).toEqual(["무엇 — A", "언제 — B", "왜 — C"]);
  });
  it("레지스트리 전 잡이 비지 않은 세 줄을 낸다", () => {
    for (const id of JOB_ORDER) {
      const lines = describeLines(JOB_META[id].describe);
      expect(lines).toHaveLength(3);
      for (const l of lines) expect(l.split(" — ")[1]?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe("runStatusView — 5어휘 + 진행 중", () => {
  it("finishedAt이 없으면 '진행 중'(status 기본값 ok에 속지 않는다) — IN_PROGRESS_VOCAB·TONE_COLOR 한 벌", () => {
    expect(runStatusView("ok", null)).toEqual({ label: IN_PROGRESS_VOCAB.label, color: TONE_COLOR[IN_PROGRESS_VOCAB.tone] });
    expect(runStatusView("ok", null).label).toBe("진행 중");
  });
  it("끝난 회차는 STATUS_VOCAB 라벨·톤 색 그대로", () => {
    for (const s of JOB_STATUSES) {
      const v = runStatusView(s, "2026-09-23T10:00:00.000Z");
      expect(v.label).toBe(STATUS_VOCAB[s].label);
      expect(v.color).toBe(TONE_COLOR[STATUS_VOCAB[s].tone]);
    }
  });
  it("partial·blocked·aborted는 '실패'로 읽히지 않는다(§1 회귀)", () => {
    const failed = STATUS_VOCAB.failed.label;
    for (const s of ["partial", "blocked", "aborted"] as const) expect(STATUS_VOCAB[s].label).not.toBe(failed);
  });
});

describe("시간·텍스트 헬퍼", () => {
  it("fmtRunDuration(RunView.durationMs) — 진행 중 / 초 / 분 초", () => {
    const done = "2026-09-23T10:02:05.000Z";
    expect(fmtRunDuration(null, null)).toBe("진행 중");
    expect(fmtRunDuration(45_000, done)).toBe("45초");
    expect(fmtRunDuration(125_000, done)).toBe("2분 5초");
    expect(fmtRunDuration(null, done)).toBe("—"); // 끝났는데 소요를 모르면 지어내지 않는다
  });
  it("aborted(좌초) 행의 소요는 '—' — finished_at은 다음 기동이 닫은 시각이라 간격이 걸린 시간이 아니다(10-18 '20시간', 2026-10-19)", () => {
    const done = "2026-10-18T10:00:00.000Z";
    expect(fmtRunDuration(20 * 3_600_000, done, "aborted")).toBe("—");
    expect(fmtRunDuration(45_000, done, "failed")).toBe("45초");
    expect(fmtRunDuration(null, null, "aborted")).toBe("진행 중"); // 열린 행은 상태 칸이 뜻이 없다(runStatusView와 같은 순서)
    expect(STATUS_VOCAB.aborted.label).toBe("중단(프로세스 종료)");
  });
  it("providerModelText — 실제 답한 공급자·모델", () => {
    expect(providerModelText({ provider: "codex", model: "gpt-6.2-sol" })).toBe("codex · gpt-6.2-sol");
    expect(providerModelText({ provider: "ollama", model: null })).toBe("ollama");
    expect(providerModelText({ provider: null, model: null })).toBe("—");
  });
  it("nextText — 백로그가 우선, 없으면 예정 시각, 둘 다 없으면 —(next.at은 ISO 문자열 — R32)", () => {
    expect(nextText({ backlog: 12, at: "2026-09-24T00:00:00Z" }, NOW)).toBe("백로그 12");
    expect(nextText({ at: "2026-09-23T15:30:00Z" }, NOW)).toBe("09-23 15:30 예정");
    expect(nextText({ at: "2026-09-23T11:00:00Z" }, NOW)).toBe("지금 가능");
    expect(nextText({ backlog: 0 }, NOW)).toBe("—");
    expect(nextText({}, NOW)).toBe("—");
  });

  it("nextText — 시간당 상한 도달(rateResetAt)이 백로그보다 먼저: '상한 · HH:MM 재개' · 지난 시각이면 무시", () => {
    expect(nextText({ backlog: 12, rateResetAt: "2026-09-23T12:45:00Z" }, NOW)).toBe("상한 · 12:45 재개");
    expect(nextText({ rateResetAt: "2026-09-23T13:05:00Z" }, NOW)).toBe("상한 · 13:05 재개");
    expect(nextText({ backlog: 12, rateResetAt: "2026-09-23T11:59:00Z" }, NOW)).toBe("백로그 12");
  });
  it("providerState — until이 미래면 막힘+재개 예정(estimated면 '(추정)'), 과거·null이면 정상(pausedUntil은 ISO 문자열 — R32)", () => {
    const p = providerState({ pausedUntil: "2026-09-23T15:30:00Z", estimated: false }, NOW);
    expect(p.paused).toBe(true);
    expect(p.label).toBe("막힘 · 재개 예정 09-23 15:30");
    expect(providerState({ pausedUntil: "2026-09-23T15:30:00Z", estimated: true }, NOW).label)
      .toBe("막힘 · 재개 예정(추정) 09-23 15:30");
    expect(providerState({ pausedUntil: "2026-09-23T11:00:00Z", estimated: false }, NOW).paused).toBe(false);
    expect(providerState({ pausedUntil: null, estimated: false }, NOW)).toMatchObject({ paused: false, label: "정상" });
  });
});

describe("groupRows · filterRuns · historyJobOptions", () => {
  it("입력 순서와 무관하게 그룹(LLM → 수확) 안에서 JOB_ORDER 순", () => {
    const rows = [...JOB_ORDER].reverse().map((id) => ({ id, group: JOB_META[id].group }));
    const groups = groupRows(rows);
    expect(groups.map((g) => g.group)).toEqual(["llm", "harvest"]);
    const expected = GROUP_ORDER.flatMap((g) => JOB_ORDER.filter((id) => JOB_META[id].group === g));
    expect(groups.flatMap((g) => g.rows.map((r) => r.id))).toEqual(expected);
  });
  it("빈 그룹은 내지 않는다", () => {
    expect(groupRows([{ id: "note" as JobId, group: "llm" as const }]).map((g) => g.group)).toEqual(["llm"]);
  });
  it("filterRuns — ''는 전체, 아니면 그 잡만", () => {
    const runs = [line("1", "note"), line("2", "cwc"), line("3", "note")];
    expect(filterRuns(runs, "").map((r) => r.id)).toEqual(["1", "2", "3"]);
    expect(filterRuns(runs, "note").map((r) => r.id)).toEqual(["1", "3"]);
  });
  it("historyJobOptions — 현행 잡 전부(JOB_ORDER) + 이력에 있는 구 이름만 뒤에(라벨은 RunView.label 그대로)", () => {
    const opts = historyJobOptions([line("1", "weekly"), line("2", "note"), line("3", "weekly")]);
    expect(opts.slice(0, JOB_ORDER.length).map((o) => o.value)).toEqual([...JOB_ORDER]);
    expect(opts.slice(JOB_ORDER.length)).toEqual([{ value: "weekly", label: "라벨-weekly" }]);
  });
});

describe("정책 폼 패치", () => {
  const form: LlmPolicyForm = {
    provider: "claude", fallbackProvider: "codex", claudeModel: "opus", claudeEffort: "high", codexModel: null, codexEffort: null,
    agyModel: "gemini-4-hydrogen", agyEffort: null, windowStartHour: 1, windowEndHour: 7, dailyCap: null,
  };
  it("llmPatchOf — 11필드만(LlmPolicy 행의 id·paused·updatedAt을 흘리지 않는다)", () => {
    const withExtra = { ...form, id: "default", pausedClaudeUntil: new Date(), updatedAt: new Date() };
    expect(Object.keys(llmPatchOf(withExtra)).sort()).toEqual(
      ["agyEffort", "agyModel", "claudeEffort", "claudeModel", "codexEffort", "codexModel", "dailyCap", "fallbackProvider", "provider", "windowEndHour", "windowStartHour"],
    );
  });
  it("providerField·withProviderField — 공급자별 칸을 가른다", () => {
    expect(providerField(form, "claude", "model")).toBe("opus");
    expect(providerField(form, "codex", "effort")).toBeNull();
    const next = withProviderField(form, "codex", "model", "gpt-6.2-sol");
    expect(next.codexModel).toBe("gpt-6.2-sol");
    expect(next.claudeModel).toBe("opus");
    // agy 칸도 같은 칸(0084)
    expect(providerField(form, "agy", "model")).toBe("gemini-4-hydrogen");
    const agy = withProviderField(form, "agy", "effort", "xhigh");
    expect([agy.agyModel, agy.agyEffort, agy.claudeEffort]).toEqual(["gemini-4-hydrogen", "xhigh", "high"]);
    expect(PROVIDERS).toBe(LLM_PROVIDERS); // 화면 어휘는 llm-vocab 한 벌의 별칭
  });
  // 사용자 2026-12-09 "시스템적으로는 동일 선상에" — 전역 카드는 셋 다 고르고, 주와 폴백은 늘 다르다.
  it("withGlobalProvider — 새 주가 지금 폴백과 같으면 폴백이 옛 주로 자리를 바꾼다 · 다르면 폴백 그대로 · 폴백 끔은 그대로", () => {
    expect(withGlobalProvider(form, "codex")).toMatchObject({ provider: "codex", fallbackProvider: "claude" });
    expect(withGlobalProvider(form, "agy")).toMatchObject({ provider: "agy", fallbackProvider: "codex" });
    expect(withGlobalProvider({ ...form, fallbackProvider: null }, "codex")).toMatchObject({ provider: "codex", fallbackProvider: null });
    expect(withGlobalProvider(form, "agy").claudeModel).toBe("opus"); // 공급자 칸 값은 건드리지 않는다
  });
  it("otherThan — 주와 다른 공급자: prefer가 주와 다르면 그것, 아니면 공급자 순서로 처음 다른 것", () => {
    expect(otherThan("codex", "agy")).toBe("agy");
    expect(otherThan("codex", "codex")).toBe("claude");
    expect(otherThan("claude", null)).toBe("codex");
    expect(otherThan("agy")).toBe("claude");
  });
  const off = { on: false, provider: "claude" as const, model: null, effort: null };
  const fbOff = { on: false, provider: "codex" as const, model: null, effort: null };
  const start = (rate: number | null, override: OverrideDraft = off, fallback: OverrideDraft = fbOff): JobPolicyDraft => ({ rate, override, fallback });
  /** 초안 시작값이 읽는 칸만 갖춘 잡 줄. */
  const jobRow = (id: string, over: Partial<JobRowView> = {}): JobRowView => ({
    id, overrides: false, inheritedProvider: "claude", fallbackProvider: "codex", policy: { provider: "claude", fallbackProvider: "codex" },
    raw: { perHour: null, intervalDays: null, provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null },
    ...over,
  } as unknown as JobRowView);
  /** 폴백 여섯 칸을 모두 비우는 본문 한 벌. */
  const noFallback = { fallbackProvider: null, fallbackModel: null, fallbackEffort: null };
  it("jobPolicyPatchOf — 바뀐 칸만(수정 라운드 1 M1): 주기 잡은 intervalDays, 나머지는 perHour · 안 바뀌면 빈 객체", () => {
    expect(jobPolicyPatchOf({ mode: "periodic", usesProvider: false }, start(null), start(14), "claude")).toEqual({ intervalDays: 14 });
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: false }, start(30), start(60), "claude")).toEqual({ perHour: 60 });
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: false }, start(30), start(null), "claude")).toEqual({ perHour: null });
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: true }, start(30), start(30), "claude")).toEqual({});
  });
  it("jobPolicyPatchOf — 덮어쓰기는 묶음: 한 칸만 바뀌어도 주 묶음 셋 + 폴백 묶음 셋을 함께 · 끄면 셋 다 null · 숫자 칸은 안 건드린다", () => {
    const on = { on: true, provider: "codex" as const, model: "gpt-6.2-sol", effort: "low" };
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: true }, start(5, on), start(5, off), "claude"))
      .toEqual({ provider: null, model: null, effort: null, ...noFallback });
    expect(jobPolicyPatchOf({ mode: "immediate", usesProvider: true }, start(null), start(null, on), "claude"))
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", ...noFallback });
    expect(jobPolicyPatchOf({ mode: "immediate", usesProvider: true }, start(null, on), start(null, { ...on, effort: null }), "claude"))
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: null, ...noFallback });
  });
  it("jobPolicyPatchOf — 폴백 묶음만 바뀌어도 주 묶음과 함께 보낸다 · 숫자 칸은 같이 가지 않는다", () => {
    const fb = { on: true, provider: "claude" as const, model: "sonnet", effort: "medium" };
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: true }, start(5), start(5, off, fb), "codex"))
      .toEqual({ provider: null, model: null, effort: null, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "medium" });
  });
  it("jobPolicyPatchOf — '다르게'가 꺼진 채 속 칸만 달라도(끈 상태의 잔값) 저장 칸은 같다 → 보내지 않는다", () => {
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: true }, start(5), start(5, { ...off, provider: "codex", model: "gpt-6.2-sol" }), "claude"))
      .toEqual({});
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: true }, start(5), start(5, off, { ...fbOff, model: "gpt-6.2-sol" }), "claude"))
      .toEqual({});
  });
  it("jobPolicyPatchOf — 공급자를 안 쓰는 잡은 덮어쓰기 칸을 보내지 않는다", () => {
    const on = { on: true, provider: "codex" as const, model: null, effort: null };
    expect(jobPolicyPatchOf({ mode: "periodic", usesProvider: false }, start(7), start(7, on, on), "claude")).toEqual({});
  });
  it("묵은 폴백 — 주 덮어쓰기를 끄면 물려받는 공급자가 주가 되는데, 건드리지 않은 폴백이 그 공급자와 같으면 폴백 묶음도 비워 보낸다(저장이 거부되지 않게)", () => {
    const meta = { mode: "batch", usesProvider: true } as const;
    const primaryCodex = { on: true, provider: "codex" as const, model: null, effort: null };
    const storedFallback = { on: true, provider: "claude" as const, model: "sonnet", effort: null };
    // 전역 주 공급자 claude · 이 잡은 codex로 덮어쓰고 폴백은 claude — 덮어쓰기를 끄면 주가 claude로 돌아가 폴백과 겹친다.
    expect(jobPolicyPatchOf(meta, start(5, primaryCodex, storedFallback), start(5, off, storedFallback), "claude"))
      .toEqual({ provider: null, model: null, effort: null, ...noFallback });
    // 폴백을 사람이 손댔으면 그대로 보낸다 — 서버가 겹침을 말한다.
    const edited = { ...storedFallback, model: "opus" };
    expect(jobPolicyPatchOf(meta, start(5, primaryCodex, storedFallback), start(5, off, edited), "claude"))
      .toEqual({ provider: null, model: null, effort: null, fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: null });
    // 덮어쓰기를 끈 뒤에도 공급자가 다르면(전역이 codex) 폴백은 그대로 간다.
    expect(jobPolicyPatchOf(meta, start(5, primaryCodex, storedFallback), start(5, off, storedFallback), "codex"))
      .toEqual({ provider: null, model: null, effort: null, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null });
  });
  it("kindPolicyPatchOf — 주·폴백 여섯 칸을 함께 · 안 바뀌면 빈 객체 · 같은 묵은 폴백 규칙", () => {
    const k = (override: OverrideDraft, fallback: OverrideDraft = fbOff): KindPolicyDraft => ({ override, fallback });
    const codex = { on: true, provider: "codex" as const, model: "gpt-6.2-sol", effort: "low" };
    expect(kindPolicyPatchOf(k(off), k(off), "claude")).toEqual({});
    expect(kindPolicyPatchOf(k(off), k(codex), "claude"))
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", ...noFallback });
    const stored = { on: true, provider: "claude" as const, model: null, effort: "high" };
    expect(kindPolicyPatchOf(k(codex, stored), k(off, stored), "claude"))
      .toEqual({ provider: null, model: null, effort: null, ...noFallback });
    expect(kindPolicyPatchOf(k(codex, stored), k(off, stored), "codex"))
      .toEqual({ provider: null, model: null, effort: null, fallbackProvider: "claude", fallbackModel: null, fallbackEffort: "high" });
  });
  it("초안 시작값 — 저장된 칸 그대로(묶음이 없으면 꺼짐 · 폴백 공급자는 지금 받는 공급자에서 출발)", () => {
    const kind = kindRow("note", {
      raw: { provider: "codex", model: "gpt-6.2-sol", effort: null, fallbackProvider: "claude", fallbackModel: null, fallbackEffort: "high", updatedAt: "2026-12-06T01:00:00.000Z" },
      inheritedProvider: "claude",
    });
    expect(initialKindDraft(kind)).toEqual({
      override: { on: true, provider: "codex", model: "gpt-6.2-sol", effort: null },
      fallback: { on: true, provider: "claude", model: null, effort: "high" },
    });
    expect(initialKindDraft(kindRow("note"))).toEqual({
      override: { on: false, provider: "claude", model: null, effort: null },
      fallback: { on: false, provider: "codex", model: null, effort: null },
    });
    const job = jobRow("note", { inheritedProvider: "codex", policy: { ...jobRow("note").policy, provider: "codex" } });
    expect(initialDraft(job)).toEqual({ on: false, provider: "codex", model: null, effort: null });
    expect(initialFallbackDraft(job)).toEqual({ on: false, provider: "claude", model: null, effort: null });
    const withFb = jobRow("note", { raw: { ...jobRow("note").raw, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null } });
    expect(initialFallbackDraft(withFb)).toEqual({ on: true, provider: "claude", model: "sonnet", effort: null });
    // 폴백 칸이 비면 지금 그 잡 · 종류의 폴백을 받는 공급자에서 출발한다 — "따로"를 켜고 그대로 저장해도 지금과 같다(짝 표가 아니다)
    const agyFb = jobRow("note", { inheritedProvider: "codex", fallbackProvider: "agy" });
    expect(initialFallbackDraft(agyFb).provider).toBe("agy");
    // 잡 줄의 주 · 폴백 출발값은 잡 단위 정책(policy)이 아니라 그 잡을 집으로 둔 종류의 값(JobRowView.inheritedProvider · fallbackProvider — 인용 쌍 판정 잡이면 agy · codex)
    const citation = jobRow("verify.citation", { inheritedProvider: "agy", fallbackProvider: "codex", policy: { provider: "codex", fallbackProvider: "claude" } as never });
    expect(initialDraft(citation)).toEqual({ on: false, provider: "agy", model: null, effort: null });
    expect(initialFallbackDraft(citation)).toEqual({ on: false, provider: "codex", model: null, effort: null });
    expect(initialKindDraft(kindRow("venue-place", { inheritedProvider: "agy", fallbackProvider: "codex" })).fallback.provider).toBe("codex");
    expect(initialKindDraft(kindRow("venue-place", { inheritedProvider: "agy", fallbackProvider: null })).fallback.provider).toBe("claude");
  });
  it("withPrimaryProvider — 주 공급자를 바꾸면 꺼진 폴백의 공급자가 주와 겹치지 않게 맞춘다(겹치지 않으면 그대로) · 켜진 폴백은 그대로 둔다", () => {
    const fbOffClaude = { on: false, provider: "claude" as const, model: null, effort: null };
    expect(withPrimaryProvider({ override: { ...off, on: true, provider: "claude" }, fallback: fbOffClaude }, "claude").fallback.provider).toBe("codex");
    expect(withPrimaryProvider({ override: { ...off, on: true, provider: "agy" }, fallback: fbOffClaude }, "claude").fallback.provider).toBe("claude");
    const fbOn = { on: true, provider: "claude" as const, model: "sonnet", effort: null };
    expect(withPrimaryProvider({ override: { ...off, on: true, provider: "claude" }, fallback: fbOn }, "claude").fallback).toEqual(fbOn);
  });
});

describe("daemonStripView — 띠의 데몬 칸: 틱과 마지막 작업을 따로(브리프 B1)", () => {
  const NOW = Date.parse("2026-10-02T12:00:00Z");
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  const base: DaemonView = {
    // 기동 시각은 로컬 부품으로 만든다(감사 B6 — 기계 시간대와 무관하게 "10-01 03:00"으로 읽힌다)
    alive: true, lockHeld: true, tickAt: ago(12_000), startedAt: new Date(2026, 9, 1, 3, 0).toISOString(), tickStale: false,
    lastWork: { at: ago(2 * 3_600_000), job: "curate", label: JOB_META.curate.label, status: "failed" },
  };

  it("가동: 틱 N초 전 · 마지막 작업 <상대> — <잡> <상태(STATUS_VOCAB 색·낱말)> · 잠금 보유 · 기동 시각", () => {
    const v = daemonStripView(base, NOW);
    expect(v.head).toEqual({ label: "데몬 가동", color: "var(--ok)" });
    expect(v.tick).toEqual({ text: "틱 12초 전", color: "var(--muted)" });
    expect(v.work).toEqual({
      lead: `마지막 작업 2시간 전 — ${JOB_META.curate.label} `,
      status: { label: STATUS_VOCAB.failed.label, color: TONE_COLOR[STATUS_VOCAB.failed.tone] },
    });
    expect(v.lock).toBe("잠금 보유");
    expect(v.started).toBe("기동 10-01 03:00");
  });

  it("틱 지연이면 경고색(기존 변수)으로 '틱 지연 <길이>'", () => {
    const v = daemonStripView({ ...base, tickAt: ago(4 * 60_000), tickStale: true }, NOW);
    expect(v.tick).toEqual({ text: "틱 지연 4분", color: TONE_COLOR.warn });
  });

  it("heartbeat 행이 없으면 '틱 기록 없음' · 기동 시각 없음", () => {
    const v = daemonStripView({ ...base, tickAt: null, startedAt: null }, NOW);
    expect(v.tick.text).toBe("틱 기록 없음");
    expect(v.started).toBeNull();
  });

  it("진행 중이면 '지금 <잡> 실행 중'(진행 중 어휘의 색) · 기록이 없으면 '작업 기록 없음'", () => {
    const running = daemonStripView({ ...base, lastWork: { ...base.lastWork!, at: ago(0), status: "running" } }, NOW);
    expect(running.work).toEqual({
      lead: "", status: { label: `지금 ${JOB_META.curate.label} 실행 중`, color: TONE_COLOR[IN_PROGRESS_VOCAB.tone] },
    });
    expect(daemonStripView({ ...base, lastWork: null }, NOW).work).toEqual({ lead: "작업 기록 없음", status: null });
  });

  it("정지(잠금 없음): '데몬 정지' 오류색 · '마지막 틱 <상대>' · 잠금 없음 · 기동 시각은 보이지 않는다(죽은 프로세스의 것)", () => {
    const v = daemonStripView({ ...base, alive: false, lockHeld: false, tickAt: ago(3 * 3_600_000) }, NOW);
    expect(v.head).toEqual({ label: "데몬 정지", color: "var(--err)" });
    // 잡 후속 5(10-25): 정지 줄은 시각 + 상대 — "마지막 틱 HH:mm(3시간 전)"(날이 다르면 MM-DD HH:mm).
    expect(v.tick?.text).toMatch(/^마지막 틱 (\d{2}-\d{2} )?\d{2}:\d{2}\(3시간 전\)$/);
    expect(v.tick?.color).toBe("var(--muted)");
    expect(v.lock).toBe("잠금 없음");
    expect(v.started).toBeNull();
  });

  it("용어 풀이는 '틱'·'마지막 작업' 두 낱말을 한 줄씩 푼다", () => {
    expect(DAEMON_TERMS).toHaveLength(2);
    expect(DAEMON_TERMS[0].startsWith("틱 — ")).toBe(true);
    expect(DAEMON_TERMS[1].startsWith("마지막 작업 — ")).toBe(true);
  });
});

describe("failingJobsView — 띠의 '실패 중' 칸: 최근 회차가 실패로 끝난 켜진 잡(마지막 작업에 가려지지 않게)", () => {
  const job = (label: string, status: JobRunStatus | null, enabled = true): FailingInput => ({
    label, policy: { enabled }, last: status == null ? null : { at: "2026-10-01T00:00:00.000Z", summary: "s", status },
  });

  it("실패(failed)·좌초(aborted)를 모아 기존 실패색으로 '실패 중 N — 이름·이름'(입력 순서)", () => {
    const v = failingJobsView([
      job(JOB_META.note.label, "ok"), job(JOB_META.curate.label, "failed"), job(JOB_META.s2.label, "aborted"),
    ]);
    expect(v).toEqual({
      text: `실패 중 2 — ${JOB_META.curate.label}·${JOB_META.s2.label}`,
      color: TONE_COLOR[STATUS_VOCAB.failed.tone],
      title: `${JOB_META.curate.label} — ${STATUS_VOCAB.failed.label}\n${JOB_META.s2.label} — ${STATUS_VOCAB.aborted.label}`,
    });
  });

  it("막힘(blocked — 한도)·부분(partial)·성공·기록 없음은 세지 않고, 하나도 없으면 칸 자체가 없다(늘 보이는 '실패 0' 금지)", () => {
    expect(failingJobsView([job("a", "blocked"), job("b", "partial"), job("c", "ok"), job("d", null)])).toBeNull();
    expect(failingJobsView([])).toBeNull();
  });

  it("꺼 둔 잡(enabled=false)의 옛 실패는 세지 않는다", () => {
    expect(failingJobsView([job("a", "failed", false)])).toBeNull();
    expect(failingJobsView([job("a", "failed", false), job("b", "failed")])?.text).toBe("실패 중 1 — b");
  });

  it(`이름은 ${FAILING_NAMES_SHOWN}개까지 — 넘으면 '외 N'(툴팁에는 전부)`, () => {
    expect(FAILING_NAMES_SHOWN).toBe(3);
    const v = failingJobsView(["a", "b", "c", "d", "e"].map((l) => job(l, "failed")));
    expect(v?.text).toBe("실패 중 5 — a·b·c 외 2");
    expect(v?.title.split("\n")).toHaveLength(5);
    expect(failingJobsView(["a", "b", "c"].map((l) => job(l, "failed")))?.text).toBe("실패 중 3 — a·b·c");
  });
});

describe("coverageLine — 펼침의 범위 줄(수확 커버리지)", () => {
  const c = (over: Partial<NonNullable<JobRowView["coverage"]>> = {}): NonNullable<JobRowView["coverage"]> => ({
    oldestDays: 3, never: 0, stale: 0, targets: 95, targetDays: 10, achievableDays: 10, budgetBound: false, state: "ok", ...over,
  });
  it("목표의 두 배를 넘긴 대상이 있으면 지연 k개(경보 비율에 못 미쳐도 줄에는 보인다)", () => {
    expect(coverageLine(c({ oldestDays: 25, stale: 1, never: 2 })))
      .toBe("대상 95 · 가장 오래된 수확 25일 전 · 목표 10일 · 지연 1개 · 아직 안 본 2");
  });
  it("평상 — 대상 · 가장 오래된 수확 · 목표", () => {
    expect(coverageLine(c())).toBe("대상 95 · 가장 오래된 수확 3일 전 · 목표 10일");
    expect(coverageLine(c({ oldestDays: 0 }))).toBe("대상 95 · 가장 오래된 수확 오늘 · 목표 10일");
  });
  it("아직 안 본 대상이 있으면 덧붙인다 · 수확 기록이 하나도 없으면 나이 대신 그 사실", () => {
    expect(coverageLine(c({ never: 2 }))).toBe("대상 95 · 가장 오래된 수확 3일 전 · 목표 10일 · 아직 안 본 2");
    expect(coverageLine(c({ oldestDays: null, never: 95 }))).toBe("대상 95 · 수확 기록 없음 · 목표 10일 · 아직 안 본 95");
    expect(coverageLine(c({ oldestDays: null, targets: 0 }))).toBe("대상 0 · 목표 10일");
  });
  it("예산 부족(github 무인증 — 예산이 회차를 잘랐을 때만) — 실제로 지킬 수 있는 날수", () => {
    expect(coverageLine(c({ targets: 300, targetDays: 4, achievableDays: 6, budgetBound: true })))
      .toBe("대상 300 · 가장 오래된 수확 3일 전 · 목표 4일 · 예산으로는 6일(GitHub 토큰이면 한 회차에 전부)");
  });
  it("예산이 아니라 주기 때문에 목표를 넘으면 '지금 주기로는' — 예산 없는 잡(s2·cwc)도 같은 문구", () => {
    expect(coverageLine(c({ targets: 300, achievableDays: 12, budgetBound: false })))
      .toBe("대상 300 · 가장 오래된 수확 3일 전 · 목표 10일 · 지금 주기로는 12일");
    expect(coverageLine(c({ achievableDays: 10, budgetBound: true }))).toBe("대상 95 · 가장 오래된 수확 3일 전 · 목표 10일"); // 목표 안이면 어느 쪽도 없다
  });
});

describe("paceLine — 펼침의 소요 줄(한 바퀴에 얼마나 걸리나)", () => {
  type Pace = NonNullable<JobRowView["pace"]>;
  const curate = (over: Partial<Extract<Pace, { kind: "curate" }>> = {}): Pace => ({
    kind: "curate", fresh: 269, batches: 2, batchSize: 30, rounds: 5, days: 35, more: false, recheck: 0, ...over,
  });
  const rate = (over: Partial<Extract<Pace, { kind: "rate" }>> = {}): Pace => ({
    kind: "rate", backlog: 12, unit: "논문", perHour: 5, hours: 3, windowHours: null, days: null, atLeast: false, ...over,
  });
  it("curate — 안 본 개념 수 · 이번 회차 장 수 · 지금 주기로 몇 회차(며칠)", () => {
    expect(paceLine(curate())).toBe("안 본 개념 269종 · 이번 회차 2장(30종씩) · 지금 주기로 약 5회차(약 35일)에 한 바퀴");
    expect(paceLine(curate({ fresh: 40, batches: 2, rounds: 1, days: 7 })))
      .toBe("안 본 개념 40종 · 이번 회차 2장(30종씩) · 지금 주기로 약 1회차(약 7일)에 한 바퀴");
  });
  it("curate — 안 본 개념이 없으면 그 사실만 · 굴림 상한 안에 안 끝나면 '이상'", () => {
    expect(paceLine(curate({ fresh: 0, batches: 0, rounds: 0, days: 0 }))).toBe("안 본 개념 없음");
    expect(paceLine(curate({ fresh: 300000, batches: 40, rounds: 200, days: 1400, more: true })))
      .toBe("안 본 개념 300000종 · 이번 회차 40장(30종씩) · 지금 주기로 약 200회차 이상(약 1400일 이상)에 한 바퀴");
  });
  it("curate — 다시 볼 개념(이미 실렸지만 개별로 안 봤거나 본문이 바뀐 것)이 있으면 끝에 그 수 · 0이면 그 조각 없음", () => {
    expect(paceLine(curate({ recheck: 98 })))
      .toBe("안 본 개념 269종 · 이번 회차 2장(30종씩) · 지금 주기로 약 5회차(약 35일)에 한 바퀴 · 다시 볼 개념 98종");
    expect(paceLine(curate({ fresh: 0, batches: 0, rounds: 0, days: 0, recheck: 3 }))).toBe("안 본 개념 없음 · 다시 볼 개념 3종");
    expect(paceLine(curate({ recheck: 0 }))).not.toContain("다시 볼 개념");
  });
  it("시간당 상한 잡 — 백로그(잡의 단위 낱말) · 시간당 최대 · 약 몇 시간", () => {
    expect(paceLine(rate())).toBe("백로그 논문 12 · 시간당 최대 5 → 약 3시간");
    expect(paceLine(rate({ unit: "묶음", backlog: 3, hours: 1 }))).toBe("백로그 묶음 3 · 시간당 최대 5 → 약 1시간");
  });
  it("조용한 시간 창이 하루 일부만 열려 있으면 그만큼 늘린 날수를 덧붙인다 · 세는 상한에 닿았으면 '이상'", () => {
    expect(paceLine(rate({ backlog: 60, hours: 12, windowHours: 6, days: 2 })))
      .toBe("백로그 논문 60 · 시간당 최대 5 → 약 12시간 · 창 안에서(하루 6시간 — 약 2일)");
    expect(paceLine(rate({ unit: "저자", backlog: 500, hours: 100, atLeast: true })))
      .toBe("백로그 저자 500 이상 · 시간당 최대 5 → 약 100시간 이상");
  });
});

// ── 호출 종류 — 표 칸 글 ──
const tally = (over: Partial<KindTally> = {}): KindTally => ({ ...emptyKindTally(), ...over });
const kindRow = (id: string, over: Partial<KindRowView> = {}): KindRowView => ({
  id: id as KindRowView["id"], label: `종류-${id}`, does: `하는 일-${id}`, webSearch: "never", week: null, byModelShare: [],
  primaryText: "gpt-6.1-terra · low(추천 2026-12-05)", primaryChip: "terra · low", fallbackText: null, source: "recommended", why: null, alerts: [],
  raw: { provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null },
  fallbackProvider: null, inheritedProvider: "claude", editable: false, homeLabel: "집 잡", ...over,
});

describe("종류 표 칸 글", () => {
  it("표 머리 곁말 — 기록이 7일보다 짧으면 시작 날짜 · 7일 넘게 있으면 '지난 7일'뿐 · 기록이 없으면 그 말", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    expect(kindsHeadNote("2026-12-08T00:00:00.000Z", now)).toBe("지난 7일 · 기록 시작 2026-12-08");
    expect(kindsHeadNote("2026-12-01T00:00:00.000Z", now)).toBe("지난 7일");
    expect(kindsHeadNote(null, now)).toBe("지난 7일 · 종류별 기록이 아직 없음");
  });
  it("호출 칸 — week가 없으면 '호출 없음'(0을 지어내지 않는다) · 있으면 수", () => {
    expect(kindCallsText(null)).toBe("호출 없음");
    expect(kindCallsText(tally({ calls: 12 }))).toBe("12");
  });
  it("토큰 — 답이 온 호출(호출 − 사용량 모름) 평균 · 사용량 모름이 있으면 그 수 · 전부 모르면 평균을 지어내지 않는다", () => {
    const t = tally({ calls: 10, untracked: 2, tokens: { input: 80_000, cached: 0, cacheWrite: 0, output: 4_000, reasoning: 0 } });
    expect(kindTokensText(t, [])).toBe("입력 10,000(캐시 0) · 출력 500 · 사용량 모름 2");
    expect(kindTokensText(tally({ calls: 4, tokens: { input: 1_000, cached: 0, cacheWrite: 0, output: 10, reasoning: 0 } }), [])).toBe("입력 250(캐시 0) · 출력 3");
    expect(kindTokensText(tally({ calls: 3, untracked: 3 }), [])).toBe("사용량 모름 3");
    expect(kindTokensText(null, [])).toBe("");
  });
  it("토큰 — 캐시 읽기는 입력 곁에 따로(설계 §8) · 같은 분모(호출 − 사용량 모름)로 평균", () => {
    const t = tally({ calls: 10, untracked: 2, tokens: { input: 80_000, cached: 60_000, cacheWrite: 0, output: 4_000, reasoning: 0 } });
    expect(kindTokensText(t, [])).toBe("입력 10,000(캐시 7,500) · 출력 500 · 사용량 모름 2");
  });
  it("토큰 — 지난 7일에 두 공급자가 섞여 답했으면 그렇다고 표시한다(토큰 규모는 공급자끼리 견주지 않는다) · 한쪽뿐이면 표시 없음 · 평균이 없으면 달지 않는다", () => {
    const t = tally({ calls: 4, tokens: { input: 1_000, cached: 0, cacheWrite: 0, output: 10, reasoning: 0 } });
    const mixed = [{ label: "codex:gpt-6.1-terra", share: 0.5 }, { label: "claude:opus", share: 0.5 }];
    expect(kindTokensText(t, mixed)).toBe("입력 250(캐시 0) · 출력 3 · 공급자 섞임");
    expect(kindTokensText(t, [{ label: "codex:gpt-6.1-terra", share: 0.5 }, { label: "codex:gpt-6.2-sol", share: 0.5 }])).toBe("입력 250(캐시 0) · 출력 3");
    // agy 종류는 한도가 차면 codex가 받는다(설계 §13.4) — 둘이면 섞임이다
    expect(kindTokensText(t, [{ label: "agy:gemini-4-neon", share: 0.7 }, { label: "codex:gpt-6.1-terra", share: 0.3 }])).toBe("입력 250(캐시 0) · 출력 3 · 공급자 섞임");
    expect(kindTokensText(tally({ calls: 3, untracked: 3 }), mixed)).toBe("사용량 모름 3");
  });
  // 0084 — agy에도 전역 칸이 있어 빈 칸 이름은 공급자와 무관하게 같은 말이다(공급자마다 다르게 고쳐 쓰던 emptySlotFor는 없앴다).
  it("빈 칸 이름 — 공급자 셋 모두 '전역 칸'", () => {
    expect(EMPTY_SLOT_JOB).toBe("전역 칸(둘 다 비우면 추천값)");
    expect(emptySlotKind("출처 검증")).toBe("전역 칸(둘 다 비우면 출처 검증 잡 설정 · 추천값)");
  });
  it("웹 검색 — 합계 · 종류의 설정(늘 · 안 씀 · 벤치마크만) · week가 없으면 설정만", () => {
    expect(webSearchText("always", tally({ calls: 3, toolUses: { webSearch: 7 } }))).toBe("7회 · 늘 씀");
    // agy는 검색 수를 내지 않는다(설계 §13.6) — 0으로 보이지 않게 모른 호출 수를 밝힌다
    expect(webSearchText("always", tally({ calls: 5, toolUses: { webSearch: 2, webSearchUnknown: 4 } }))).toBe("2회(모름 4) · 늘 씀");
    expect(webSearchText("never", tally({ calls: 3 }))).toBe("0회 · 안 씀");
    expect(webSearchText("benchmark-only", tally({ calls: 3, toolUses: { webSearch: 2 } }))).toBe("2회 · 벤치마크만");
    expect(webSearchText("always", null)).toBe("");
  });
  it("답한 모델 비율 — 주어진 비율 그대로(합이 1보다 작아도 맞추지 않는다) · 없으면 빈 글", () => {
    expect(modelShareText([{ label: "codex:gpt-6.1-terra", share: 0.62 }, { label: "claude:sonnet", share: 0.2 }])).toBe("codex:gpt-6.1-terra 62% · claude:sonnet 20%");
    expect(modelShareText([])).toBe("");
  });
});
