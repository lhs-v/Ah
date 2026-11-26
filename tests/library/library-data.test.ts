/**
 * 서재 목록 재료(2026-11-26 — 서버 한 번 읽기): 목록이 쓰는 칸만 읽는다. 전엔 `db.select().from(papers)`가 본문(full_text)·쪽(pages)·첫 쪽까지 전 칸을
 * 읽어 요청마다 85MB(실측 622편 · 242ms)를 JS로 옮겼다 — 목록은 그중 아무것도 그리지 않는다.
 *   행 = 화면이 그릴 값만(정본 약칭·연도 꼬리를 붙인 출처 · 1저자·저자 수 · 기관 한 줄 · 요약 SUMMARY_MAX자 · ✎·★·⬡·☄ · 서지 출처 표지 · 서지만 있는 논문 표지)
 *   순서 = 서재에 들어온 시각 내림차순(정렬은 클라가 같은 한 벌 viewRows로 다시 한다)
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { authors, highlights, paperArtifacts, paperAuthors, paperRepos, papers, venues } from "@/db/schema";
import { loadLibrary } from "@/app/library/library-data";
import { SUMMARY_MAX, type LibraryRow } from "@/app/library/library-view";
import { BIBLIO_ONLY } from "@/papers/no-pdf";

const ROW_KEYS: (keyof LibraryRow)[] = [
  "id", "title", "citations", "date", "addedAt", "anchor", "venueSlug", "venueText", "first", "authors", "org", "summary",
  "highlights", "stars", "models", "comet", "metaBadge", "noPdf", "status", "queueState", "mapStatus",
];

describe("loadLibrary — 목록이 쓰는 칸만", () => {
  it("본문·쪽 칸을 싣지 않는다 · 요약은 tldr ?? abstract를 SUMMARY_MAX자로 · 표시 값은 서버가 만든다 · 최신 추가순", async () => {
    const db = await createTestDb();
    const [v] = await db.insert(venues).values({ slug: "neurips", shortName: "NeurIPS", fullName: "Neural Information Processing Systems" }).returning();
    const longAbstract = "가".repeat(SUMMARY_MAX + 50);
    const [attn, bert] = await db.insert(papers).values([
      {
        title: "Attention Is All You Need", abstract: longAbstract, tldr: null, fullText: "x".repeat(50_000), pages: ["p1", "p2"], firstPage: "first",
        venueId: v.id, venueYear: 2017, citationCount: 100, publicationDate: "2017-06-12", trendingScore: 1.5, metaSource: "arxiv_api",
        createdAt: new Date("2026-11-01T00:00:00Z"), pdfPath: "/x.pdf", status: "ready", mapStatus: "active",
      },
      {
        title: "BERT", abstract: "long abstract", tldr: "short tldr", citationCount: null, publicationDate: null, queueState: "pinned",
        createdAt: new Date("2026-11-02T00:00:00Z"), pdfPath: null, noPdfReason: "no_open_pdf", noPdfAt: new Date("2026-11-25T03:00:00Z"),
      },
    ]).returning();
    const [ashish, noam] = await db.insert(authors).values([{ name: "Ashish Vaswani", slug: "ashish-vaswani" }, { name: "Noam Shazeer", slug: "noam-shazeer" }]).returning();
    await db.insert(paperAuthors).values([
      { paperId: attn.id, authorId: noam.id, position: 1 },
      { paperId: attn.id, authorId: ashish.id, position: 0 },
    ]);
    await db.insert(paperRepos).values([
      { paperId: attn.id, url: "https://github.com/a/official", isOfficial: true, stars: 500 },
      { paperId: attn.id, url: "https://github.com/b/fork", isOfficial: false, stars: 9999 },
    ]);
    await db.insert(paperArtifacts).values([{ paperId: attn.id, kind: "model" }, { paperId: attn.id, kind: "model" }, { paperId: attn.id, kind: "dataset" }]);
    await db.insert(highlights).values({ paperId: attn.id, page: 1, position: {}, selectedText: "x" });

    const lib = await loadLibrary(db);
    expect(lib.rows.map((r) => r.id)).toEqual([bert.id, attn.id]); // 최신 추가순
    for (const r of lib.rows) expect(Object.keys(r).sort()).toEqual([...ROW_KEYS].sort()); // 본문·쪽·초록 원문 칸이 없다
    const [b, a] = lib.rows;
    expect(a).toMatchObject({
      title: "Attention Is All You Need", citations: 100, date: "2017-06-12", addedAt: new Date("2026-11-01T00:00:00Z").getTime(),
      anchor: "residual", venueSlug: "neurips", first: "Ashish Vaswani", authors: 2, highlights: 1, stars: 500, models: 2, comet: true,
      metaBadge: { label: "서지는 arXiv에서(Semantic Scholar에 없음)", tone: "muted" }, noPdf: null, status: "ready", queueState: null, mapStatus: "active",
    });
    expect(a.venueText).toContain("NeurIPS");
    expect([...(a.summary ?? "")].length).toBe(SUMMARY_MAX);
    expect(a.summary).toBe("가".repeat(SUMMARY_MAX));
    expect(b).toMatchObject({ summary: "short tldr", citations: null, date: null, venueSlug: null, first: null, authors: 0, stars: 0, models: 0, comet: false, queueState: "pinned", metaBadge: null });
    expect(b.noPdf).toContain("본문(PDF) 없음 — ");
    // 칩 · 출처 옵션(편수 있는 정본 + 미게재) · 앵커 0이면 빈 상태 한 줄
    expect(lib.chips.map((c) => c.key)).toEqual(["residual"]);
    expect(lib.venueOptions).toEqual([{ slug: "neurips", shortName: "NeurIPS", n: 1 }, { slug: "none", shortName: expect.any(String), n: 1 }]);
    expect(lib.emptyHint).not.toBeNull();
    expect(BIBLIO_ONLY).toBe("서지만 있는 논문");
  });
});
