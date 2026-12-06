/**
 * note·suggest 잡 러너 — 구 drain-notes 논문 1편 몸통의 이사처. 핀하는 것:
 *   ① hasWork = 큐 대기 수 · runOne = 1편(note는 suggest를 이어 붙인다 — 유일한 진짜 의존)
 *   ② provenance = **실제 답한** 공급자·모델(폴백이면 보조 쪽 — 설계 §1 오류 해소)
 *   ③ 한도 → blocked(공급자·재설정 시각) · 억제하지 않는다
 *   ④ 일반 실패 → failed + 억제(hasWork에서 빠짐) · manual은 억제를 건너 다시 시도
 *   ⑤ 종료 요청이면 note만 하고 suggest는 suggest 잡에 남긴다
 *   ⑥ 호출은 종류로 부른다 — note 단위는 note 다음 suggest(이어 붙인 연결 제안은 연결 제안 종류의 칸), suggest 단위는 suggest 하나
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";
import { ingestNote } from "@/notes/ingest-note";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { kindCallsTotal } from "@/jobs/kind-tally";
import { llmCallsOf } from "@/jobs/run-record";
import { noteRunners, suggestRunners } from "@/jobs/runners/note";
import { clearUnitCooldowns, unitCooldown } from "@/jobs/runners/cooldown";
import { escalating, mkCtx, noUsage, reply, scriptedLlm } from "./ctx-fixture";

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
/** 종류별 기록(호출 종류 설계 §6)의 한 칸 — 단위 하나가 그 종류를 물었으니 units 1. */
const tally = (over: Partial<Record<"calls" | "escalated" | "fallbacks" | "units" | "unitsFailed" | "unreadable", number>> & { byModel?: Record<string, number> } = {}) =>
  ({ calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage(), ...over });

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
    expect(llm.kindsCalled).toEqual(["note", "suggest"]); // 한 단위가 부른 종류 — 이어 붙인 제안은 연결 제안 종류다
    // 종류별 기록 — 한 단위가 두 종류를 물었다: 종류마다 호출 1 · 단위 1(설계 §6)
    expect(r.kinds).toEqual({ note: tally({ calls: 1, byModel: { "claude:sonnet": 1 } }), suggest: tally({ calls: 1, byModel: { "claude:sonnet": 1 } }) });
    expect(kindCallsTotal(r.kinds)).toBe(llmCallsOf(r.counters));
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
    expect(r.kinds).toEqual({
      note: tally({ calls: 1, byModel: { "codex:gpt-x": 1 }, fallbacks: 1 }), suggest: tally({ calls: 1, byModel: { "codex:gpt-x": 1 }, fallbacks: 1 }),
    });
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
    expect(r.kinds).toEqual({ note: tally() }); // 막힌 호출은 안 세고(답이 없었다) 그 종류를 물은 단위는 센다 · 한도는 실패가 아니다
    expect(await noteOf(p.id)).toBeUndefined();
    expect(await noteRunners.hasWork(ctx)).toBe(1); // 한도는 논문 탓이 아니다
  });
});

// 판정 뒤 정지가 바뀐 경합 — 종류의 공급자가 이미 정지 중이라 호출기가 부르지 않고 막았다(kind-caller.ts ProviderPausedError). 한도가 아니라서 blocked로 받되 공급자·재설정 시각 칸 없이
// blocker로 말한다(데몬이 정지를 다시 쓰지 않는다) — 단위 억제는 한도와 같이 없다.
describe("note 잡 — 이미 정지 중이라 부르지 않은 막힘", () => {
  it("blocked · blocker paused · 공급자·재설정 시각 없음 · 노트 없음 · 억제하지 않는다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(() => { throw new ProviderPausedError("claude", new Date("2026-09-23T05:00:00Z"), "정리 노트 쓰기 — 쓸 공급자가 정지 중이다(claude ~… · 폴백 없음)"); });
    const ctx = mkCtx(db, "note", { callLlm: llm.fn });
    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: p.id, blocker: "paused", error: expect.stringContaining("쓸 공급자가 정지 중이다") });
    expect(r.kinds).toEqual({ note: tally() }); // 안 부른 막힘 — 호출 0 · 단위 1 · 실패 0
    expect(r).not.toHaveProperty("provider");
    expect(r).not.toHaveProperty("resetAt");
    expect(await noteOf(p.id)).toBeUndefined();
    expect(await noteRunners.hasWork(ctx)).toBe(1);
    expect(unitCooldown("note").activeIds(new Date())).toEqual([]);
  });
});

