/**
 * 관측 일지 파생(2026-10-21 스펙) — 세션 종류 5 · 첫 포착만 별 · 대화 세션 경계(surface + 30분 간격, topic은 키가 아님 — 2026-10-23)
 * · 다시 본 별(같은 논문 두 대화 / 시드 재포착 / 되돌린 포착 제외) · 실 두 종류(cite·revisit) · 미해결 포착(그 행의 세션에) · 보류 논문 제외
 * · 추천 묶음 측정. PGlite(실DB 0), 시각은 UTC(vitest TZ).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { citations, entityVisits, paperCaptures, papers, recommendationBatches, recommendations } from "@/db/schema";
import { loadJournal, SESSION_GAP_MS, type Journal } from "@/journal/sessions";
import type { EntryVia } from "@/db/schema";
import { seedMinimalNote } from "../helpers/db";

const D = (day: number, h = 9, m = 0) => new Date(Date.UTC(2026, 9, day, h, m, 0)); // 2026-10-<day> h:m
/** 대화 세션 id — surface(없으면 none) + 세션 첫 행 시각. */
const K = (at: Date, surface = "none") => `chat:${surface}:${at.toISOString()}`;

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
  it("종류 5 — 시드 한 덩어리 · 대화 · 추천 묶음 · 직접 추가(같은 날) · 빈틈, 오래된 순", async () => {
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
    expect(byId(j, K(D(5)))).toMatchObject({ why: "MoE 라우팅을 묻다가", topics: ["MoE"], revisits: [], unresolved: 0, batch: null });
    expect(byId(j, K(D(5))).papers[0]).toMatchObject({ noteReady: true, visited: true });
    expect(j.sessions[0].topics).toEqual([]); // 대화 세션이 아니면 topic 목록은 비어 있다
    // 추천 묶음 측정(스펙 §D) — 수집 n / 묶음 크기
    expect(j.sessions[2].batch).toEqual({ collected: 1, size: 5 });
    expect(j.totals).toEqual({ stars: 7, revisitedStars: 0, revisits: 0, unresolved: 0, outside: 0 });
  });

  it("topic 없는 포착 — 이름은 세션의 가장 이른 이유 앞 24자", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", "chat_capture", D(5, 9, 20));
    const b = await paper(db, "B", "chat_capture", D(5));
    await capture(db, a, D(5, 9, 20), null, "두 번째 이유");
    await capture(db, b, D(5), null, "세션 정리와 비서 프레임워크 설계를 이야기하다가 나온 논문");
    const j = await loadJournal(db);
    expect(j.sessions).toHaveLength(1);
    expect(j.sessions[0]).toMatchObject({ id: K(D(5)), kind: "chat", label: "세션 정리와 비서 프레임워크 설계를 이야기하…", why: "세션 정리와 비서 프레임워크 설계를 이야기하다가 나온 논문", topics: [] });
    expect(j.sessions[0].papers.map((p) => p.title)).toEqual(["B", "A"]);
  });
});

