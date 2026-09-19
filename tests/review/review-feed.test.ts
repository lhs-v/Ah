import { describe, expect, it } from "vitest";
import { sortReviewItems, type ReviewItem } from "@/review/review-feed";

const item = (id: string, createdAt: string, paperId = "p1"): ReviewItem => ({
  id,
  paperId,
  paperTitle: paperId === "p1" ? "Paper 1" : "Paper 2",
  selectedText: id,
  page: 1,
  color: "yellow",
  comment: null,
  answers: [],
  createdAt: new Date(createdAt),
});

describe("sortReviewItems", () => {
  it("sorts newest highlights first without mutating the source", () => {
    const source = [item("a", "2026-01-01T00:00:00.000Z"), item("b", "2026-01-03T00:00:00.000Z")];
    const sorted = sortReviewItems(source);
    expect(sorted.map((row) => row.id)).toEqual(["b", "a"]);
    expect(source.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("uses the id as a deterministic tie breaker", () => {
    const sorted = sortReviewItems([
      item("b", "2026-01-01T00:00:00.000Z"),
      item("a", "2026-01-01T00:00:00.000Z"),
    ]);
    expect(sorted.map((row) => row.id)).toEqual(["b", "a"]);
  });
});