describe("note 잡 — 일반 실패(④)", () => {
  it("failed + 억제 → hasWork 0·다음 runOne은 빈손 · manual이면 억제를 건너 다시 시도", async () => {
    const p = await mkPaper("P");
    const bad = scriptedLlm(reply("JSON 아님"));
    const r1 = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: bad.fn }));
    expect(r1).toMatchObject({ status: "failed", unitId: p.id, counters: { failed: 1, llmClaude: 1 } });
    // 답은 왔고 못 읽어 실패 — 단위의 실패와 못 읽은 답이 둘 다 선다(제안은 묻지 않았다)
    expect(r1.kinds).toEqual({ note: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, unitsFailed: 1, unreadable: 1 }) });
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
    // 실패는 단위가 실패했을 때 돌던 종류에만 센다 — 노트는 저장됐으니 노트 종류는 단위 1 · 실패 0이고, 이어 붙인 연결 제안만 실패 1 · 못 읽은 답 1이다(단위 억제 책이 말하는 것과 같다)
    expect(r.kinds).toEqual({
      note: tally({ calls: 1, byModel: { "claude:sonnet": 1 } }),
      suggest: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, unitsFailed: 1, unreadable: 1 }),
    });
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
    expect(llm.kindsCalled).toEqual(["suggest"]);
    expect(r.kinds).toEqual({ suggest: tally({ calls: 1, byModel: { "claude:sonnet": 1 } }) }); // suggest 잡 단위는 연결 제안 하나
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

