/**
 * 관측 일지 파생(2026-10-21 스펙) — 세션 종류 5 · 첫 포착만 별 · 다시 본 별(같은 논문 두 질문 / 시드 재포착 / 되돌린 포착 제외)
 * · 실 두 종류(cite·revisit) · 미해결 포착 · 보류 논문 제외 · 추천 묶음 측정. PGlite(실DB 0), 시각은 UTC(vitest TZ).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { citations, entityVisits, paperCaptures, papers, recommendationBatches, recommendations } from "@/db/schema";
import { loadJournal, UNFOUND_SESSION, type Journal } from "@/journal/sessions";
import type { EntryVia } from "@/db/schema";
import { seedMinimalNote } from "../helpers/db";

const D = (day: number, h = 9) => new Date(Date.UTC(2026, 9, day, h, 0, 0)); // 2026-10-<day>

async function paper(db: TestDb, title: string, entryVia: EntryVia | null, createdAt: Date, extra: Partial<typeof papers.$inferInsert> = {}) {
  const [p] = await db.insert(papers).values({ title, entryVia, createdAt, status: "ready", mapStatus: "active", ...extra }).returning();
  return p.id;
}

async function capture(db: TestDb, paperId: string | null, at: Date, topic: string | null, why: string, extra: Partial<typeof paperCaptures.$inferInsert> = {}) {
  await db.insert(paperCaptures).values({ paperId, refRaw: extra.refRaw ?? `ref-${paperId ?? why}`, resolvedBy: paperId ? "arxiv" : "none", why, topic, capturedAt: at, ...extra });
}

async function batch(db: TestDb, at: Date, rows: { paperId?: string; collected?: boolean; actedAt?: Date }[]) {
  const [b] = await db.insert(recommendationBatches).values({ createdAt: at, trigger: "weekly", profile: {} as never, poolSize: 10 }).returning();
  await db.insert(recommendations).values(rows.map((r, i) => ({
    batchId: b.id, position: i, s2Id: `s2-${b.id}-${i}`, title: `rec ${i}`, slot: "exploit" as const, score: 1, components: {} as never, reason: "r",
    action: r.collected ? ("collected" as const) : null, actedAt: r.actedAt ?? null, paperId: r.paperId ?? null,
  })));
  return b.id;
}

const kinds = (j: Journal) => j.sessions.map((s) => `${s.kind}:${s.label}:${s.papers.map((p) => p.title).join(",")}`);
const byId = (j: Journal, id: string) => j.sessions.find((s) => s.id === id)!;

describe("loadJournal — 세션", () => {
  it("종류 5 — 시드 한 덩어리 · 대화(topic·날짜) · 추천 묶음 · 직접 추가(같은 날) · 빈틈, 오래된 순", async () => {
    const db = await createTestDb();
    await paper(db, "S1", "seed", D(1));
    await paper(db, "S2", "seed", D(1, 10));
    const c1 = await paper(db, "C1", "chat_capture", D(5));
    await capture(db, c1, D(5), "MoE", "MoE 라우팅을 묻다가");
    const r1 = await paper(db, "R1", "recommend", D(7, 12));
    await batch(db, D(7), [{ paperId: r1, collected: true, actedAt: D(7, 12) }, {}, {}, {}, {}]);
    await paper(db, "M1", "dock_pdf", D(8), { whyNote: "학회 발표 준비" });
    await paper(db, "M2", "dock_arxiv", D(8, 15));
    await paper(db, "G1", "gap_collect", D(9));
    await seedMinimalNote(db, c1);
    await db.insert(entityVisits).values({ entityKind: "paper", entityId: c1, count: 1, firstVisitedAt: D(6), lastVisitedAt: D(6) });

    const j = await loadJournal(db);
    expect(kinds(j)).toEqual([
      "seed:초기 성도:S1,S2",
      "chat:MoE:C1",
      "recommend:추천 10-07 묶음:R1",
      "manual:학회 발표 준비:M1,M2",
      "gap:빈틈 수집 10-09:G1",
    ]);
    expect(byId(j, "chat:2026-10-05:MoE")).toMatchObject({ why: "MoE 라우팅을 묻다가", revisits: [], unresolved: 0, batch: null });
    expect(byId(j, "chat:2026-10-05:MoE").papers[0]).toMatchObject({ noteReady: true, visited: true });
    // 추천 묶음 측정(스펙 §D) — 수집 n / 묶음 크기
    expect(j.sessions[2].batch).toEqual({ collected: 1, size: 5 });
    expect(j.totals).toEqual({ stars: 7, revisitedStars: 0, revisits: 0, unresolved: 0 });
  });

  it("topic 없는 포착은 같은 날끼리 한 세션 · 이름은 가장 이른 이유 앞 24자", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", "chat_capture", D(5, 10));
    const b = await paper(db, "B", "chat_capture", D(5, 9));
    await capture(db, a, D(5, 10), null, "두 번째 이유");
    await capture(db, b, D(5, 9), null, "세션 정리와 비서 프레임워크 설계를 이야기하다가 나온 논문");
    const j = await loadJournal(db);
    expect(j.sessions).toHaveLength(1);
    expect(j.sessions[0]).toMatchObject({ kind: "chat", label: "세션 정리와 비서 프레임워크 설계를 이야기하…", why: "세션 정리와 비서 프레임워크 설계를 이야기하다가 나온 논문" });
    expect(j.sessions[0].papers.map((p) => p.title)).toEqual(["B", "A"]);
  });
});

describe("loadJournal — 다시 본 별", () => {
  it("같은 논문을 두 질문이 — 첫 포착 세션에만 별, 두 번째 세션엔 revisit(별 수에 안 든다) + revisit 실", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P", "chat_capture", D(5));
    await capture(db, p, D(5), "MoE", "처음");
    await capture(db, p, D(5, 11), "MoE", "같은 세션 안의 반복 — 재관측 아님");
    await capture(db, p, D(12), "라우팅", "다른 질문이 다시");
    await capture(db, p, D(12, 10), "라우팅", "그 질문에서 또 — 한 번만 센다");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.papers.length, s.revisits.length])).toEqual([
      ["chat:2026-10-05:MoE", 1, 0],
      ["chat:2026-10-12:라우팅", 0, 1],
    ]);
    expect(byId(j, "chat:2026-10-12:라우팅").revisits[0]).toMatchObject({ paperId: p, fromSessionId: "chat:2026-10-05:MoE", title: "P", at: D(12) });
    expect(j.threads).toEqual([{ from: "chat:2026-10-05:MoE", to: "chat:2026-10-12:라우팅", kind: "revisit", n: 1 }]);
    expect(j.totals).toMatchObject({ stars: 1, revisitedStars: 1, revisits: 1 });
  });

  it("시드 논문을 대화에서 다시 다룸 — from = 초기 성도 · 되돌린 포착은 제외", async () => {
    const db = await createTestDb();
    const s1 = await paper(db, "S1", "seed", D(1));
    const s2 = await paper(db, "S2", "seed", D(1));
    await capture(db, s1, D(10), "트랜스포머", "시드 논문을 다시");
    await capture(db, s2, D(10, 10), "트랜스포머", "되돌림", { undoneAt: D(10, 11) });
    await capture(db, s2, D(11), "되돌린 질문", "이 세션은 서지 않는다", { undoneAt: D(11, 1) });
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => s.id)).toEqual(["seed", "chat:2026-10-10:트랜스포머"]);
    expect(byId(j, "chat:2026-10-10:트랜스포머").revisits.map((v) => [v.paperId, v.fromSessionId])).toEqual([[s1, "seed"]]);
    expect(j.threads).toEqual([{ from: "seed", to: "chat:2026-10-10:트랜스포머", kind: "revisit", n: 1 }]);
  });

  it("이미 있던 논문을 추천에서 [+ 수집] — 그 묶음 세션의 revisit", async () => {
    const db = await createTestDb();
    const m = await paper(db, "M", "dock_pdf", D(2));
    await batch(db, D(9), [{ paperId: m, collected: true, actedAt: D(9, 10) }, {}]);
    const j = await loadJournal(db);
    const rec = j.sessions.find((s) => s.kind === "recommend")!;
    expect(rec).toMatchObject({ papers: [], batch: { collected: 1, size: 2 } });
    expect(rec.revisits.map((v) => v.fromSessionId)).toEqual(["manual:2026-10-02"]);
  });

  it("보류(shelved) 논문은 별도 다시 본 별도 아니다", async () => {
    const db = await createTestDb();
    const keep = await paper(db, "K", "chat_capture", D(5));
    const off = await paper(db, "OFF", "chat_capture", D(5), { mapStatus: "shelved" });
    await capture(db, keep, D(5), "Q", "남은 별");
    await capture(db, off, D(5, 1), "Q", "내린 별");
    await capture(db, off, D(14), "다른 질문", "내린 별을 다시 — 세지 않는다");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.papers.map((p) => p.title), s.revisits.length])).toEqual([["chat:2026-10-05:Q", ["K"], 0]]);
  });
});

describe("loadJournal — 실 · 미해결", () => {
  it("cite 실 — 나중 세션의 별이 앞 세션의 별을 인용(확정만), 거꾸로·같은 세션·pending은 세지 않는다", async () => {
    const db = await createTestDb();
    const s1 = await paper(db, "S1", "seed", D(1));
    const s2 = await paper(db, "S2", "seed", D(1));
    const c1 = await paper(db, "C1", "chat_capture", D(5));
    const c2 = await paper(db, "C2", "chat_capture", D(5));
    await capture(db, c1, D(5), "Q", "질문");
    await capture(db, c2, D(5, 1), "Q", "질문");
    await db.insert(citations).values([
      { citingId: c1, citedId: s1, origin: "s2", status: "auto" },
      { citingId: c2, citedId: s1, origin: "s2", status: "approved" },
      { citingId: c2, citedId: s2, origin: "s2", status: "pending" }, // 미확정
      { citingId: s1, citedId: c1, origin: "s2", status: "auto" }, // 앞 세션이 나중 세션을 — 실 아님
      { citingId: s2, citedId: s1, origin: "s2", status: "auto" }, // 같은 세션
    ]);
    await capture(db, s2, D(5, 2), "Q", "시드를 같은 질문에서 다시");
    const j = await loadJournal(db);
    expect(j.threads).toEqual([
      { from: "seed", to: "chat:2026-10-05:Q", kind: "cite", n: 2 },
      { from: "seed", to: "chat:2026-10-05:Q", kind: "revisit", n: 1 },
    ]);
  });

  it("미해결 포착 — 같은 topic·날짜 세션에 unresolved(같은 ref는 한 번) · 묶음이 없으면 '못 찾은 별' 세션 하나 · 되돌림 제외", async () => {
    const db = await createTestDb();
    const c = await paper(db, "C", "chat_capture", D(5));
    await capture(db, c, D(5), "Q", "질문");
    await capture(db, null, D(5, 2), "Q", "못 얻음", { refRaw: "Some Title" });
    await capture(db, null, D(5, 3), "Q", "못 얻음 다시", { refRaw: "Some Title" });
    await capture(db, null, D(8), "외딴 질문", "아무 논문도 못 얻음", { refRaw: "Other" });
    await capture(db, null, D(9), "또 외딴", "아무 논문도 못 얻음", { refRaw: "Third" });
    await capture(db, null, D(9, 1), "무시함", "무시", { refRaw: "Ignored", undoneAt: D(9, 2) });
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.kind, s.label, s.papers.length, s.unresolved])).toEqual([
      ["chat:2026-10-05:Q", "chat", "Q", 1, 1],
      [UNFOUND_SESSION, "chat", "못 찾은 별", 0, 2],
    ]);
    expect(j.totals.unresolved).toBe(3);
  });
});
