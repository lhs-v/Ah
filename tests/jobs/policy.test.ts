/**
 * 실행 구조 리뉴얼 T2 — 정책 세 표(llm_policy·job_policy·llm_kind_policy)의 로더·저장·공급자 정지·수동 표지(PGlite)와
 * 입력 검증 표(순수). 한 파일인 이유: 검증이 거르는 조합(provider 없는 model 등)과 로더의 상속 규칙이 같은
 * "덮어쓰기는 공급자 단위 묶음" 규약의 앞뒤다(주 칸과 폴백 칸 · 잡과 종류가 한 검사를 지난다).
 */
import { RECOMMENDATIONS } from "@/jobs/model-recommendations";
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { jobPolicy, llmKindPolicy, llmPolicy } from "@/db/schema";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { JOB_IDS } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { LLM_POLICY } from "./runners/ctx-fixture";
import {
  loadLlmPolicy, loadJobPolicies, loadJobPolicyRows, loadKindPolicyRows, loadCallPolicies, resolveCallPolicy, resolveJobPolicy,
  saveLlmPolicy, saveJobPolicy, saveKindPolicy, pauseProvider, providerPauses, resumeProvider, requestManual, clearManual,
  validateLlmPolicyPatch, validateJobPolicyPatch, validateKindPolicyPatch, kindFallbackProviderError, jobFallbackProviderError,
  PROVIDER_PAUSE_UNKNOWN_RESET_MS,
} from "@/jobs/policy";

/** 0051 백필은 note_run_policy 행이 있을 때만 두 표를 채운다(빈 DB는 0행) — 그래도 그 가정에 기대지 않는다. */
async function freshDb() {
  const db = await createTestDb();
  await db.delete(jobPolicy);
  await db.delete(llmPolicy);
  return db;
}

