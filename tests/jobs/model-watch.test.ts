import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexHome } from "@/notes/codex-home";
import { CALL_KIND_IDS, type CallKindId } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import type { LlmProvider } from "@/jobs/llm-vocab";
import {
  defaultEffortOf, modelAlerts, parseCodexModelsCache, readClaudeDefaults, readCodexModelsCache, shortModel, slotChip, slotText,
  type CodexModelsCache,
} from "@/jobs/model-watch";
import { RECOMMENDATIONS, type ModelRecommendations } from "@/jobs/model-recommendations";
import { resolveCallPolicy, type CallSlotView, type EffectiveCallPolicy, type LlmPolicy } from "@/jobs/policy";

// 실제 ~/.codex · ~/.claude는 읽지 않는다 — 임시 폴더만(시험이 개인 설정에 기대지 않게).
const made: string[] = [];
function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), "model-watch-"));
  made.push(d);
  return d;
}
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// 2026-12-05 실제 꼴을 줄인 고정값
const RAW = { fetched_at: "2026-12-05T15:56:33Z", models: [
  { slug: "gpt-6.2-sol", visibility: "list", description: "Fast, go-to model for coding and everyday work.", default_reasoning_level: "low" },
  { slug: "gpt-6-luna", visibility: "list", description: "Fast and affordable model for easier tasks.", default_reasoning_level: "medium" },
  { slug: "gpt-6.1-sol", visibility: "list", description: "Previous generation model for coding and everyday work.", default_reasoning_level: "low" },
  { slug: "gpt-5.6-sol", visibility: "hide", description: "Legacy model for coding and everyday work.", default_reasoning_level: "low",
    upgrade: { model: "gpt-6.2-sol", migration_markdown: "…", retirement_at: "2026-12-23T20:00:00Z" } } ] };

describe("model-watch — codex 모델 목록", () => {
  it("모델 목록을 읽는다 — 세대 · 기본 effort · 후속", () => {
    const c = parseCodexModelsCache(RAW)!;
    expect(c.fetchedAt).toBe("2026-12-05T15:56:33Z");
    expect(defaultEffortOf("gpt-6-luna", c)).toBe("medium");
    expect(defaultEffortOf("gpt-9", c)).toBeNull();
    expect(defaultEffortOf("gpt-6-luna", null)).toBeNull();
    expect(c.models.find((m) => m.slug === "gpt-6.2-sol")).toMatchObject({ listed: true, generation: "current", upgrade: null });
    expect(c.models.find((m) => m.slug === "gpt-6.1-sol")!.generation).toBe("previous");
    expect(c.models.find((m) => m.slug === "gpt-5.6-sol")).toMatchObject({
      listed: false, generation: "legacy", upgrade: { model: "gpt-6.2-sol", retirementAt: "2026-12-23T20:00:00Z" },
    });
  });
  it("파일이 없거나 깨졌으면 null", () => {
    expect(readCodexModelsCache({ CODEX_HOME: tmpDir() })).toBeNull();
    expect(parseCodexModelsCache({ models: "x" })).toBeNull();
    expect(parseCodexModelsCache(null)).toBeNull();
    const broken = tmpDir();
    writeFileSync(join(broken, "models_cache.json"), "{ not json");
    expect(readCodexModelsCache({ CODEX_HOME: broken })).toBeNull();
  });
  it("CODEX_HOME 밑 models_cache.json을 읽는다", () => {
    const dir = tmpDir();
    writeFileSync(join(dir, "models_cache.json"), JSON.stringify(RAW));
    expect(readCodexModelsCache({ CODEX_HOME: dir })!.models).toHaveLength(4);
  });
});

describe("model-watch — claude 개인 설정", () => {
  function claudeDirWith(settings: unknown): string {
    const dir = tmpDir();
    writeFileSync(join(dir, "settings.json"), JSON.stringify(settings));
    return dir;
  }
  it("모델 · effort를 읽는다", () => {
    expect(readClaudeDefaults({ CLAUDE_CONFIG_DIR: claudeDirWith({ model: "opus[1m]", effortLevel: "high" }) }))
      .toEqual({ model: "opus[1m]", effort: "high" });
  });
  it("한 칸만 있으면 나머지는 null · 설정 파일이 없거나 깨졌으면 null", () => {
    expect(readClaudeDefaults({ CLAUDE_CONFIG_DIR: claudeDirWith({ model: "sonnet" }) })).toEqual({ model: "sonnet", effort: null });
    expect(readClaudeDefaults({ CLAUDE_CONFIG_DIR: tmpDir() })).toBeNull();
    const broken = tmpDir();
    writeFileSync(join(broken, "settings.json"), "[1,2");
    expect(readClaudeDefaults({ CLAUDE_CONFIG_DIR: broken })).toBeNull();
  });
  it("CLAUDE_CONFIG_DIR가 없으면 HOME/.claude", () => {
    const home = tmpDir();
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ effortLevel: "low" }));
    expect(readClaudeDefaults({ HOME: home })).toEqual({ model: null, effort: "low" });
  });
});

