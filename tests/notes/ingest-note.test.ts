import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, classifyInbox, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import { eq } from "drizzle-orm";
import { ingestPassA, ingestPassB, sourceHashOf } from "@/notes/ingest-note";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

const RAW_A = JSON.stringify({
  summary: { md: "scaling law를 실증한 논문.", anchors: [{ quote: "scaling laws" }] },
  sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
  signals: { concepts: ["scaling law"], methods: [], problems: [] },
});

describe("ingest-note", () => {
  it("ingestPassA: 파스→앵커 검증→upsert, 재실행 시 교체(중복 행 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", contextSnapshot: { areaSlugs: ["lm"] } });
    await ingestPassA(db, p.id, RAW_A, { model: "opus", contextSnapshot: { areaSlugs: ["lm"] } });
    const rows = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(rows).toHaveLength(1);
    const secs = rows[0].sections as Record<string, { anchors: Array<{ verified: boolean }> }>;
    const bg = secs.background;
    expect(bg.anchors[0].verified).toBe(true); // fullText 실존 → verified
    expect(rows[0].sourceHash).toBe(sourceHashOf("we study scaling laws."));
    // h1-4 A: summary는 sections._summary 특수 키로 저장(마이그레이션 회피), 앵커도 검증된다.
    const summary = secs._summary as unknown as { md: string; anchors: Array<{ verified: boolean }> };
    expect(summary.md).toBe("scaling law를 실증한 논문.");
    expect(summary.anchors[0].verified).toBe(true);
  });

  it("ingestPassA: summary 없는 출력도 sections._summary 빈값으로 안전 저장(구 노트 하위호환)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    const rawNoSummary = JSON.stringify({ sections: { background: { md: "본문.", anchors: [], status: "ok" } }, signals: {} });
    await ingestPassA(db, p.id, rawNoSummary, { model: "opus", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    const summary = (row.sections as Record<string, unknown>)._summary as { md: string; anchors: unknown[] };
    expect(summary).toEqual({ md: "", anchors: [] });
  });

  it("ingestPassB: 제안을 인박스에 적립하고, rejected 동일 제안은 재상정 가드로 스킵", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({ kind: "note_area_suggest", status: "rejected", payload: { paperId: p.id, slug: "vision" } });
    const raw = JSON.stringify({
      areaSuggest: { slug: "vision", reason: "재상정 시도", quotes: ["x"] }, // 거절된 것 — 스킵돼야
      taskLinks: [{ slug: "language-modelling", reason: "LM task", quotes: ["language model"] }],
      conceptLinks: [],
    });
    const n = await ingestPassB(db, p.id, raw);
    expect(n).toBe(1); // taskLink 1건만 적립
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
    expect(pend[0].kind).toBe("note_task_link");
    expect((pend[0].payload as { paperId: string }).paperId).toBe(p.id);
  });

  it("ingestPassB: 같은 출력 안에 동일 (kind,slug)가 반복돼도 1건만 적립한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [
        { slug: "language-modelling", reason: "r1", quotes: ["q1"] },
        { slug: "language-modelling", reason: "r2", quotes: ["q2"] }, // 배치 내 중복 — LLM 출력 불신
      ],
      conceptLinks: [],
    });
    const n = await ingestPassB(db, p.id, raw);
    expect(n).toBe(1);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });

  it("ingestPassB: 이미 연결된 task/concept은 재제안하지 않고 신규만 적립한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "T Linked", slug: "t-linked" }).returning();
    const [m] = await db.insert(methods).values({ name: "C Linked", slug: "c-linked" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id });
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [
        { slug: "t-linked", reason: "이미 링크된 task", quotes: ["x"], isNew: false },
        { slug: "t-new", reason: "새 task", quotes: ["y"], isNew: false },
      ],
      conceptLinks: [
        { slug: "c-linked", reason: "이미 링크된 concept", quotes: ["x"], isNew: false },
        { slug: "c-new", reason: "새 concept", quotes: ["y"], isNew: true },
      ],
    });
    const n = await ingestPassB(db, p.id, raw);
    expect(n).toBe(2); // t-new, c-new만
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(2);
    const bySlug = (slug: string) => pend.find((r) => (r.payload as { slug: string }).slug === slug);
    expect(bySlug("t-linked")).toBeUndefined();
    expect(bySlug("c-linked")).toBeUndefined();
    const tNew = bySlug("t-new");
    expect(tNew?.kind).toBe("note_task_link");
    const cNew = bySlug("c-new");
    expect(cNew?.kind).toBe("note_concept_link");
    expect((cNew?.payload as { isNew: boolean }).isNew).toBe(true); // 신규 개념은 생존
  });

  it("ingestPassB: 같은 pending 제안이 이미 있으면 중복 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({ areaSuggest: { slug: "lm", reason: "r", quotes: ["q"] }, taskLinks: [], conceptLinks: [] });
    await ingestPassB(db, p.id, raw);
    await ingestPassB(db, p.id, raw);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });

  it("ingestPassA: 재생성 시 updatedAt이 createdAt 이후(이상)로 갱신된다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", contextSnapshot: {} });
    const [n1] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    await ingestPassA(db, p.id, RAW_A, { model: "opus2", contextSnapshot: {} }); // 재생성
    const [n2] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(n2.updatedAt.getTime()).toBeGreaterThanOrEqual(n1.createdAt.getTime());
    expect(n2.updatedAt.getTime()).toBeGreaterThan(n1.updatedAt.getTime());
    expect(n2.model).toBe("opus2");
  });
});