describe("loadLlmPolicy", () => {
  it("행이 없으면 기본 행을 만들어 돌려주고, 두 번째 호출은 재초기화하지 않는다", async () => {
    const db = await freshDb();
    const p = await loadLlmPolicy(db);
    expect(p).toMatchObject({
      id: "default", provider: "claude", fallbackProvider: "codex",
      claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null, agyModel: null, agyEffort: null,
      windowStartHour: 0, windowEndHour: 0, dailyCap: null,
      pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    await loadLlmPolicy(db);
    expect(await db.select().from(llmPolicy)).toHaveLength(1);
  });

  it("있는 행은 그대로 읽는다", async () => {
    const db = await freshDb();
    await db.insert(llmPolicy).values({ id: "default", provider: "codex", fallbackProvider: "claude", dailyCap: 40 });
    const p = await loadLlmPolicy(db);
    expect(p.provider).toBe("codex");
    expect(p.dailyCap).toBe(40);
  });
});

describe("loadJobPolicies — 행 없음 → 메타 기본값", () => {
  it("잡 전부(JOB_IDS) 기본값으로 읽고, 읽기는 행을 만들지 않는다", async () => {
    const db = await freshDb();
    const all = await loadJobPolicies(db);
    expect(Object.keys(all).sort()).toEqual([...JOB_IDS].sort());
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(all[id], id).toEqual({
        jobId: id,
        enabled: m.defaults.enabled,
        perHour: m.defaults.perHour ?? null,
        intervalDays: m.defaults.intervalDays ?? null,
        provider: "claude",
        fallback: m.usesProvider, // 공급자를 안 쓰는 잡은 폴백도 없다
        model: null,
        effort: null,
        fallbackProvider: m.usesProvider ? "codex" : null, // 기본 전역 = claude + 폴백 켬
        fallbackModel: null,
        fallbackEffort: null,
        manualRequestedAt: null,
      });
    }
    expect(await db.select().from(jobPolicy)).toHaveLength(0);
  });

  it("job_policy의 은퇴·모르는 job_id 행은 무시한다", async () => {
    const db = await freshDb();
    await db.insert(jobPolicy).values({ jobId: "weekly" as never, enabled: false });
    expect(Object.keys(await loadJobPolicyRows(db))).toEqual([]);
    expect(Object.keys(await loadJobPolicies(db)).sort()).toEqual([...JOB_IDS].sort());
  });

  it("R3 백필 모양(전 잡 enabled=false 행)은 그대로 꺼진 채 읽힌다", async () => {
    const db = await freshDb();
    await db.insert(jobPolicy).values(JOB_IDS.map((jobId) => ({ jobId, enabled: false })));
    const all = await loadJobPolicies(db);
    expect(JOB_IDS.filter((id) => all[id].enabled)).toEqual([]);
    expect(all.enrich.perHour).toBe(10); // 나머지 칸은 null → 기본값
  });
});

describe("loadJobPolicies — 덮어쓰기 상속", () => {
  it("provider 덮어쓰기는 그 공급자의 전역 모델·effort를, 명시 model·effort는 그 값을 쓴다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "claude", claudeModel: "opus", claudeEffort: "high", codexModel: "gpt-6.2-sol", codexEffort: "low" });
    await saveJobPolicy(db, "note", { provider: "codex", model: null, effort: null });
    await saveJobPolicy(db, "enrich", { provider: "codex", model: "gpt-6.1-terra", effort: "xhigh" });
    await saveJobPolicy(db, "verify.author", { enabled: false, perHour: 2 });
    await saveJobPolicy(db, "curate", { intervalDays: 14 });
    const all = await loadJobPolicies(db);
    expect(all.note).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low", perHour: 20 });
    expect(all.suggest).toMatchObject({ provider: "claude", model: "opus", effort: "high", perHour: 20 });
    expect(all.enrich).toMatchObject({ provider: "codex", model: "gpt-6.1-terra", effort: "xhigh", perHour: 10 });
    expect(all["verify.author"]).toMatchObject({ enabled: false, perHour: 2, provider: "claude", model: "opus" });
    expect(all.curate).toMatchObject({ intervalDays: 14, perHour: null, provider: "claude", model: "opus" });
    // 공급자를 쓰지 않는 잡(수확)은 모델·effort·폴백을 싣지 않는다(호출하지 않는 값)
    expect(all.cwc).toMatchObject({ model: null, effort: null, fallback: false, intervalDays: 1, perHour: null });
  });

  // 큰 모델로 다시의 칸은 호출 종류 정책(resolveCallPolicy — tests/jobs/call-policy.test.ts)만 푼다. 잡 단위 정책은 싣지 않는다(최종 검토 2026-12-06 — 읽는 곳이 없던 칸):
  // 잡이 빠른 모델로 덮어써도(예전엔 다시 물을 칸이 섰다) 유효 정책에 그 칸이 없다.
  it("잡 단위 유효 정책은 큰 모델로 다시 칸을 싣지 않는다 — 잡이 모델을 덮어써도", () => {
    const llm = { ...LLM_POLICY, provider: "codex" as const, fallbackProvider: "claude" as const };
    const row = { jobId: "note" as const, enabled: true, perHour: null, intervalDays: null, manualRequestedAt: null, updatedAt: new Date("2026-12-06T00:00:00Z"),
      provider: "codex" as const, model: "gpt-6.2-sol", effort: "low", fallbackProvider: null, fallbackModel: null, fallbackEffort: null };
    const p = resolveJobPolicy(JOB_META.note, row, llm);
    expect(p).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    expect(p).not.toHaveProperty("escalation");
  });

  it("전역 공급자를 바꾸면 덮어쓰기 없는 잡만 따라간다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { claudeModel: "sonnet", codexModel: "gpt-6.2-astra", codexEffort: "max" });
    await saveJobPolicy(db, "note", { provider: "claude", model: null, effort: null });
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    const all = await loadJobPolicies(db);
    expect(all.suggest).toMatchObject({ provider: "codex", model: "gpt-6.2-astra", effort: "max" });
    expect(all.note).toMatchObject({ provider: "claude", model: "sonnet", effort: null });
  });

  it("검증을 우회한 행도 안전하게 읽는다 — 모드에 안 맞는 칸·공급자 안 쓰는 잡의 덮어쓰기·어휘 밖 provider는 무시", async () => {
    const db = await freshDb();
    await db.insert(jobPolicy).values({ jobId: "curate", perHour: 9 });
    await db.insert(jobPolicy).values({ jobId: "enrich", intervalDays: 3, perHour: null });
    await db.insert(jobPolicy).values({ jobId: "cwc", provider: "codex", model: "gpt-6.2-sol" });
    await db.insert(jobPolicy).values({ jobId: "suggest", provider: "gemini" as never });
    const all = await loadJobPolicies(db);
    expect(all.curate).toMatchObject({ perHour: null, intervalDays: 7 });
    expect(all.enrich).toMatchObject({ perHour: 10, intervalDays: null });
    expect(all.cwc).toMatchObject({ provider: "claude", model: null });
    expect(all.suggest).toMatchObject({ provider: "claude" });
  });

  it("검증을 우회한 행의 model·effort가 그 provider 어휘 밖이면 버리고 그 공급자의 전역값을 쓴다(수정 1-2)", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { claudeModel: "opus", claudeEffort: "max", codexModel: "gpt-6.2-sol", codexEffort: "low" });
    await db.insert(jobPolicy).values({ jobId: "note", provider: "codex", model: "sonnet", effort: "minimal" }); // "codex에 sonnet" · 사라진 minimal
    await db.insert(jobPolicy).values({ jobId: "enrich", provider: "claude", model: "opus", effort: "minimal" }); // 한 칸만 밖
    const all = await loadJobPolicies(db);
    expect(all.note).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    expect(all.enrich).toMatchObject({ provider: "claude", model: "opus", effort: "max" });
  });

  it("폴백 칸 — 보조 공급자 = 전역 폴백(주와 같으면 전역 주), 모델·effort는 그 공급자의 전역 칸. 폴백 끔·공급자 안 쓰는 잡은 null(수정 1-3)", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: "codex", claudeModel: "sonnet", claudeEffort: "high", codexModel: "gpt-6.2-astra", codexEffort: "xhigh" });
    await saveJobPolicy(db, "enrich", { provider: "codex", model: "gpt-6.2-sol", effort: "max" });
    let all = await loadJobPolicies(db);
    expect(all.note).toMatchObject({ provider: "claude", fallbackProvider: "codex", fallbackModel: "gpt-6.2-astra", fallbackEffort: "xhigh" });
    // 잡 덮어쓰기가 codex면 폴백은 claude의 **전역** 칸(덮어쓰기 값은 주 공급자에만)
    expect(all.enrich).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "high" });
    expect(all.cwc).toMatchObject({ fallback: false, fallbackProvider: null, fallbackModel: null, fallbackEffort: null });
    await saveLlmPolicy(db, { fallbackProvider: null });
    all = await loadJobPolicies(db);
    expect(all.note).toMatchObject({ fallback: false, fallbackProvider: null, fallbackModel: null, fallbackEffort: null });
  });

  it("resolveJobPolicy — 메타 기본 enabled=false면 행 없는 잡은 꺼진 채 읽힌다", async () => {
    const db = await freshDb();
    const llm = await loadLlmPolicy(db);
    const meta = { ...JOB_META.enrich, defaults: { ...JOB_META.enrich.defaults, enabled: false } };
    expect(resolveJobPolicy(meta, undefined, llm).enabled).toBe(false);
  });
});