// 어려우면 큰 모델로 다시(2026-11-26 — reports/llm-policy: 빠른 모델로 돌리는 잡은 못 읽은 답·언어 섞임을 그 자리에서 큰 모델로).
describe("note·suggest 잡 — 어려우면 큰 모델로 다시", () => {
  const fast = (text: string) => reply(text, { provider: "codex", model: "gpt-6.2-sol" });
  const strong = (text: string) => reply(text, { provider: "codex", model: "gpt-6.2-astra" });
  const JAPANESE_NOTE = JSON.stringify({
    summary: { md: "この論文はスケーリング則を実証したものであり、モデルの規模とデータの量の関係を調べている。", anchors: [] },
    sections: { background: { md: "これはスケーリング則についての研究であり、大規模な言語モデルの性能を予測するためのものである。", anchors: [], status: "ok" } },
    signals: { concepts: [], methods: [], problems: [] },
  });

  it("노트 답을 못 읽으면 같은 프롬프트를 큰 모델로 · 큰 모델의 답을 저장하고 그 모델로 적는다 · llmEscalated 1", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(fast("노트를 쓰지 못했습니다."), strong(RAW_NOTE), fast(RAW_SUGGEST));
    const ctx = mkCtx(db, "note", { callLlm: llm.fn, callPolicies: escalating("note", "suggest") });
    const r = await noteRunners.runOne!(ctx);
    expect(llm.calls.map((c) => c.strong ?? false)).toEqual([false, true, false]);
    expect(llm.calls[1].prompt).toBe(llm.calls[0].prompt);
    expect(r).toMatchObject({ status: "ok", counters: { doneA: 1, llmCodex: 3, llmEscalated: 1 } });
    // 큰 모델로 다시 물은 호출은 그 종류(노트)의 칸에 센다 — 연결 제안 종류는 그대로 한 번
    expect(r.kinds).toEqual({
      note: tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1 }),
      suggest: tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 } }),
    });
    expect(kindCallsTotal(r.kinds)).toBe(llmCallsOf(r.counters));
    expect((await noteOf(p.id)).model).toBe("codex:gpt-6.2-astra");
    expect(ctx.logs.some((l) => l.startsWith("큰 모델로 다시 정리 노트: P"))).toBe(true);
  });

  it("노트 답이 한국어가 아니면(언어 검사) 큰 모델로 · 큰 모델도 못 쓰면 종전처럼 실패(저장 안 함)", async () => {
    const p = await mkPaper("P");
    const ok = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: scriptedLlm(fast(JAPANESE_NOTE), strong(RAW_NOTE), fast(RAW_SUGGEST)).fn, callPolicies: escalating("note", "suggest") }));
    expect(ok).toMatchObject({ status: "ok", counters: { llmEscalated: 1 } });
    expect((await noteOf(p.id)).model).toBe("codex:gpt-6.2-astra");

    const q = await mkPaper("Q");
    const twice = scriptedLlm(fast(JAPANESE_NOTE), strong(JAPANESE_NOTE));
    const bad = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: twice.fn, callPolicies: escalating("note", "suggest") }));
    expect(twice.calls).toHaveLength(2);
    expect(bad).toMatchObject({ status: "failed", counters: { failed: 1, llmEscalated: 1 } });
    expect(bad.error).toContain("한국어가 아니다");
    // 실패한 단위지만 못 읽은 답은 아니다 — 파서는 읽었고 언어 문턱이 저장을 막았다(unreadable은 파서가 못 읽은 답만)
    expect(bad.kinds).toEqual({ note: tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, unitsFailed: 1 }) });
    expect(await noteOf(q.id)).toBeUndefined();
  });

  it("연결 제안 답을 못 읽으면 큰 모델로 — suggest 잡과 note 잡의 이어 붙인 제안 둘 다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(fast(RAW_NOTE), fast("제안 없음"), strong(RAW_SUGGEST));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn, callPolicies: escalating("note", "suggest") }));
    expect(llm.calls.map((c) => c.strong ?? false)).toEqual([false, false, true]);
    expect(r).toMatchObject({ status: "ok", counters: { doneA: 1, llmEscalated: 1 } });
    // 큰 모델로 다시 물어 읽혔다 — 최종 답이 읽혔으니 못 읽은 답이 아니다
    expect(r.kinds).toEqual({
      note: tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 } }),
      suggest: tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1 }),
    });
    expect((await noteOf(p.id)).suggestVersion).toBe(SUGGEST_PROMPT_VERSION);

    const q = await mkPaper("Q");
    await ingestNote(db, q.id, RAW_NOTE, { model: "codex:gpt-6.2-sol", effort: "cli-default", contextSnapshot: {} }); // suggestVersion null
    const s = scriptedLlm(fast("제안 없음"), strong(RAW_SUGGEST));
    const rs = await suggestRunners.runOne!(mkCtx(db, "suggest", { callLlm: s.fn, callPolicies: escalating("suggest") }));
    expect(s.calls.map((c) => c.strong ?? false)).toEqual([false, true]);
    expect(rs).toMatchObject({ status: "ok", counters: { doneB: 1, llmEscalated: 1 } });
  });

  it("다시 물을 칸이 없으면 못 읽은 답은 종전처럼 실패 — 한 번만 묻는다", async () => {
    await mkPaper("P");
    const llm = scriptedLlm(reply("노트를 쓰지 못했습니다."));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn }));
    expect(llm.calls).toHaveLength(1);
    expect(r).toMatchObject({ status: "failed" });
    expect(r.counters).not.toHaveProperty("llmEscalated");
    expect(r.kinds).toEqual({ note: tally({ calls: 1, byModel: { "claude:sonnet": 1 }, unitsFailed: 1, unreadable: 1 }) }); // 다시 물을 칸이 없으니 첫 답이 최종 답이다
  });

  it("큰 모델로 다시 물어도 못 읽으면 못 읽은 답은 한 번이다(질문 하나의 최종 답) · 단위도 실패 — 호출은 둘 다 센다", async () => {
    await mkPaper("P");
    const llm = scriptedLlm(fast("노트를 쓰지 못했습니다."), strong("그래도 못 씁니다."));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn, callPolicies: escalating("note", "suggest") }));
    expect(llm.calls.map((c) => c.strong ?? false)).toEqual([false, true]);
    expect(r).toMatchObject({ status: "failed", counters: { failed: 1, llmEscalated: 1 } });
    expect(r.kinds).toEqual({
      note: tally({ calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, unitsFailed: 1, unreadable: 1 }),
    });
  });

  it("다시 묻기는 그 호출의 종류가 정한다 — 이어 붙인 연결 제안은 정리 노트 칸이 아니라 연결 제안 칸의 다시 물을 칸을 본다", async () => {
    // 노트 종류에만 켜져 있으면 이어 붙인 제안 답이 안 읽혀도 다시 묻지 않는다(제안 종류는 꺼져 있다)
    await mkPaper("P");
    const llm = scriptedLlm(fast(RAW_NOTE), fast("제안 없음"));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn, callPolicies: escalating("note") }));
    expect(llm.calls.map((c) => c.strong ?? false)).toEqual([false, false]);
    expect(r).toMatchObject({ status: "failed", counters: { doneA: 1, failed: 1 } });
    expect(r.counters).not.toHaveProperty("llmEscalated");
    // 연결 제안 종류는 다시 물을 칸이 없어 첫 답이 최종 답이다 — 실패 · 못 읽은 답은 연결 제안에만(노트 단계는 끝났다)
    expect(r.kinds).toEqual({
      note: tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 } }),
      suggest: tally({ calls: 1, byModel: { "codex:gpt-6.2-sol": 1 }, unitsFailed: 1, unreadable: 1 }),
    });
  });

  it("반대로 연결 제안 종류에만 켜져 있으면 노트 답이 안 읽혀도 다시 묻지 않는다", async () => {
    await mkPaper("P");
    const llm = scriptedLlm(fast("노트를 쓰지 못했습니다."));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn, callPolicies: escalating("suggest") }));
    expect(llm.calls.map((c) => c.strong ?? false)).toEqual([false]);
    expect(r).toMatchObject({ status: "failed" });
  });
});
