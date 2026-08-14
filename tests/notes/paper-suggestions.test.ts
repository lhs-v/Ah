import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, classifyInbox, methods } from "@/db/schema";
import { loadPaperSuggestions } from "@/app/papers/[id]/paper-suggestions-data";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

describe("paper-suggestions-data", () => {
  it("loadPaperSuggestions: 이 논문의 note_task_link·note_concept_link만(area_suggest 제외·타 논문 제외) 분리 반환", async () => {
    const [a] = await db.insert(papers).values({ title: "A", status: "ready" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", status: "ready" }).returning();

    // A: task_link, concept_link, area_suggest(제외 대상)
    await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "pending",
      payload: { paperId: a.id, slug: "language-modelling", reason: "LM task", quotes: ["q1"], isNew: false },
    });
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending",
      payload: { paperId: a.id, slug: "attention", reason: "attention concept", quotes: ["q2"], isNew: true },
    });
    await db.insert(classifyInbox).values({
      kind: "note_area_suggest", status: "pending",
      payload: { paperId: a.id, slug: "vision", reason: "area 제안 — 제외돼야", quotes: ["q3"] },
    });

    // B: task_link(A와 분리돼야)
    await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "pending",
      payload: { paperId: b.id, slug: "image-classification", reason: "B의 task", quotes: ["qb"], isNew: false },
    });

    const result = await loadPaperSuggestions(db, a.id);

    expect(result.taskLinks).toHaveLength(1);
    expect(result.conceptLinks).toHaveLength(1);
    expect(result.taskLinks[0]).toMatchObject({
      slug: "language-modelling", reason: "LM task", quotes: ["q1"], isNew: false,
    });
    expect(result.taskLinks[0].id).toBeTruthy();
    expect(result.conceptLinks[0]).toMatchObject({
      slug: "attention", reason: "attention concept", quotes: ["q2"], isNew: true,
    });
    // area_suggest·타 논문(B) 것은 어느 목록에도 없어야
    const allSlugs = [...result.taskLinks, ...result.conceptLinks].map((r) => r.slug);
    expect(allSlugs).not.toContain("vision");
    expect(allSlugs).not.toContain("image-classification");
  });

  it("loadPaperSuggestions: 제안이 없는 논문은 빈 배열 3개를 반환한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const result = await loadPaperSuggestions(db, p.id);
    expect(result.taskLinks).toEqual([]);
    expect(result.conceptLinks).toEqual([]);
    expect(result.benchmarkLinks).toEqual([]);
  });

  // 벤치마크 플랜 Task 6 Step 1c(Task 4 리뷰 구멍): kind 2종 하드코드라 벤치마크 카드가 전역
  // /inbox에만 뜨고 해당 논문 허브 "제안" 탭엔 안 떴다 — note_benchmark_link도 같은 스코프로 싣는다.
  it("loadPaperSuggestions: note_benchmark_link도 이 논문 스코프로 반환한다(타 논문 제외)", async () => {
    const [a] = await db.insert(papers).values({ title: "A", status: "ready" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_benchmark_link", status: "pending",
      payload: { paperId: a.id, slug: "aime-2024", reason: "평가에 사용", quotes: ["qa"], isNew: true },
    });
    await db.insert(classifyInbox).values({
      kind: "note_benchmark_link", status: "pending",
      payload: { paperId: b.id, slug: "gsm8k", reason: "B의 벤치마크", quotes: ["qb"], isNew: false },
    });

    const result = await loadPaperSuggestions(db, a.id);
    expect(result.benchmarkLinks).toHaveLength(1);
    expect(result.benchmarkLinks[0]).toMatchObject({
      slug: "aime-2024", reason: "평가에 사용", quotes: ["qa"], isNew: true,
    });
    // 벤치마크 카드에 similar를 붙이지 않는 것은 /inbox 로더와 같은 판단(inbox-data.ts 주석 —
    // 표기 변형은 결정론 dedup·hfId 앵커의 몫)이라 여기서도 없어야 한다.
    expect(result.benchmarkLinks[0].similar).toBeUndefined();
  });

  // E-1 Task 3: /inbox와 같은 공통 헬퍼로 similar를 채운다(두 로더 중복 구현 금지).
  it("conceptLinks 각 행에 similar(토큰 겹치는 active methods)가 채워진다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(methods).values({ name: "Dilated Convolution", slug: "dilated-convolution" });
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending",
      payload: { paperId: p.id, slug: "atrous-convolution", reason: "r", quotes: ["q"], isNew: true },
    });

    const result = await loadPaperSuggestions(db, p.id);
    expect(result.conceptLinks).toHaveLength(1);
    expect(result.conceptLinks[0].similar).toEqual([{ slug: "dilated-convolution", name: "Dilated Convolution" }]);
  });
});
