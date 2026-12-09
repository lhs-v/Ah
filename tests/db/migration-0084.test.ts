/**
 * 0084 · 0085 공급자 셋을 같은 줄에(2026-12-09 — 사용자 "SW 아키텍처 혹은 시스템적으로는 동일 선상에 두는 것이 좋지 않은가?"):
 * ① llm_policy.fallback(켬 · 끔 — 켜면 폴백은 늘 주의 반대편) → fallback_provider(폴백 공급자 · null = 끔). 켜져 있던 행은 그때 가리키던 반대편을
 *    그대로 적는다(claude ↔ codex — 0084 전에는 전역 주 공급자가 둘뿐이었다). 그래서 이 마이그레이션만으로 실효 폴백은 바뀌지 않는다.
 * ② agy_model · agy_effort — claude · codex 칸과 같은 전역 칸(비면 CLI 기본). 옛 칸 fallback은 0085가 지운다(drizzle가 칸 추가와 삭제를 한 번에 만들면 이름 바꾸기인지 대화형으로 묻는다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const dir = path.join(process.cwd(), "drizzle");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const run = async (pg: PGlite, f: string) => {
  for (const stmt of fs.readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) await pg.exec(stmt);
};

/** 0084 앞까지 적용 → 심기 → 0084부터 적용. */
async function migrateWith(seed: string) {
  const pg = new PGlite();
  for (const f of files.filter((f) => f < "0084")) await run(pg, f);
  if (seed) await pg.exec(seed);
  for (const f of files.filter((f) => f >= "0084")) await run(pg, f);
  return pg;
}
const row = async (pg: PGlite) => (await pg.query<Record<string, unknown>>("select * from llm_policy where id = 'default'")).rows[0];

describe("0084 폴백 공급자 · agy 전역 칸", () => {
  it.each([
    ["codex", true, "claude"],
    ["claude", true, "codex"],
    ["codex", false, null],
    ["claude", false, null],
  ] as const)("전역 %s · 폴백 %s → 폴백 공급자 %s", async (provider, fallback, want) => {
    const pg = await migrateWith(`insert into llm_policy (id, provider, fallback) values ('default', '${provider}', ${fallback});`);
    expect(await row(pg)).toMatchObject({ provider, fallback_provider: want });
  });

  it("옛 칸 fallback은 없어지고 agy 칸은 비어 있다 — 다른 칸(모델 · 창 · 총량 · 정지)은 그대로", async () => {
    const pg = await migrateWith(
      "insert into llm_policy (id, provider, fallback, codex_model, codex_effort, claude_model, window_start_hour, window_end_hour, daily_cap) "
      + "values ('default', 'codex', true, 'gpt-6.2-sol', 'low', 'opus', 22, 6, 40);",
    );
    const r = await row(pg);
    expect(r).not.toHaveProperty("fallback");
    expect(r).toMatchObject({
      provider: "codex", fallback_provider: "claude", agy_model: null, agy_effort: null,
      codex_model: "gpt-6.2-sol", codex_effort: "low", claude_model: "opus", window_start_hour: 22, window_end_hour: 6, daily_cap: 40,
    });
  });

  // 0086 — 주와 폴백 공급자가 같은 행은 DB가 거부한다(2026-12-09 독립 검토: 그런 행이 생기면 해석은 반쯤 폴백 없음이 되고, 전역 카드는 폴백 고르기에 그 값이 없어 "끔"으로 보이며
  // 어떤 저장도 400이 되어 사람이 빠져나오기 어렵다). 저장 검증(policy.ts)이 먼저 막지만 손으로 고친 SQL도 막는다.
  it("주와 같은 폴백 공급자는 DB가 거부한다 — 다르거나 null(끔)은 받는다", async () => {
    const pg = await migrateWith("insert into llm_policy (id, provider, fallback) values ('default', 'codex', true);");
    await expect(pg.exec("update llm_policy set fallback_provider = 'codex';")).rejects.toThrow(/llm_policy_fallback_differs/);
    await expect(pg.exec("update llm_policy set provider = 'claude';")).rejects.toThrow(/llm_policy_fallback_differs/);
    await pg.exec("update llm_policy set provider = 'agy', fallback_provider = null;");
    await pg.exec("update llm_policy set provider = 'claude', fallback_provider = 'agy';");
    expect(await row(pg)).toMatchObject({ provider: "claude", fallback_provider: "agy" });
  });

  it("행이 없던 DB — 처음 만드는 행의 기본값은 claude · 폴백 codex(0084 전 기본 '폴백 켬'과 같은 뜻)", async () => {
    const pg = await migrateWith("");
    await pg.exec("insert into llm_policy (id) values ('default');");
    expect(await row(pg)).toMatchObject({ provider: "claude", fallback_provider: "codex", agy_model: null, agy_effort: null });
  });
});
