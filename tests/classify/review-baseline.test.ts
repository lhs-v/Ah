/**
 * "새 논문이 붙었나"의 한 자리(2026-11-27 — 사용자 "추천대로 1번으로 해줘 … 기관 관련해서도 동일하게 개선해줘").
 * 엔티티별 마지막 LLM 검토가 본 논문 집합(entity_revisions.reviewedPaperIds)과 지금 재료의 차. 개념·분야·벤치마크 절 보강(enrich-targets)이
 * 두 함수(newSinceReview · loadLlmReviewBaselines)를 읽고, 저자·기관 서재 재료(loadLibraryPaperIds)는 검증기와 잠긴 절의 갱신 후보가 읽는다.
 * 2026-12-06 멈춤 — 호출 종류 설계 §4: 저자·기관 "내 서재에서" 다시 쓰기와 두 페이지의 "언제 기준" 줄(libraryReviewOf)은 걷었다.
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { entityRevisions } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadLibraryPaperIds, loadLlmReviewBaselines, newSinceReview } from "@/classify/review-baseline";
import { seedAuthor } from "../verify/author-fixture";
import { seedInstitution, seedPaper } from "../institutions/fixture";
import { paperInstitutions } from "@/db/schema";

async function review(db: TestDb, kind: "author" | "method", entityId: string, reviewedPaperIds: string[], at: Date, actor: "llm" | "user" = "llm") {
  await db.insert(entityRevisions).values({
    entityKind: kind, entityId, sectionKey: "usage", action: actor === "llm" ? "update" : "user_edit", actor,
    reviewedPaperIds, passDVersion: actor === "llm" ? "v" : null, createdAt: at,
  });
}

describe("newSinceReview — 지금 재료 − 마지막 검토가 본 집합", () => {
  it("검토가 보지 못한 논문만 · 순서는 지금 재료 그대로 · 검토가 없으면 전부", () => {
    expect(newSinceReview(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
    expect(newSinceReview(["a", "b"], ["a", "b", "x"])).toEqual([]);
    expect(newSinceReview(["a", "b"], undefined)).toEqual(["a", "b"]);
  });
});

describe("loadLlmReviewBaselines — 엔티티별 마지막 LLM 검토", () => {
  it("가장 최근 LLM 검토 한 건(절 무관) · 사람 편집은 기준선이 아니다 · kind가 다르면 섞이지 않는다 · ids로 좁힐 수 있다", async () => {
    const db = await createTestDb();
    const a = randomUUID(), b = randomUUID();
    await review(db, "author", a, ["p1"], new Date("2026-11-01T00:00:00Z"));
    await review(db, "author", a, ["p1", "p2"], new Date("2026-11-10T00:00:00Z"));
    await review(db, "author", a, [], new Date("2026-11-20T00:00:00Z"), "user"); // 사람 편집이 더 최신이어도 기준선은 LLM 검토
    await review(db, "method", a, ["m1"], new Date("2026-11-25T00:00:00Z")); // 다른 kind
    await review(db, "author", b, ["q1"], new Date("2026-11-05T00:00:00Z"));
    const all = await loadLlmReviewBaselines(db, "author");
    expect(all.get(a)).toMatchObject({ reviewedPaperIds: ["p1", "p2"], createdAt: new Date("2026-11-10T00:00:00Z") });
    expect(all.get(b)?.reviewedPaperIds).toEqual(["q1"]);
    const onlyA = await loadLlmReviewBaselines(db, "author", [a]);
    expect([...onlyA.keys()]).toEqual([a]);
    expect(await loadLlmReviewBaselines(db, "author", [])).toEqual(new Map());
  });
});

// 저자·기관 서재 재료 — 검증기(서재 재료 · 편수 · 이력에 남기는 기준선)와 잠긴 절의 갱신 후보가 같은 집합을 센다.
describe("loadLibraryPaperIds — 저자·기관 서재 재료", () => {
  it("저자: 저자 링크(paper_authors) 논문", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "grow", { papers: 4 });
    expect((await loadLibraryPaperIds(db, "author", [a.id])).get(a.id)).toEqual(a.paperIds);
  });
  it("기관: 기관 링크(paper_institutions) 논문으로 센다 — 저자 링크가 아니다", async () => {
    const db = await createTestDb();
    const id = await seedInstitution(db, "lab");
    const pids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const pid = await seedPaper(db, { title: `lab-p${i}`, date: `${2020 + i}-01-01` });
      await db.insert(paperInstitutions).values({ paperId: pid, institutionId: id, via: "author_affiliation", authorCount: 1 });
      pids.push(pid);
    }
    expect((await loadLibraryPaperIds(db, "institution", [id])).get(id)).toEqual([...pids].sort());
  });
});

describe("내 서재에서 때 줄 기호 — 더 내보내지 않는다", () => {
  it("libraryReviewOf가 없다(2026-12-06 멈춤 — 페이지에 '언제 기준' 줄이 없다)", async () => {
    const m = await import("@/classify/review-baseline");
    expect(m).not.toHaveProperty("libraryReviewOf");
  });
});