describe("loadJournal — 대화 세션 경계(surface + 시간 간격)", () => {
  it("topic이 달라도 30분 안이면 한 세션 — 이름은 첫 topic, topic 목록은 들어온 순(중복 없이)", async () => {
    const db = await createTestDb();
    const w = await paper(db, "WatchHand", "chat_capture", D(22, 1));
    const h = await paper(db, "HandTrack", "chat_capture", D(22, 1, 9));
    await capture(db, w, D(22, 1), "WatchHand 검토", "워치 손 추적을 묻다가");
    await capture(db, w, D(22, 1, 4), "워치 센싱", "다시");
    await capture(db, h, D(22, 1, 9), "손 추적 비교", "비교 근거로");
    await capture(db, w, D(22, 1, 13), "워치 센싱", "또");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.label, s.papers.map((p) => p.title), s.revisits.length])).toEqual([
      [K(D(22, 1)), "WatchHand 검토", ["WatchHand", "HandTrack"], 0],
    ]);
    expect(j.sessions[0].topics).toEqual(["WatchHand 검토", "워치 센싱", "손 추적 비교"]);
    expect(j.sessions[0].why).toBe("워치 손 추적을 묻다가");
  });

  it("앞 행과 30분 넘게 떨어지면 새 세션 — 간격은 세션 첫 행이 아니라 바로 앞 행에서 잰다(정확히 30분은 이어짐) · 자정을 넘겨도 간격만 본다", async () => {
    expect(SESSION_GAP_MS).toBe(30 * 60_000);
    const db = await createTestDb();
    const a = await paper(db, "A", "chat_capture", D(5));
    const b = await paper(db, "B", "chat_capture", D(5, 9, 31));
    const c = await paper(db, "C", "chat_capture", D(5, 10, 1));
    const d = await paper(db, "D", "chat_capture", D(5, 23, 50));
    const e = await paper(db, "E", "chat_capture", D(6, 0, 10));
    await capture(db, a, D(5), "Q", "첫 대화");
    await capture(db, b, D(5, 9, 31), "Q", "31분 뒤 — 새 대화");
    await capture(db, c, D(5, 10, 1), "Q2", "앞 행과 정확히 30분 — 이어짐");
    await capture(db, d, D(5, 23, 50), "밤", "자정 직전");
    await capture(db, e, D(6, 0, 10), "새벽", "자정 넘어 20분 — 같은 대화");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.papers.map((p) => p.title)])).toEqual([
      [K(D(5)), ["A"]],
      [K(D(5, 9, 31)), ["B", "C"]],
      [K(D(5, 23, 50)), ["D", "E"]],
    ]);
  });

  it("surface가 다르면 같은 시각이라도 다른 세션 — surface 없음(none)도 하나의 갈래", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", "chat_capture", D(5));
    const b = await paper(db, "B", "chat_capture", D(5));
    const c = await paper(db, "C", "chat_capture", D(5));
    await capture(db, a, D(5), "Q", "코드에서", { surface: "code" });
    await capture(db, b, D(5, 9, 1), "Q", "앱에서", { surface: "app" });
    await capture(db, c, D(5, 9, 2), "Q", "모름");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.papers.map((p) => p.title)])).toEqual([
      [K(D(5), "code"), ["A"]],
      [K(D(5, 9, 1), "app"), ["B"]],
      [K(D(5, 9, 2)), ["C"]],
    ]);
  });
});