describe("codex-home — 설정 폴더 한 자리", () => {
  it("CODEX_HOME이 있으면 그대로 · 없으면 그 OS의 홈 밑 .codex", () => {
    expect(codexHome({ CODEX_HOME: "D:\\ch" }, "win32")).toBe("D:\\ch");
    expect(codexHome({ HOME: "/Users/u" }, "darwin")).toBe("/Users/u/.codex");
    expect(codexHome({ USERPROFILE: "C:\\Users\\u", HOME: "/h" }, "win32")).toBe("C:\\Users\\u\\.codex");
  });
  it("홈이 하나도 없으면 undefined('undefined/.codex' 금지)", () => {
    expect(codexHome({}, "darwin")).toBeUndefined();
  });
});

// ─── 실제로 도는 값과 출처 · 새 모델 알림 ───────────────────────────────────────

const LISTED = (slug: string, effort: string, description = "Fast model.") => ({ slug, visibility: "list", description, default_reasoning_level: effort });
const CACHE_RAW = { fetched_at: "2026-12-05T15:56:33Z", models: [
  LISTED("gpt-6.2-astra", "low", "Flagship."), LISTED("gpt-6.2-sol", "low"), LISTED("gpt-6.1-terra", "low"), LISTED("gpt-6-luna", "medium"),
  LISTED("gpt-6.1-sol", "low", "Previous generation model for coding and everyday work."),
  { slug: "gpt-5.6-sol", visibility: "hide", description: "Legacy model for coding and everyday work.", default_reasoning_level: "low",
    upgrade: { model: "gpt-6.2-sol", migration_markdown: "…", retirement_at: "2026-12-23T20:00:00Z" } },
  { slug: "gpt-5.5", visibility: "hide", description: "Legacy model.", default_reasoning_level: "low", upgrade: { model: "gpt-6.2-sol", migration_markdown: "…" } },
] };
const cache = parseCodexModelsCache(CACHE_RAW)!;
const ctx = { cache, claude: { model: "opus[1m]", effort: "high" }, comparedAt: "2026-12-05" };

