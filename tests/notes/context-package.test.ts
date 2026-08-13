import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, myAreas, methods, classifyInbox, tasks, paperTasks, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

describe("context-package", () => {
  it("buildFactPackage: 직계 인용 이웃(양방향)을 제목·연도·방향으로 반환한다", async () => {
    const [a] = await db.insert(papers).values({ title: "A", status: "ready", publicationDate: "2020-01" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", status: "ready", publicationDate: "2022-05" }).returning();
    // B가 A를 인용(citing=B, cited=A — §6b 방향 규약)
    await db.insert(citations).values({ citingId: b.id, citedId: a.id, tier: "load", grade: 1, origin: "local", status: "auto", signals: {} });
    const pkgB = await buildFactPackage(db, b.id);
    expect(pkgB.neighbors).toEqual([{ title: "A", year: "2020-01", relation: "cites" }]);
    const pkgA = await buildFactPackage(db, a.id);
    expect(pkgA.neighbors).toEqual([{ title: "B", year: "2022-05", relation: "cited_by" }]);
  });

  it("buildSystemPackage: Area 전체·거절 피드(해당 논문 note_* rejected)를 담는다", async () => {
    await db.insert(myAreas).values({ slug: "lm", name: "NLP·LLM", hue: "#6f9dff" });
    // merged Area는 Pass B 후보에서 제외 — 병합돼 사라진 Area 제안 차단(Task 4 자가 리뷰 ①)
    await db.insert(myAreas).values({ slug: "old-nlp", name: "구 NLP", hue: "#aaaaaa", status: "merged" });
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_area_suggest", status: "rejected",
      payload: { paperId: p.id, slug: "vision", reason: "오판" },
    });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg.areas).toEqual([{ slug: "lm", name: "NLP·LLM" }]);
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_area_suggest", slug: "vision" }]);
  });

  it("buildSystemPackage: conceptSlugs는 실제 개념 엔티티(methods active)에서 온다 — 동결 wiki_pages 아님", async () => {
    // 실사고(07-24): dedup 원천이 동결·비어있는 wiki_pages(type concept)라 기존 개념도 '신규'로 오제안.
    // 실제 개념 = methods 테이블. active만 담고 pending은 제외(활성 어휘만 대조 대상).
    await db.insert(methods).values({ cwcId: "m1", name: "Multi-latent Attention", slug: "multi-latent-attention-mla" });
    await db.insert(methods).values({ name: "미승인 개념", slug: "pending-concept", origin: "promoted", status: "pending" });
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg.conceptSlugs).toContain("multi-latent-attention-mla");
    expect(pkg.conceptSlugs).not.toContain("pending-concept");
  });

  // 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6) — 어휘는 active만(merged는 죽은 slug — 개념 conceptSlugs의
  // pending 제외와 같은 "활성 어휘만 대조" 원칙), name도 싣는다(노트의 원 표기 "AIME 2024"를 slug로 접는 재료).
  it("buildSystemPackage: benchmarks는 active 벤치마크 slug·name, linkedBenchmarkSlugs는 이 논문의 연결", async () => {
    await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" });
    await db.insert(benchmarks).values({ name: "Old Bench", slug: "old-bench", origin: "cwc", status: "merged" });
    const [linked] = await db.insert(benchmarks).values({ name: "GSM8K", slug: "gsm8k", origin: "cwc" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: linked.id, source: "cwc" });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg.benchmarks).toEqual(
      expect.arrayContaining([{ slug: "aime-2024", name: "AIME 2024" }, { slug: "gsm8k", name: "GSM8K" }]),
    );
    expect(pkg.benchmarks.map((b) => b.slug)).not.toContain("old-bench"); // merged 제외
    expect(pkg.linkedBenchmarkSlugs).toEqual(["gsm8k"]);
  });

  it("buildSystemPackage: linkedTaskSlugs·linkedConceptSlugs는 이 논문에 이미 연결된 task/concept(재제안 금지용)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "T Linked", slug: "t-linked" }).returning();
    const [m] = await db.insert(methods).values({ name: "C Linked", slug: "c-linked" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id });
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg.linkedTaskSlugs).toEqual(["t-linked"]);
    expect(pkg.linkedConceptSlugs).toEqual(["c-linked"]);
  });
});
