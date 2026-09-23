/**
 * note·suggest 잡 러너 — 구 drain-notes 논문 1편 몸통의 이사처. 핀하는 것:
 *   ① hasWork = 큐 대기 수 · runOne = 1편(note는 suggest를 이어 붙인다 — 유일한 진짜 의존)
 *   ② provenance = **실제 답한** 공급자·모델(폴백이면 보조 쪽 — 설계 §1 오류 해소)
 *   ③ 한도 → blocked(공급자·재설정 시각) · 억제하지 않는다
 *   ④ 일반 실패 → failed + 억제(hasWork에서 빠짐) · manual은 억제를 건너 다시 시도
 *   ⑤ 종료 요청이면 note만 하고 suggest는 suggest 잡에 남긴다
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";
import { ingestNote } from "@/notes/ingest-note";
import { LimitError } from "@/notes/llm-limit";
import { noteRunners, suggestRunners } from "@/jobs/runners/note";
import { clearUnitCooldowns, unitCooldown } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

const RAW_NOTE = JSON.stringify({
  summary: { md: "scaling law를 실증한 논문.", anchors: [{ quote: "scaling laws" }] },
  sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
  signals: { concepts: ["scaling law"], methods: [], problems: [] },
});
const RAW_SUGGEST = JSON.stringify({ taskLinks: [], conceptLinks: [], benchmarkLinks: [] });

const mkPaper = async (title: string) =>
  (await db.insert(papers).values({ title, status: "ready", mapStatus: "active", fullText: "we study scaling laws." }).returning())[0];
const noteOf = async (paperId: string) =>
  (await db.select().from(paperNotes).where(eq(paperNotes.paperId, paperId)))[0];

describe("note 잡 — 정상 경로(①②)", () => {
  it("hasWork = note 대기 수 · runOne은 note→suggest를 이어 붙이고 실제 답한 모델을 노트에 남긴다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(reply(RAW_NOTE), reply(RAW_SUGGEST));
    const ctx = mkCtx(db, "note", { callLlm: llm.fn });
    expect(await noteRunners.hasWork(ctx)).toBe(1);
    expect(await suggestRunners.hasWork(ctx)).toBe(0); // note 대기 논문은 suggest 큐에 안 뜬다

    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({
      status: "ok", unitId: p.id, provider: "claude", model: "sonnet",
      counters: { doneA: 1, deposited: 0, autoApplied: 0, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 },
    });
    expect(llm.calls).toHaveLength(2);
    const note = await noteOf(p.id);
    expect(note.model).toBe("claude:sonnet");
    expect(note.effort).toBe("high");
    expect(note.suggestVersion).toBe(SUGGEST_PROMPT_VERSION); // suggest까지 이어 붙었다
    expect(await noteRunners.hasWork(ctx)).toBe(0);
    expect(await suggestRunners.hasWork(ctx)).toBe(0);
  });

  it("폴백이 답하면 노트·단위 도장이 보조 공급자다(provenance)", async () => {
    const p = await mkPaper("P");
    const codex = { provider: "codex" as const, model: "gpt-x", fellBack: true };
    const llm = scriptedLlm(reply(RAW_NOTE, codex), reply(RAW_SUGGEST, codex));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn }));
    expect(r).toMatchObject({ status: "ok", provider: "codex", model: "gpt-x", counters: { llmCodex: 2, llmFallbacks: 2 } });
    expect((await noteOf(p.id)).model).toBe("codex:gpt-x");
  });
});

describe("note 잡 — 한도(③)", () => {
  it("LimitError → blocked(공급자·재설정 시각) · 노트 없음 · 억제하지 않는다", async () => {
    const p = await mkPaper("P");
    const at = new Date("2026-09-23T05:00:00Z");
    const llm = scriptedLlm(() => { throw new LimitError("claude", at, "usage limit reached"); });
    const ctx = mkCtx(db, "note", { callLlm: llm.fn });
    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: p.id, provider: "claude", resetAt: at });
    expect(await noteOf(p.id)).toBeUndefined();
    expect(await noteRunners.hasWork(ctx)).toBe(1); // 한도는 논문 탓이 아니다
  });
});

describe("note 잡 — 일반 실패(④)", () => {
  it("failed + 억제 → hasWork 0·다음 runOne은 빈손 · manual이면 억제를 건너 다시 시도", async () => {
    const p = await mkPaper("P");
    const bad = scriptedLlm(reply("JSON 아님"));
    const r1 = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: bad.fn }));
    expect(r1).toMatchObject({ status: "failed", unitId: p.id, counters: { failed: 1, llmClaude: 1 } });
    expect(r1.error).toContain("JSON");

    expect(await noteRunners.hasWork(mkCtx(db, "note"))).toBe(0);
    expect(await noteRunners.runOne!(mkCtx(db, "note", { callLlm: bad.fn }))).toEqual({ status: "ok", unitId: "", counters: {} });
    expect(bad.calls).toHaveLength(1); // 억제 중엔 호출 0

    const good = scriptedLlm(reply(RAW_NOTE), reply(RAW_SUGGEST));
    const r2 = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: good.fn, manual: true }));
    expect(r2).toMatchObject({ status: "ok", unitId: p.id, counters: { doneA: 1 } });
  });
});

describe("note 잡 — 이어 붙인 suggest 실패(수정 라운드 1 m1)", () => {
  it("doneA:1 ∧ failed:1 · 억제는 suggest 책(note 책 아님) — suggest 잡이 같은 실패를 바로 되풀이하지 않는다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(reply(RAW_NOTE), reply("JSON 아님"));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn }));
    expect(r).toMatchObject({ status: "failed", unitId: p.id, counters: { doneA: 1, failed: 1, llmClaude: 2 } });
    expect(await noteOf(p.id)).toBeDefined(); // 노트는 저장됐다
    const now = new Date();
    expect(unitCooldown("note").activeIds(now)).toEqual([]);
    expect(unitCooldown("suggest").activeIds(now)).toEqual([p.id]);
    expect(await noteRunners.hasWork(mkCtx(db, "note"))).toBe(0);
    expect(await suggestRunners.hasWork(mkCtx(db, "suggest"))).toBe(0);
    // 억제 중 suggest 잡은 빈손(callLlm 기본값은 던지는 목 — 호출 0)
    expect((await suggestRunners.runOne!(mkCtx(db, "suggest"))).unitId).toBe("");
  });
});

describe("suggest 잡 · 종료 요청(⑤)", () => {
  it("suggest 잡은 저장된 노트로 제안만 — 호출 1회·doneB", async () => {
    const p = await mkPaper("P");
    await ingestNote(db, p.id, RAW_NOTE, { model: "claude:opus", effort: "cli-default", contextSnapshot: {} }); // suggestVersion null
    const llm = scriptedLlm(reply(RAW_SUGGEST));
    const ctx = mkCtx(db, "suggest", { callLlm: llm.fn });
    expect(await noteRunners.hasWork(ctx)).toBe(0);
    expect(await suggestRunners.hasWork(ctx)).toBe(1);
    const r = await suggestRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "ok", unitId: p.id, counters: { doneB: 1, llmClaude: 1 } });
    expect(llm.calls).toHaveLength(1);
    expect((await noteOf(p.id)).model).toBe("claude:opus"); // suggest는 노트를 다시 쓰지 않는다
    expect(await suggestRunners.hasWork(ctx)).toBe(0);
  });

  it("종료 요청이면 note만 하고 suggest는 suggest 잡에 남긴다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(reply(RAW_NOTE));
    const ctx = mkCtx(db, "note", { callLlm: llm.fn, shouldStop: () => true });
    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "ok", unitId: p.id, counters: { doneA: 1, llmClaude: 1 } });
    expect(llm.calls).toHaveLength(1);
    expect(await suggestRunners.hasWork(ctx)).toBe(1);
  });
});