describe("saveJobPolicy / saveLlmPolicy", () => {
  it("saveJobPolicy — 행이 없으면 만들고, 있으면 준 칸만 바꾼다", async () => {
    const db = await freshDb();
    const a = await saveJobPolicy(db, "enrich", { enabled: false });
    expect(a).toMatchObject({ jobId: "enrich", enabled: false, perHour: null });
    const b = await saveJobPolicy(db, "enrich", { perHour: 4 });
    expect(b).toMatchObject({ jobId: "enrich", enabled: false, perHour: 4 });
    expect(await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "enrich"))).toHaveLength(1);
  });

  it("saveLlmPolicy — 저장 폼 경로는 공급자 정지를 건드리지 않는다", async () => {
    const db = await freshDb();
    const until = new Date("2026-09-23T10:00:00Z");
    await pauseProvider(db, "claude", until);
    const p = await saveLlmPolicy(db, { dailyCap: 30 });
    expect(p.dailyCap).toBe(30);
    expect(p.pausedClaudeUntil?.toISOString()).toBe(until.toISOString());
  });
});

describe("pauseProvider / resumeProvider", () => {
  it("until을 주면 그 시각, null이면 now+1시간(R2) — 공급자마다 따로", async () => {
    const db = await freshDb();
    const reset = new Date("2026-09-23T10:00:00Z");
    const now = new Date("2026-09-23T08:00:00Z");
    await pauseProvider(db, "claude", reset);
    const p = await pauseProvider(db, "codex", null, now);
    expect(p.pausedClaudeUntil?.toISOString()).toBe(reset.toISOString());
    expect(p.pausedCodexUntil?.getTime()).toBe(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
    const r = await resumeProvider(db, "claude");
    expect(r.pausedClaudeUntil).toBeNull();
    expect(r.pausedCodexUntil).not.toBeNull();
  });

  // 호출 종류 설계 §13.4 — agy 한도는 paused_agy_until(0083). 다른 공급자 칸은 건드리지 않는다.
  it("agy도 자기 칸에 정지 · 재개한다 — providerPauses가 세 공급자를 한 벌로 읽는다", async () => {
    const db = await freshDb();
    const reset = new Date("2026-12-15T14:34:14Z");
    const p = await pauseProvider(db, "agy", reset);
    expect(p.pausedAgyUntil?.toISOString()).toBe(reset.toISOString());
    expect(providerPauses(p)).toEqual({ claude: null, codex: null, agy: reset });
    const r = await resumeProvider(db, "agy");
    expect(providerPauses(r)).toEqual({ claude: null, codex: null, agy: null });
  });

  it("행이 없어도 정지할 수 있다(첫 호출이 한도일 수 있다)", async () => {
    const db = await freshDb();
    const p = await pauseProvider(db, "claude", new Date("2026-09-23T10:00:00Z"));
    expect(p.pausedClaudeUntil).not.toBeNull();
    expect(await db.select().from(llmPolicy)).toHaveLength(1);
  });
});

describe("requestManual / clearManual", () => {
  it("요청은 행을 만들어 표지를 세우고(enabled는 메타 기본), 로더가 그대로 싣는다", async () => {
    const db = await freshDb();
    const at = new Date("2026-09-23T09:00:00Z");
    await requestManual(db, "verify.author", at);
    const p = (await loadJobPolicies(db))["verify.author"];
    expect(p.manualRequestedAt?.toISOString()).toBe(at.toISOString());
    expect(p.enabled).toBe(JOB_META["verify.author"].defaults.enabled);
  });

  it("소비는 그 잡의 표지만 내린다(다른 잡 표지는 그대로) · 소비 뒤 새 요청은 다시 선다", async () => {
    const db = await freshDb();
    await requestManual(db, "curate", new Date("2026-09-23T09:00:00Z"));
    await requestManual(db, "s2", new Date("2026-09-23T09:01:00Z"));
    await clearManual(db, "curate");
    const p = await loadJobPolicies(db);
    expect(p.curate.manualRequestedAt).toBeNull();
    expect(p.s2.manualRequestedAt?.toISOString()).toBe("2026-09-23T09:01:00.000Z");
    const t2 = new Date("2026-09-23T09:05:00Z"); // 실행 중에 다시 누른 [지금 실행] — 소비(실행 전) 뒤의 표지
    await requestManual(db, "curate", t2);
    expect((await loadJobPolicies(db)).curate.manualRequestedAt?.toISOString()).toBe(t2.toISOString());
  });

  it("행이 없는 잡의 clearManual은 아무것도 만들지 않는다", async () => {
    const db = await freshDb();
    await clearManual(db, "s2");
    expect(await db.select().from(jobPolicy)).toHaveLength(0);
  });
});

describe("validateLlmPolicyPatch", () => {
  it("허용 조합은 그대로 통과", () => {
    const body = {
      provider: "codex", fallbackProvider: null, claudeModel: null, claudeEffort: "max",
      codexModel: "gpt-6.2-sol", codexEffort: "max", agyModel: null, agyEffort: null, windowStartHour: 22, windowEndHour: 6, dailyCap: null,
    };
    expect(validateLlmPolicyPatch(body)).toEqual({ ok: true, patch: body });
    // 사용자 2026-12-09 "시스템적으로는 동일 선상에" — 전역 주 공급자 · 폴백 공급자는 세 공급자 어느 것이든(주와 다르게), agy 칸은 claude · codex 칸과 같은 칸
    const agy = { provider: "agy", fallbackProvider: "claude", agyModel: "gemini-4-hydrogen", agyEffort: "xhigh" };
    expect(validateLlmPolicyPatch(agy)).toEqual({ ok: true, patch: agy });
    expect(validateLlmPolicyPatch({ fallbackProvider: "agy" })).toEqual({ ok: true, patch: { fallbackProvider: "agy" } });
    expect(validateLlmPolicyPatch({ dailyCap: 50 })).toEqual({ ok: true, patch: { dailyCap: 50 } });
  });

  const rejects: [string, unknown][] = [
    ["본문 null", null],
    ["배열", []],
    ["빈 본문", {}],
    ["provider 어휘 밖", { provider: "gemini" }],
    ["provider null(전역 공급자는 비울 수 없다)", { provider: null }],
    ["옛 폴백 스위치(0084에서 폴백 공급자로)", { fallback: true }],
    ["폴백 공급자 어휘 밖", { fallbackProvider: "gemini" }],
    ["주와 같은 폴백 공급자", { provider: "agy", fallbackProvider: "agy" }],
    ["agy 모델 어휘 밖", { agyModel: "gemini-9" }],
    ["codex 모델을 agy 칸에", { agyModel: "gpt-6.2-sol" }],
    ["agy effort max(agy는 xhigh까지)", { agyEffort: "max" }],
    ["claude 모델 어휘 밖", { claudeModel: "haiku" }],
    ["codex 모델을 claude 칸에", { claudeModel: "gpt-6.2-sol" }],
    ["claude 모델을 codex 칸에", { codexModel: "opus" }],
    ["claude effort 어휘 밖(ultra)", { claudeEffort: "ultra" }],
    ["claude effort 어휘 밖(minimal)", { claudeEffort: "minimal" }],
    ["codex effort 어휘 밖(minimal — 11-15 codex 0.166에서 사라짐)", { codexEffort: "minimal" }],
    ["codex effort ultra", { codexEffort: "ultra" }],
    ["창 시각 범위 밖", { windowStartHour: 24 }],
    ["창 시각 소수", { windowEndHour: 1.5 }],
    ["dailyCap 0(끄려면 잡을 끈다)", { dailyCap: 0 }],
    ["dailyCap 상한 초과", { dailyCap: 1001 }],
    ["dailyCap 문자열", { dailyCap: "10" }],
    ["정지 칸은 저장 폼 필드가 아니다", { pausedClaudeUntil: null }],
    ["구 정책 필드", { limitPerRun: 5 }],
  ];
  it.each(rejects)("거부: %s", (_, body) => {
    const r = validateLlmPolicyPatch(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });
});

describe("validateJobPolicyPatch", () => {
  it("배치 잡: enabled·perHour, 공급자 묶음", () => {
    expect(validateJobPolicyPatch("enrich", { enabled: false, perHour: 3 }))
      .toEqual({ ok: true, jobId: "enrich", patch: { enabled: false, perHour: 3 } });
    expect(validateJobPolicyPatch("enrich", { provider: "codex", model: "gpt-6.2-sol", effort: "max" }))
      .toEqual({ ok: true, jobId: "enrich", patch: { provider: "codex", model: "gpt-6.2-sol", effort: "max" } });
    expect(validateJobPolicyPatch("note", { perHour: null }))
      .toEqual({ ok: true, jobId: "note", patch: { perHour: null } });
  });

  it("provider만 보내면 model·effort를 null로 함께 쓴다(그 공급자의 전역값 상속)", () => {
    expect(validateJobPolicyPatch("note", { provider: "codex" }))
      .toEqual({ ok: true, jobId: "note", patch: { provider: "codex", model: null, effort: null } });
  });

  it("provider null(전역으로 되돌리기)은 model·effort도 지운다", () => {
    expect(validateJobPolicyPatch("note", { provider: null }))
      .toEqual({ ok: true, jobId: "note", patch: { provider: null, model: null, effort: null } });
  });

  it("주기 잡: intervalDays, null은 기본값 복귀", () => {
    expect(validateJobPolicyPatch("conferences", { intervalDays: null }))
      .toEqual({ ok: true, jobId: "conferences", patch: { intervalDays: null } });
    expect(validateJobPolicyPatch("curate", { intervalDays: 3, provider: "claude", model: "sonnet" }))
      .toEqual({ ok: true, jobId: "curate", patch: { intervalDays: 3, provider: "claude", model: "sonnet", effort: null } });
  });

  it("폴백 묶음 — 주 묶음과 같은 규칙(공급자 단위 · provider만 보내면 model·effort는 null로 함께 · null이면 셋 다 비운다)", () => {
    expect(validateJobPolicyPatch("note", { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" }))
      .toEqual({ ok: true, jobId: "note", patch: { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" } });
    expect(validateJobPolicyPatch("note", { fallbackProvider: "codex" }))
      .toEqual({ ok: true, jobId: "note", patch: { fallbackProvider: "codex", fallbackModel: null, fallbackEffort: null } });
    expect(validateJobPolicyPatch("note", { fallbackProvider: null }))
      .toEqual({ ok: true, jobId: "note", patch: { fallbackProvider: null, fallbackModel: null, fallbackEffort: null } });
  });

  it("주 묶음과 폴백 묶음은 따로 선다 — 한 본문에 같이 와도 섞이지 않고, 한쪽만 보내면 다른 쪽 칸은 patch에 없다", () => {
    const both = { provider: "codex", model: "gpt-6.2-sol", effort: "low", fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "medium" };
    expect(validateJobPolicyPatch("note", both)).toEqual({ ok: true, jobId: "note", patch: both });
    const onlyPrimary = validateJobPolicyPatch("note", { provider: "codex" });
    expect(onlyPrimary.ok && Object.keys(onlyPrimary.patch).sort()).toEqual(["effort", "model", "provider"]);
    const onlyFallback = validateJobPolicyPatch("note", { fallbackProvider: "claude", perHour: 3 });
    expect(onlyFallback.ok && Object.keys(onlyFallback.patch).sort()).toEqual(["fallbackEffort", "fallbackModel", "fallbackProvider", "perHour"]);
  });

  it("폴백 묶음을 거부할 때는 폴백 칸 이름으로 말한다 — 주 칸이 틀린 줄로 읽히지 않게", () => {
    const noProvider = validateJobPolicyPatch("note", { fallbackModel: "opus" });
    expect(!noProvider.ok && noProvider.error).toContain("fallbackProvider");
    const wrongVocab = validateJobPolicyPatch("note", { fallbackProvider: "codex", fallbackModel: "sonnet" });
    expect(!wrongVocab.ok && wrongVocab.error).toContain("fallbackModel");
  });

  const rejects: [string, string, unknown][] = [
    ["모르는 잡", "weekly", { enabled: true }],
    ["본문 null", "note", null],
    ["빈 본문", "note", {}],
    ["enabled 비불리언", "note", { enabled: 1 }],
    ["주기 잡에 perHour", "curate", { perHour: 5 }],
    ["즉시·배치 잡에 intervalDays", "enrich", { intervalDays: 7 }],
    ["perHour 0(끄려면 enabled)", "enrich", { perHour: 0 }],
    ["perHour 상한 초과", "enrich", { perHour: 121 }],
    ["perHour 소수", "note", { perHour: 2.5 }],
    ["intervalDays 0", "cwc", { intervalDays: 0 }],
    ["intervalDays 상한 초과", "cwc", { intervalDays: 61 }],
    ["공급자 안 쓰는 잡(수확)에 provider", "cwc", { provider: "claude" }],
    ["공급자 안 쓰는 잡(수확)에 model", "s2", { provider: "codex", model: "gpt-6.2-sol" }],
    ["provider 없이 model", "note", { model: "sonnet" }],
    ["provider 없이 effort", "note", { effort: "high" }],
    ["provider null인데 model", "note", { provider: null, model: "sonnet" }],
    ["공급자와 안 맞는 model", "note", { provider: "codex", model: "sonnet" }],
    ["공급자와 안 맞는 effort(claude에 minimal)", "note", { provider: "claude", effort: "minimal" }],
    ["어휘 밖 effort(codex에 minimal — 11-15 사라짐)", "note", { provider: "codex", effort: "minimal" }],
    ["provider 어휘 밖", "note", { provider: "ollama" }],
    ["fallbackProvider 없이 fallbackModel", "note", { fallbackModel: "opus" }],
    ["fallbackProvider 없이 fallbackEffort", "note", { fallbackEffort: "high" }],
    ["주 provider가 있어도 fallbackModel은 fallbackProvider와 함께", "note", { provider: "codex", fallbackModel: "gpt-6.2-sol" }],
    ["fallbackProvider null인데 fallbackModel", "note", { fallbackProvider: null, fallbackModel: "opus" }],
    ["폴백 공급자와 안 맞는 model(codex에 sonnet)", "note", { fallbackProvider: "codex", fallbackModel: "sonnet" }],
    ["폴백 공급자와 안 맞는 effort(codex에 minimal)", "note", { fallbackProvider: "codex", fallbackEffort: "minimal" }],
    ["fallbackProvider 어휘 밖", "note", { fallbackProvider: "ollama" }],
    ["공급자 안 쓰는 잡(수확)에 fallbackProvider", "cwc", { fallbackProvider: "claude" }],
    ["수동 표지는 실행 요청 경로로만", "note", { manualRequestedAt: "2026-09-23T00:00:00Z" }],
    ["구 정책 필드", "note", { limitPerRun: 3 }],
  ];
  it.each(rejects)("거부: %s", (_, jobId, body) => {
    const r = validateJobPolicyPatch(jobId, body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });
});

describe("agy는 종류 · 잡 칸에서 고른다(설계 §13.2)", () => {
  it("종류 칸 · 잡 칸에 agy 묶음을 저장할 수 있다 — agy 어휘만", () => {
    expect(validateKindPolicyPatch("venue-place", { provider: "agy", model: "gemini-4-hydrogen", effort: "high" }))
      .toEqual({ ok: true, kind: "venue-place", patch: { provider: "agy", model: "gemini-4-hydrogen", effort: "high" } });
    expect(validateJobPolicyPatch("verify.venue", { provider: "agy", model: null, effort: null }))
      .toEqual({ ok: true, jobId: "verify.venue", patch: { provider: "agy", model: null, effort: null } });
    expect(validateKindPolicyPatch("note", { fallbackProvider: "agy", fallbackModel: "gemini-4-neon", fallbackEffort: "low" }).ok).toBe(true);
    expect(validateKindPolicyPatch("venue-place", { provider: "agy", model: "gpt-6.1-terra", effort: null }).ok).toBe(false);
    expect(validateKindPolicyPatch("venue-place", { provider: "agy", model: "gemini-4-carbon", effort: null }).ok).toBe(false);
    expect(validateKindPolicyPatch("venue-place", { provider: "agy", model: null, effort: "max" }).ok).toBe(false);
  });
});

describe("validateKindPolicyPatch", () => {
  it("종류 칸 — 묶음 규칙", () => {
    expect(validateKindPolicyPatch("note", { model: "gpt-6.2-sol" }).ok).toBe(false); // provider 없이 model
    expect(validateKindPolicyPatch("note", { provider: "codex", model: "sonnet" }).ok).toBe(false); // 다른 공급자 어휘
    expect(validateKindPolicyPatch("note", { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" }).ok).toBe(true);
    expect(validateKindPolicyPatch("nope", {}).ok).toBe(false);
  });

  it("주 묶음 · 폴백 묶음 · 둘 다 — 잡 칸과 같은 모양의 patch(provider만 보내면 model·effort는 null로 함께, null이면 셋 다 비운다)", () => {
    expect(validateKindPolicyPatch("suggest", { provider: "claude", model: "opus", effort: "high" }))
      .toEqual({ ok: true, kind: "suggest", patch: { provider: "claude", model: "opus", effort: "high" } });
    expect(validateKindPolicyPatch("suggest", { provider: "codex" }))
      .toEqual({ ok: true, kind: "suggest", patch: { provider: "codex", model: null, effort: null } });
    expect(validateKindPolicyPatch("suggest", { provider: null }))
      .toEqual({ ok: true, kind: "suggest", patch: { provider: null, model: null, effort: null } });
    expect(validateKindPolicyPatch("suggest", { fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol" }))
      .toEqual({ ok: true, kind: "suggest", patch: { fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: null } });
    expect(validateKindPolicyPatch("suggest", { fallbackProvider: null }))
      .toEqual({ ok: true, kind: "suggest", patch: { fallbackProvider: null, fallbackModel: null, fallbackEffort: null } });
    const both = { provider: "codex", model: "gpt-6.2-sol", effort: "low", fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "medium" };
    expect(validateKindPolicyPatch("suggest", both)).toEqual({ ok: true, kind: "suggest", patch: both });
  });

  it("종류 열네 개를 모두 받는다 — 돌려주는 kind는 받은 id 그대로", () => {
    for (const k of CALL_KIND_IDS) {
      expect(validateKindPolicyPatch(k, { provider: "codex" }), k).toMatchObject({ ok: true, kind: k });
    }
  });

  it("묶음 검사는 잡 칸과 한 벌이다 — 같은 본문이면 잡과 종류가 같은 판정 · 같은 patch · 같은 사유", () => {
    const bodies: unknown[] = [
      { provider: "codex", model: "sonnet" }, { model: "opus" }, { provider: null, effort: "high" }, { provider: "ollama" },
      { fallbackProvider: "codex", fallbackEffort: "minimal" }, { fallbackModel: "opus" }, { fallbackProvider: "claude", fallbackModel: "opus" },
      { provider: "claude", model: "opus", effort: "max", fallbackProvider: "codex" },
    ];
    for (const body of bodies) {
      const job = validateJobPolicyPatch("note", body);
      const kind = validateKindPolicyPatch("note", body);
      expect(kind.ok, JSON.stringify(body)).toBe(job.ok);
      if (job.ok && kind.ok) expect(kind.patch).toEqual(job.patch);
      if (!job.ok && !kind.ok) expect(kind.error).toBe(job.error);
    }
  });

  const rejects: [string, string, unknown][] = [
    ["모르는 종류", "nope", { provider: "codex" }],
    ["잡 id를 종류 자리에", "enrich", { provider: "codex" }],
    ["본문 null", "note", null],
    ["배열", "note", []],
    ["빈 본문", "note", {}],
    ["provider 없이 model", "note", { model: "gpt-6.2-sol" }],
    ["provider 없이 effort", "note", { effort: "high" }],
    ["provider null인데 model", "note", { provider: null, model: "sonnet" }],
    ["공급자와 안 맞는 model(codex에 sonnet)", "note", { provider: "codex", model: "sonnet" }],
    ["공급자와 안 맞는 effort(claude에 minimal)", "note", { provider: "claude", effort: "minimal" }],
    ["provider 어휘 밖", "note", { provider: "ollama" }],
    ["fallbackProvider 없이 fallbackModel", "note", { fallbackModel: "opus" }],
    ["fallbackProvider 없이 fallbackEffort", "note", { fallbackEffort: "high" }],
    ["fallbackProvider null인데 fallbackEffort", "note", { fallbackProvider: null, fallbackEffort: "high" }],
    ["폴백 공급자와 안 맞는 model(codex에 sonnet)", "note", { fallbackProvider: "codex", fallbackModel: "sonnet" }],
    ["폴백 공급자와 안 맞는 effort(claude에 minimal)", "note", { fallbackProvider: "claude", fallbackEffort: "minimal" }],
    ["fallbackProvider 어휘 밖", "note", { fallbackProvider: "ollama" }],
    ["잡 칸 enabled는 종류 칸이 아니다", "note", { enabled: false }],
    ["잡 칸 perHour는 종류 칸이 아니다", "note", { perHour: 3 }],
    ["수동 표지", "note", { manualRequestedAt: "2026-12-06T00:00:00Z" }],
    ["정지 칸", "note", { pausedCodexUntil: null }],
  ];
  it.each(rejects)("거부: %s", (_, kind, body) => {
    const r = validateKindPolicyPatch(kind, body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });
});

describe("saveKindPolicy", () => {
  it("행이 없으면 만들고, 있으면 준 묶음만 바꾼다 — 다른 묶음 · 다른 종류는 그대로", async () => {
    const db = await createTestDb();
    const a = await saveKindPolicy(db, "suggest", { provider: "claude", model: "opus", effort: "high" });
    expect(a).toEqual({
      kindId: "suggest", provider: "claude", model: "opus", effort: "high",
      fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: a.updatedAt,
    });
    const b = await saveKindPolicy(db, "suggest", { fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low" });
    expect(b).toMatchObject({
      kindId: "suggest", provider: "claude", model: "opus", effort: "high",
      fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low",
    });
    await saveKindPolicy(db, "note", { provider: "codex", model: null, effort: null });
    expect(await db.select().from(llmKindPolicy)).toHaveLength(2);
    const rows = await loadKindPolicyRows(db);
    expect(rows.suggest).toEqual(b);
    expect(rows.note).toMatchObject({ provider: "codex", model: null, fallbackProvider: null });
  });

  it("묶음을 비우면 칸만 비고 행은 남는다 — 행이 없는 것과 똑같이 풀린다(null = 칸 없음)", async () => {
    const db = await createTestDb();
    await saveKindPolicy(db, "note", { provider: "claude", model: "opus", effort: "high" });
    await saveKindPolicy(db, "note", { provider: null, model: null, effort: null });
    expect((await loadKindPolicyRows(db)).note).toMatchObject({ provider: null, model: null, effort: null });
    const llm = await loadLlmPolicy(db);
    expect((await loadCallPolicies(db, llm)).note).toEqual(resolveCallPolicy("note", {}, llm));
  });

  it("저장은 updatedAt을 옮긴다 — 같은 밀리초를 피해 2ms를 둔다", async () => {
    const db = await createTestDb();
    const a = await saveKindPolicy(db, "curate", { provider: "codex", model: null, effort: null });
    await new Promise((r) => setTimeout(r, 2));
    const b = await saveKindPolicy(db, "curate", { fallbackProvider: "claude", fallbackModel: null, fallbackEffort: null });
    expect(b.updatedAt.getTime()).toBeGreaterThan(a.updatedAt.getTime());
  });
});

describe("kindFallbackProviderError · jobFallbackProviderError — 저장한 폴백 공급자가 실효 주 공급자와 같으면 거부(설계 §5)", () => {
  it("종류 — 주는 종류 칸 → 집 잡 칸 → 전역 순으로 푼다(운영 모양: 전역 codex)", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    expect(await kindFallbackProviderError(db, "note", { fallbackProvider: "codex" })).toEqual(expect.any(String));
    expect(await kindFallbackProviderError(db, "note", { fallbackProvider: "claude" })).toBeNull();
    // 집 잡 칸이 주를 정한다 — 연결 제안의 집은 연결 제안 잡이라 정리 노트 잡 칸은 닿지 않는다
    await saveJobPolicy(db, "note", { provider: "claude", model: null, effort: null });
    expect(await kindFallbackProviderError(db, "note", { fallbackProvider: "claude" })).toEqual(expect.any(String));
    expect(await kindFallbackProviderError(db, "suggest", { fallbackProvider: "claude" })).toBeNull();
    await saveJobPolicy(db, "suggest", { provider: "claude", model: null, effort: null });
    expect(await kindFallbackProviderError(db, "suggest", { fallbackProvider: "claude" })).toEqual(expect.any(String));
    expect(await kindFallbackProviderError(db, "suggest", { fallbackProvider: "codex" })).toBeNull();
    // 종류 칸이 잡 칸보다 먼저다
    await saveKindPolicy(db, "suggest", { provider: "codex", model: null, effort: null });
    expect(await kindFallbackProviderError(db, "suggest", { fallbackProvider: "claude" })).toBeNull();
    expect(await kindFallbackProviderError(db, "suggest", { fallbackProvider: "codex" })).toEqual(expect.any(String));
  });

  it("종류 — 같은 저장 안의 주 칸이 바뀐 주다 · 이미 저장된 폴백과도 견준다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    await saveKindPolicy(db, "note", { fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "medium" });
    // 주를 claude로 바꾸면 저장돼 있던 claude 폴백과 같아진다
    expect(await kindFallbackProviderError(db, "note", { provider: "claude", model: null, effort: null })).toEqual(expect.any(String));
    // 폴백을 같이 바꾸면 괜찮다
    expect(await kindFallbackProviderError(db, "note", {
      provider: "claude", model: null, effort: null, fallbackProvider: "codex", fallbackModel: null, fallbackEffort: null,
    })).toBeNull();
    // 주를 지워 전역 codex로 돌아가면 claude 폴백과 다르다
    expect(await kindFallbackProviderError(db, "note", { provider: null, model: null, effort: null })).toBeNull();
  });

  it("잡 — 주는 잡 칸 → 전역 순이고 '저장한 뒤' 모양으로 푼다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    expect(await jobFallbackProviderError(db, "note", { fallbackProvider: "codex" })).toEqual(expect.any(String));
    expect(await jobFallbackProviderError(db, "note", { fallbackProvider: "claude" })).toBeNull();
    // 같은 저장에서 주를 잡 칸에 두면 그 주로 견준다
    expect(await jobFallbackProviderError(db, "note", { provider: "claude", model: null, effort: null, fallbackProvider: "claude" })).toEqual(expect.any(String));
    expect(await jobFallbackProviderError(db, "note", { provider: "claude", model: null, effort: null, fallbackProvider: "codex" })).toBeNull();
    // 저장된 폴백과 새 주
    await saveJobPolicy(db, "note", { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" });
    expect(await jobFallbackProviderError(db, "note", { provider: "claude", model: null, effort: null })).toEqual(expect.any(String));
    expect(await jobFallbackProviderError(db, "note", { provider: "codex", model: null, effort: null })).toBeNull();
  });

  // 설계 §13 — agy 종류는 잡 단위 공급자(codex)와 종류의 주 공급자(agy)가 다르다. 잡 칸의 폴백은 그 잡을 집으로 둔 종류의 폴백이므로 종류의 실효 주 공급자와 견준다.
  it("잡 — agy 종류만 집으로 둔 잡(벤치마크)에는 codex 폴백을 둘 수 있다 · agy 폴백은 주와 같아 거부", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    expect(await jobFallbackProviderError(db, "verify.benchmark", { fallbackProvider: "codex" }, RECOMMENDATIONS)).toBeNull();
    expect(await jobFallbackProviderError(db, "verify.benchmark", { fallbackProvider: "agy" }, RECOMMENDATIONS)).toMatch(/agy/);
    // 기관 검증은 종류가 둘(표기 묶기 agy · 프로필 codex) — 어느 한 종류에라도 쓰이는 폴백이면 받는다
    expect(await jobFallbackProviderError(db, "verify.institution", { fallbackProvider: "codex" }, RECOMMENDATIONS)).toBeNull();
    expect(await jobFallbackProviderError(db, "verify.institution", { fallbackProvider: "agy" }, RECOMMENDATIONS)).toBeNull();
  });

  it("공급자 칸을 건드리지 않는 저장은 묻지 않는다 — 저장 뒤 전역 주 공급자가 바뀌어 생긴 겹침이 다른 칸 저장을 막지 않는다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    await saveJobPolicy(db, "note", { fallbackProvider: "claude", fallbackModel: null, fallbackEffort: null });
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: "codex" }); // 이제 잡 행의 폴백 공급자 = 주 공급자(해석이 그 층을 건너뛴다) — 전역은 화면처럼 자리를 바꿔 저장한다(0086 CHECK)
    expect(await jobFallbackProviderError(db, "note", { enabled: false })).toBeNull();
    expect(await jobFallbackProviderError(db, "note", { perHour: 3 })).toBeNull();
    expect(await jobFallbackProviderError(db, "note", { fallbackProvider: "claude", fallbackModel: null, fallbackEffort: null })).toEqual(expect.any(String));
    expect(await jobFallbackProviderError(db, "note", { fallbackProvider: null, fallbackModel: null, fallbackEffort: null })).toBeNull();
  });

  it("폴백 공급자가 비어 있으면 늘 통과한다 · 거절 문장은 같은 공급자의 이름을 말한다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    expect(await kindFallbackProviderError(db, "note", { provider: "codex", model: null, effort: null })).toBeNull();
    expect(await jobFallbackProviderError(db, "note", { provider: "codex", model: null, effort: null })).toBeNull();
    expect(await kindFallbackProviderError(db, "note", { fallbackProvider: "codex" })).toContain("codex");
    expect(await jobFallbackProviderError(db, "note", { fallbackProvider: "codex" })).toContain("codex");
  });
});