describe("slotText — 실제로 도는 값과 출처", () => {
  it.each([
    [{ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" }, "gpt-6.1-terra · low(추천 2026-12-05)"],
    [{ provider: "codex", model: null, effort: null, source: "default" }, "gpt-6.2-astra · low(모델 기본값)"],
    [{ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "kind" }, "gpt-6.2-sol · low(이 종류에 따로 둠)"],
    [{ provider: "codex", model: "gpt-6-luna", effort: null, source: "job" }, "gpt-6-luna · medium(연결 제안 잡에 따로 둠 · effort 모델 기본값)"],
    [{ provider: "codex", model: "gpt-6.2-sol", effort: "high", source: "global" }, "gpt-6.2-sol · high(전역 칸)"],
    [{ provider: "claude", model: null, effort: null, source: "default" }, "opus[1m] · high(개인 설정)"],
    [{ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" }, "sonnet · medium(추천 2026-12-05)"],
  ])("실제로 도는 값 %#", (slot, text) => expect(slotText(slot as CallSlotView, ctx, "연결 제안")).toBe(text));

  it("목록이 없으면 기본값(알 수 없음) · claude 개인 설정을 못 읽으면 글 전체가 기본값(알 수 없음)", () => {
    expect(slotText({ provider: "codex", model: null, effort: null, source: "default" }, { ...ctx, cache: null }, "연결 제안")).toBe("gpt-6.2-astra · 기본값(알 수 없음)");
    expect(slotText({ provider: "codex", model: "gpt-6-luna", effort: null, source: "job" }, { ...ctx, cache: null }, "연결 제안")).toBe("gpt-6-luna · 기본값(알 수 없음)(연결 제안 잡에 따로 둠)");
    expect(slotText({ provider: "claude", model: null, effort: null, source: "default" }, { ...ctx, claude: null }, "연결 제안")).toBe("claude 기본값(알 수 없음)");
  });
  it("claude 개인 설정에 칸 하나만 있으면 비는 칸만 알 수 없음", () => {
    expect(slotText({ provider: "claude", model: null, effort: null, source: "default" }, { ...ctx, claude: { model: "sonnet", effort: null } }, "연결 제안"))
      .toBe("sonnet · 기본값(알 수 없음)");
    expect(slotText({ provider: "claude", model: "opus", effort: null, source: "kind" }, ctx, "연결 제안")).toBe("opus · high(이 종류에 따로 둠 · effort 개인 설정)");
  });
  it("모델 칸이 비어 CLI 기본으로 도는 자리는 출처가 기본값이 아니면 그 말을 덧붙인다(effort 칸과 같은 방식)", () => {
    expect(slotText({ provider: "codex", model: null, effort: "high", source: "global" }, ctx, "연결 제안")).toBe("gpt-6.2-astra · high(전역 칸 · 모델 기본값)");
    expect(slotText({ provider: "codex", model: null, effort: null, source: "job" }, ctx, "연결 제안"))
      .toBe("gpt-6.2-astra · low(연결 제안 잡에 따로 둠 · 모델 기본값 · effort 모델 기본값)");
    expect(slotText({ provider: "claude", model: null, effort: "high", source: "global" }, ctx, "연결 제안")).toBe("opus[1m] · high(전역 칸 · 모델 개인 설정)");
    expect(slotText({ provider: "codex", model: null, effort: null, source: "default" }, ctx, "연결 제안")).toBe("gpt-6.2-astra · low(모델 기본값)"); // 출처가 이미 기본값
  });
  // 설계 §13.2 — agy에는 전역 칸이 없고 칸이 비면 gemini-4-neon · medium으로 돈다. claude 개인 설정으로 설명하지 않는다.
  it("agy 칸 — 비면 gemini-4-neon · medium(CLI 기본) · 칩은 neon · claude 개인 설정을 못 읽어도 agy 글은 그대로", () => {
    expect(slotText({ provider: "agy", model: "gemini-4-hydrogen", effort: "low", source: "recommended" }, ctx, "출처 검증")).toBe("gemini-4-hydrogen · low(추천 2026-12-05)");
    expect(slotText({ provider: "agy", model: null, effort: null, source: "default" }, { ...ctx, claude: null }, "출처 검증")).toBe("gemini-4-neon · medium(CLI 기본)");
    expect(slotText({ provider: "agy", model: "gemini-4-hydrogen", effort: null, source: "kind" }, ctx, "출처 검증")).toBe("gemini-4-hydrogen · medium(이 종류에 따로 둠 · effort CLI 기본)");
    expect(slotChip({ provider: "agy", model: "gemini-4-neon", effort: "medium", source: "recommended" }, ctx)).toBe("neon · medium");
    expect(slotChip({ provider: "agy", model: null, effort: null, source: "default" }, { ...ctx, claude: null })).toBe("neon · medium");
  });

  it("slotChip — 칩 글 `짧은 모델 · effort`는 slotText와 같은 풀이(출처 낱말 없이)", () => {
    expect(slotChip({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" }, ctx)).toBe("terra · low");
    expect(slotChip({ provider: "codex", model: null, effort: null, source: "default" }, ctx)).toBe("astra · low");
    expect(slotChip({ provider: "codex", model: "gpt-6-luna", effort: null, source: "job" }, ctx)).toBe("luna · medium");
    expect(slotChip({ provider: "claude", model: null, effort: null, source: "default" }, ctx)).toBe("opus[1m] · high");
    expect(slotChip({ provider: "codex", model: null, effort: null, source: "default" }, { ...ctx, cache: null })).toBe("astra · 기본값(알 수 없음)");
    expect(slotChip({ provider: "claude", model: null, effort: null, source: "default" }, { ...ctx, claude: null })).toBe("claude 기본값(알 수 없음)");
  });
  it("shortModel — 세대 앞머리를 뗀다", () => {
    expect(shortModel("gpt-6.1-terra")).toBe("terra");
    expect(shortModel("gpt-6-luna")).toBe("luna");
    expect(shortModel("gpt-6.2-astra")).toBe("astra");
    expect(shortModel("sonnet")).toBe("sonnet");
    expect(shortModel("opus[1m]")).toBe("opus[1m]");
  });
});

// 운영 모양 — 전역 codex · 폴백 켜짐 · 모델 칸 비움: 종류마다 주는 codex 추천 · 폴백은 claude 추천.
const LLM: LlmPolicy = {
  id: "default", provider: "codex", fallbackProvider: "claude", claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null, agyModel: null, agyEffort: null,
  windowStartHour: 0, windowEndHour: 0, dailyCap: null, pausedClaudeUntil: null, pausedCodexUntil: null, pausedAgyUntil: null, updatedAt: new Date("2026-12-05T00:00:00Z"),
};
const policiesOf = (recs: ModelRecommendations = RECOMMENDATIONS, llm: LlmPolicy = LLM): Record<CallKindId, EffectiveCallPolicy> =>
  Object.fromEntries(CALL_KIND_IDS.map((k) => [k, resolveCallPolicy(k, {}, llm, recs)])) as Record<CallKindId, EffectiveCallPolicy>;
const withRec = (kind: CallKindId, provider: LlmProvider, model: string, effort: string): ModelRecommendations => ({
  ...RECOMMENDATIONS, kinds: { ...RECOMMENDATIONS.kinds, [kind]: { ...RECOMMENDATIONS.kinds[kind], [provider]: { model, effort, why: "시험용" } } },
});
const withModels = (...extra: object[]): CodexModelsCache => parseCodexModelsCache({ ...CACHE_RAW, models: [...CACHE_RAW.models, ...extra] })!;
const baseInput = { policies: policiesOf(), recs: RECOMMENDATIONS, cache, answeredIds: {} };

describe("modelAlerts — 새 모델 · 세대 · 은퇴 · 별칭 이동(모델을 부르지 않고 센다)", () => {
  it("추천표대로 돌고 목록이 추천표 비교와 같으면 알림이 없다", () => {
    expect(modelAlerts({ ...baseInput, answeredIds: { "author-identity": { "claude-opus-5-5": 3 } } })).toEqual([]);
  });
  it("목록이 없으면 codex 알림은 없고 별칭 이동만 남는다", () => {
    const answered = { "author-identity": { "claude-opus-6": 3 } };
    expect(modelAlerts({ ...baseInput, cache: null, answeredIds: answered }).filter((a) => a.type !== "alias-moved")).toEqual([]);
    expect(modelAlerts({ ...baseInput, cache: null, answeredIds: answered }).map((a) => a.type)).toEqual(["alias-moved"]);
  });
  it("새 모델 · 은퇴 예정 · 별칭 이동", () => {
    const policies = policiesOf();
    policies.note = { ...policies.note, primary: { provider: "codex", model: "gpt-5.6-sol", effort: "low", source: "kind" } };
    const a = modelAlerts({ ...baseInput, policies, cache: withModels(LISTED("gpt-6.3-sol", "low")), answeredIds: { "author-identity": { "claude-opus-6": 3 } } });
    expect(a.map((x) => x.text)).toEqual(expect.arrayContaining([
      "새 모델 gpt-6.3-sol — 2026-12-05 비교에 없음",
      "gpt-5.6-sol — 2026-12-23 은퇴 예정 · 후속 gpt-6.2-sol",
      "opus 별칭이 옮겨 감(비교 때 claude-opus-5-5, 지금 claude-opus-6)",
    ]));
    // 새 모델은 codex를 쓰는 칸마다 붙는다(운영 모양: 종류 열네 개의 주 칸) · 별칭 이동은 그 별칭을 쓰는 칸 하나
    expect(a.filter((x) => x.type === "new-model")).toHaveLength(CALL_KIND_IDS.length);
    expect(a.filter((x) => x.type === "alias-moved")).toEqual([
      expect.objectContaining({ kind: "author-identity", role: "fallback", text: "opus 별칭이 옮겨 감(비교 때 claude-opus-5-5, 지금 claude-opus-6)" }),
    ]);
    expect(a.find((x) => x.type === "retiring")).toMatchObject({ kind: "note", role: "primary" });
  });
  it("은퇴일은 시간대를 따른다 — 2026-12-23T20:00:00Z는 서울에서 2026-12-24(날짜 기준은 화면 한 벌 fmtYmd)", () => {
    const policies = policiesOf();
    policies.note = { ...policies.note, primary: { provider: "codex", model: "gpt-5.6-sol", effort: "low", source: "kind" } };
    const text = (tz: string) => modelAlerts({ ...baseInput, policies, tz }).find((x) => x.type === "retiring")!.text;
    expect(text("Asia/Seoul")).toBe("gpt-5.6-sol — 2026-12-24 은퇴 예정 · 후속 gpt-6.2-sol");
    expect(text("UTC")).toBe("gpt-5.6-sol — 2026-12-23 은퇴 예정 · 후속 gpt-6.2-sol");
  });
  it("사람이 둔 모델이 추천과 달라도 알림은 그 모델로 따진다", () => {
    const policies = policiesOf();
    policies.note = { ...policies.note, primary: { provider: "codex", model: "gpt-6.1-sol", effort: "low", source: "kind" } };
    const a = modelAlerts({ ...baseInput, policies });
    expect(a.find((x) => x.kind === "note" && x.role === "primary")!.text).toBe("gpt-6.1-sol — 이전 세대");
    expect(a.find((x) => x.kind === "note" && x.role === "primary")!.type).toBe("previous");
  });
  it("지난 모델(은퇴일 없음) · 목록에 없는 모델 · 모델을 안 정한 칸은 codex 기본 모델로 센다", () => {
    const policies = policiesOf();
    policies.note = { ...policies.note, primary: { provider: "codex", model: "gpt-5.5", effort: null, source: "kind" } };
    policies.suggest = { ...policies.suggest, primary: { provider: "codex", model: "gpt-4", effort: null, source: "global" } };
    policies.curate = { ...policies.curate, primary: { provider: "codex", model: null, effort: null, source: "default" } };
    const a = modelAlerts({ ...baseInput, policies });
    expect(a.find((x) => x.kind === "note")).toMatchObject({ type: "legacy", text: "gpt-5.5 — 지난 모델(Legacy)" });
    expect(a.find((x) => x.kind === "suggest")).toMatchObject({ type: "missing", text: "gpt-4 — 모델 목록에 없음" });
    // curate의 기본 모델(gpt-6.2-astra)은 목록에 있으니 알림이 없다 — 목록에서 빼면 기본 모델 이름으로 "목록에 없음"이 난다
    expect(a.find((x) => x.kind === "curate" && x.role === "primary")).toBeUndefined();
    const noAstra = parseCodexModelsCache({ ...CACHE_RAW, models: CACHE_RAW.models.filter((m) => m.slug !== "gpt-6.2-astra") })!;
    expect(modelAlerts({ ...baseInput, policies, cache: noAstra }).find((x) => x.kind === "curate" && x.role === "primary")!.text)
      .toBe("gpt-6.2-astra — 모델 목록에 없음");
  });
  it("폴백 칸이 codex면 role fallback으로 센다", () => {
    const claudeFirst = policiesOf(RECOMMENDATIONS, { ...LLM, provider: "claude", fallbackProvider: "codex" });
    const a = modelAlerts({ ...baseInput, policies: claudeFirst, cache: withModels(LISTED("gpt-6.3-sol", "low")) });
    expect(a.filter((x) => x.type === "new-model").map((x) => x.role)).toEqual(Array(CALL_KIND_IDS.length).fill("fallback"));
  });
  it("쓸 수 없는 추천 — 모델이 어휘 밖이면 모델을, effort만 어휘 밖이면 effort를 말한다", () => {
    const badModel = withRec("note", "codex", "gpt-9-x", "low");
    const m = modelAlerts({ ...baseInput, policies: policiesOf(badModel), recs: badModel }).filter((x) => x.type === "unusable");
    expect(m).toEqual([{ kind: "note", role: "primary", type: "unusable", text: "추천 모델 gpt-9-x — 쓸 수 없어 전역 칸으로 돎" }]);
    const badEffort = withRec("note", "codex", "gpt-6.2-sol", "ultra");
    const e = modelAlerts({ ...baseInput, policies: policiesOf(badEffort), recs: badEffort }).filter((x) => x.type === "unusable");
    expect(e).toEqual([{ kind: "note", role: "primary", type: "unusable", text: "추천 effort ultra — 쓸 수 없어 전역 칸으로 돎" }]);
    const badFallback = withRec("note", "claude", "haiku", "low");
    expect(modelAlerts({ ...baseInput, policies: policiesOf(badFallback), recs: badFallback }).filter((x) => x.type === "unusable"))
      .toEqual([expect.objectContaining({ kind: "note", role: "fallback", text: "추천 모델 haiku — 쓸 수 없어 전역 칸으로 돎" })]);
  });
  it("알림의 종류 이름은 호출 종류 선언에 있다", () => {
    for (const a of modelAlerts({ ...baseInput, cache: withModels(LISTED("gpt-6.3-sol", "low")) })) expect(CALL_KINDS[a.kind]).toBeDefined();
  });
});
