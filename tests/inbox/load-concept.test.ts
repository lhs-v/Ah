/**
 * 개념 제안 흐름 로더(src/inbox/load-concept.ts) — 스펙 §2 concept 행.
 *   ① 집합·순서 = listProposals(대기 수와 같은 함수 — 묵은 제안 제외, 최신순)
 *   ② after 해석: 병합 → 흡수처의 **지금** 이름(적립 시점 toName이 아니라) · 개명 → 새 이름 · 분리 → 조각 이름 + 옮겨 갈 수 · 폐기
 *   ③ 영향 논문 수 = 그 개념의 링크 수, 병합은 옮겨 갈 수(흡수처에 이미 있는 논문 제외 — collectMergeEvidence와 같은 규칙)
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import { loadConceptDeck } from "@/inbox/load-concept";
import { collectMergeEvidence } from "@/curate/apply";
import { listProposals } from "@/curate/proposals";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);
async function seedMethod(db: TestDb, slug: string, name: string) {
  const [m] = await db.insert(methods).values({ slug, name }).returning();
  return m;
}

describe("loadConceptDeck", () => {
  it("빈 제안이면 빈 배열", async () => {
    const db = await createTestDb();
    expect(await loadConceptDeck(db)).toEqual([]);
  });

  it("listProposals 순서 그대로 · after 해석 · 영향 논문 수 · 개념 페이지", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values([1, 2, 3, 4].map((i) => ({ title: `P${i}`, status: "ready" as const }))).returning();
    const from = await seedMethod(db, "self-attn", "Self Attn");
    const to = await seedMethod(db, "attention", "Attention");
    const ren = await seedMethod(db, "ropee", "RoPEE");
    const sp = await seedMethod(db, "mixed", "Mixed");
    const gone = await seedMethod(db, "paper-name", "Paper Name");
    await db.insert(paperMethods).values([
      { paperId: ps[0].id, methodId: from.id, source: "note" },
      { paperId: ps[1].id, methodId: from.id, source: "note" },
      { paperId: ps[1].id, methodId: to.id, source: "note" }, // 흡수처에 이미 있다 — 옮겨 갈 수에서 빠진다
      { paperId: ps[0].id, methodId: ren.id, source: "note" },
      { paperId: ps[0].id, methodId: sp.id, source: "note" },
      { paperId: ps[2].id, methodId: sp.id, source: "note" },
      { paperId: ps[3].id, methodId: gone.id, source: "note" },
    ]);
    const [merge] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: to.id, toName: "Old Attention Name" }, evidence: { guard: "user_touched" }, reason: "같은 개념", createdAt: at(14),
    }).returning();
    const [rename] = await db.insert(methodRevisions).values({
      methodId: ren.id, action: "rename", status: "proposed", actor: "llm",
      after: { name: "  RoPE  ", aliases: [] }, evidence: { guard: "cwc_pair" }, reason: "오타", createdAt: at(13),
    }).returning();
    const [split] = await db.insert(methodRevisions).values({
      methodId: sp.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Part A", paperIds: [ps[0].id, ps[3].id] }, { name: "Part B", paperIds: [ps[2].id] }, { name: " ", paperIds: [] }] },
      reason: "두 개념이 섞였다", createdAt: at(12),
    }).returning();
    const [discard] = await db.insert(methodRevisions).values({
      methodId: gone.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "논문 이름이다", createdAt: at(11),
    }).returning();

    const deck = await loadConceptDeck(db);
    expect(deck.map((d) => d.revisionId)).toEqual((await listProposals(db)).map((r) => r.revisionId));
    expect(deck.map((d) => d.revisionId)).toEqual([merge.id, rename.id, split.id, discard.id]);

    const [m, r, s, d] = deck;
    expect(m).toMatchObject({
      methodName: "Self Attn", pageHref: "/concepts/self-attn", action: "merge", guard: "user_touched", reason: "같은 개념",
      after: { kind: "merge", toName: "Attention", toHref: "/concepts/attention" }, // 지금 이름(적립 시점 toName이 아니다)
      paperCount: 2, movedCount: 1,
    });
    // 적용이 evidence.paperIds에 적을 수와 같다.
    expect((await collectMergeEvidence(db, from.id, to.id)).paperIds).toHaveLength(m.movedCount!);
    expect(r).toMatchObject({ action: "rename", guard: "cwc_pair", after: { kind: "rename", name: "RoPE" }, paperCount: 1, movedCount: null });
    expect(s).toMatchObject({
      action: "split", guard: null, paperCount: 2,
      // 이름 빈 조각은 버린다(적용과 같은 parseSplitInto) · 지금 이 개념에 없는 논문(P4)은 옮겨 갈 수에 넣지 않는다
      after: { kind: "split", parts: [{ name: "Part A", paperCount: 1 }, { name: "Part B", paperCount: 1 }] },
    });
    expect(d).toMatchObject({ action: "discard", after: { kind: "discard" }, paperCount: 1, reason: "논문 이름이다" });
    // after jsonb 전문은 싣지 않는다(화면이 쓰는 칸만).
    expect(Object.keys(m)).not.toContain("evidence");
    expect(JSON.stringify(deck)).not.toContain("Old Attention Name");
  });

  it("분리 조각 사이 중복은 적용 순서대로 한 번만 센다(앞 조각이 가져간 논문은 뒤 조각에서 0) — 적용 결과와 같다", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values([{ title: "P1", status: "ready" as const }, { title: "P2", status: "ready" as const }]).returning();
    const m = await seedMethod(db, "mixed", "Mixed");
    await db.insert(paperMethods).values(ps.map((p) => ({ paperId: p.id, methodId: m.id, source: "note" as const })));
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "A", paperIds: [ps[0].id] }, { name: "B", paperIds: [ps[0].id] }] }, reason: "r", createdAt: at(3),
    });
    const [d] = await loadConceptDeck(db);
    expect(d).toMatchObject({ paperCount: 2, after: { kind: "split", parts: [{ name: "A", paperCount: 1 }, { name: "B", paperCount: 0 }] } });
  });

  it("개명 이름이 비면 null(적용은 409 — 카드가 그렇게 적는다)", async () => {
    const db = await createTestDb();
    const b = await seedMethod(db, "b", "B");
    await db.insert(methodRevisions).values({
      methodId: b.id, action: "rename", status: "proposed", actor: "llm", after: { name: "  " }, reason: "r", createdAt: at(2),
    });
    const deck = await loadConceptDeck(db);
    expect(deck[0].after).toEqual({ kind: "rename", name: null });
  });
});
