import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, methods, classifyInbox, tasks, paperTasks, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";
import { NOTE_INBOX_KINDS } from "@/notes/note-channels";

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

  it("buildSystemPackage: 거절 피드(해당 논문 note_* rejected)를 담고, 분야 층은 싣지 않는다(T6 §5 — 앵커 주입은 앵커 묶음 A11 이월)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "rejected",
      payload: { paperId: p.id, slug: "vision", reason: "오판" },
    });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg).not.toHaveProperty("areas");
    expect(pkg).not.toHaveProperty("anchors");
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_task_link", slug: "vision" }]);
  });

  it("NOTE_INBOX_KINDS는 classify_inbox.kind enum과 정확히 같다(앵커 묶음 — 0053이 구 5종 행을 지우고 T9가 enum을 좁혔다)", () => {
    expect([...NOTE_INBOX_KINDS]).toEqual([...classifyInbox.kind.enumValues]);
  });

  // 수정 라운드 1 (m3) — 논문 필터가 limit **앞**(SQL)에 있어야 한다. 구 코드는 전 논문 rejected
  // 50행을 뜬 뒤 JS로 걸렀는데, 개념 층 §2.1의 자동 거절(논문 이름 갈래)이 논문마다 rejected 행을
  // 쌓는 순간 그 창이 남의 논문 거절로 가득 차 이 논문의 거절 기억이 프롬프트에서 사라진다
  // (§5d 2차 방어 무력화 — 같은 제안이 회차마다 재상정된다).
  it("buildSystemPackage: 타 논문 거절이 창(50)을 넘겨도 이 논문의 거절 기억은 남는다", async () => {
    const [mine] = await db.insert(papers).values({ title: "Mine", status: "ready" }).returning();
    const [other] = await db.insert(papers).values({ title: "Other", status: "ready" }).returning();
    // 이 논문의 거절이 **먼저**(가장 오래된 행) — 최신순 50칸이라면 밀려나는 자리다.
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "rejected",
      payload: { paperId: mine.id, slug: "my-rejected-concept", rejectReason: "paper_name" },
    });
    await db.insert(classifyInbox).values(
      Array.from({ length: 60 }, (_, i) => ({
        kind: "note_concept_link" as const, status: "rejected" as const,
        payload: { paperId: other.id, slug: `other-${i}`, rejectReason: "paper_name" },
      })),
    );
    const pkg = await buildSystemPackage(db, mine.id);
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_concept_link", slug: "my-rejected-concept" }]);
  });

  it("buildSystemPackage: slug_taken 거절은 거절 피드에 싣지 않는다 — 죽은 점유자 때문에 못 쓴 이름이지 나쁜 제안이 아니다", async () => {
    const [mine] = await db.insert(papers).values({ title: "Mine", status: "ready" }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "rejected", payload: { paperId: mine.id, slug: "taken-name", rejectReason: "slug_taken" } },
      { kind: "note_concept_link", status: "rejected", payload: { paperId: mine.id, slug: "a-paper-name", rejectReason: "paper_name" } },
    ]);
    const pkg = await buildSystemPackage(db, mine.id);
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_concept_link", slug: "a-paper-name" }]);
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