describe("loadJournal — 다시 본 별", () => {
  it("같은 논문을 두 대화가 — 첫 포착 세션에만 별, 두 번째 세션엔 revisit(별 수에 안 든다) + revisit 실 · 같은 세션 안 재포착은 topic이 달라도 재관측 아님", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P", "chat_capture", D(5));
    await capture(db, p, D(5), "MoE", "처음");
    await capture(db, p, D(5, 9, 20), "MoE 라우팅", "같은 대화 안의 반복(topic만 다름) — 재관측 아님");
    await capture(db, p, D(12), "라우팅", "다른 대화가 다시");
    await capture(db, p, D(12, 9, 10), "라우팅 비교", "그 대화에서 또 — 한 번만 센다");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.papers.length, s.revisits.length])).toEqual([
      [K(D(5)), 1, 0],
      [K(D(12)), 0, 1],
    ]);
    expect(byId(j, K(D(12))).revisits[0]).toMatchObject({ paperId: p, fromSessionId: K(D(5)), title: "P", at: D(12) });
    expect(j.threads).toEqual([{ from: K(D(5)), to: K(D(12)), kind: "revisit", n: 1 }]);
    expect(j.totals).toMatchObject({ stars: 1, revisitedStars: 1, revisits: 1 });
  });

  it("시드 논문을 대화에서 다시 다룸 — from = 초기 성도 · 되돌린 포착은 제외", async () => {
    const db = await createTestDb();
    const s1 = await paper(db, "S1", "seed", D(1));
    const s2 = await paper(db, "S2", "seed", D(1));
    await capture(db, s1, D(10), "트랜스포머", "시드 논문을 다시");
    await capture(db, s2, D(10, 9, 10), "트랜스포머", "되돌림", { undoneAt: D(10, 11) });
    await capture(db, s2, D(11), "되돌린 질문", "이 세션은 서지 않는다", { undoneAt: D(11, 10) });
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => s.id)).toEqual(["seed", K(D(10))]);
    expect(byId(j, K(D(10))).revisits.map((v) => [v.paperId, v.fromSessionId])).toEqual([[s1, "seed"]]);
    expect(j.threads).toEqual([{ from: "seed", to: K(D(10)), kind: "revisit", n: 1 }]);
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
    await capture(db, off, D(5, 9, 1), "Q", "내린 별");
    await capture(db, off, D(14), "다른 질문", "내린 별을 다시 — 세지 않는다");
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.papers.map((p) => p.title), s.revisits.length])).toEqual([[K(D(5)), ["K"], 0]]);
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
    await capture(db, c2, D(5, 9, 5), "Q", "질문");
    await db.insert(citations).values([
      { citingId: c1, citedId: s1, origin: "s2", status: "auto" },
      { citingId: c2, citedId: s1, origin: "s2", status: "approved" },
      { citingId: c2, citedId: s2, origin: "s2", status: "pending" }, // 미확정
      { citingId: s1, citedId: c1, origin: "s2", status: "auto" }, // 앞 세션이 나중 세션을 — 실 아님
      { citingId: s2, citedId: s1, origin: "s2", status: "auto" }, // 같은 세션
    ]);
    await capture(db, s2, D(5, 9, 10), "Q", "시드를 같은 질문에서 다시");
    const j = await loadJournal(db);
    expect(j.threads).toEqual([
      { from: "seed", to: K(D(5)), kind: "cite", n: 2 },
      { from: "seed", to: K(D(5)), kind: "revisit", n: 1 },
    ]);
  });

  it("미해결 포착 — 그 행이 속한 대화 세션에 unresolved(같은 ref는 한 번) · 별 없는 대화도 미해결만으로 선다 · 되돌림 제외 · 따로 모이는 세션 없음", async () => {
    const db = await createTestDb();
    const c = await paper(db, "C", "chat_capture", D(5));
    await capture(db, c, D(5), "Q", "질문");
    await capture(db, null, D(5, 9, 10), "다른 topic", "못 얻음", { refRaw: "Some Title" });
    await capture(db, null, D(5, 9, 20), "Q", "못 얻음 다시", { refRaw: "Some Title" });
    await capture(db, null, D(8), "외딴 질문", "아무 논문도 못 얻음", { refRaw: "Other" });
    await capture(db, null, D(8, 9, 5), null, "같은 대화의 둘째", { refRaw: "10.1000/xyz" });
    await capture(db, null, D(9), "무시함", "무시", { refRaw: "Ignored", undoneAt: D(9, 10) });
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.kind, s.label, s.papers.length, s.unresolved])).toEqual([
      [K(D(5)), "chat", "Q", 1, 1],
      [K(D(8)), "chat", "외딴 질문", 0, 2],
    ]);
    expect(j.sessions.some((s) => s.id.endsWith(":unfound"))).toBe(false);
    expect(j.totals.unresolved).toBe(3);
  });

  it("서재 밖 논문(2026-11-24 — S2가 알아봤는데 arXiv 판 없음, s2_record)은 못 찾은 별이 아니라 outside로 센다 · 같은 논문(S2 id)은 한 번(DOI·제목 ref 둘이어도) · 세션 경계는 그대로", async () => {
    const db = await createTestDb();
    const record = { s2Id: "S-ACM", title: "Sketchpad", year: 1963, venue: "AFIPS", doi: "10.1145/1461551.1461591", openPdfUrl: null };
    await capture(db, null, D(5), "HCI", "역사적 근거", { refRaw: "10.1145/1461551.1461591", s2CheckedAt: D(5), s2Record: record });
    await capture(db, null, D(5, 9, 10), null, "같은 대화에서 다시", { refRaw: "10.1145/1461551.1461591", s2CheckedAt: D(5), s2Record: record });
    await capture(db, null, D(5, 9, 15), null, "같은 논문을 제목으로", { refRaw: "Sketchpad: A Man-Machine Graphical Communication System", s2CheckedAt: D(5), s2Record: record });
    await capture(db, null, D(5, 9, 20), null, "S2도 모름", { refRaw: "Unknown Title", s2CheckedAt: D(5, 9, 20) });
    await capture(db, null, D(8), "외딴 질문", "서재 밖만", { refRaw: "Other Venue Paper", s2CheckedAt: D(8), s2Record: { ...record, s2Id: "S-2", title: "Other" } });
    const j = await loadJournal(db);
    expect(j.sessions.map((s) => [s.id, s.label, s.unresolved, s.outside])).toEqual([
      [K(D(5)), "HCI", 1, 1],
      [K(D(8)), "외딴 질문", 0, 1],
    ]);
    expect(j.totals).toMatchObject({ unresolved: 1, outside: 2 });
  });
});
