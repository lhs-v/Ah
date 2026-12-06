import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexHome } from "@/notes/codex-home";
import { defaultEffortOf, parseCodexModelsCache, readClaudeDefaults, readCodexModelsCache } from "@/jobs/model-watch";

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
