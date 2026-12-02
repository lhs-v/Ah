/**
 * 참고문헌 저장 한 벌(2026-12-02 사용자 "s2와 파싱 파편화 없이 구성 되어 있지") — S2 참고문헌 목록과 PDF 서지 파싱분을 같은 표(paper_references ·
 * source s2|pdf)에 쓰는 규약은 storeReferences 한 곳이다. 쓰는 곳 셋(인입 references 단계 · 부팅 백필 · 재수확)이 이것만 부른다.
 *   S2에 묻는다(s2Id가 있을 때 — 물은 시각을 찍는다, 0건이어도) → 1건 이상이면 전량 교체(s2) → 아니면 이 논문에 행이 하나도 없을 때만 PDF 서지 파싱(pdf)
 *   → 그것도 없으면 그대로(0건 응답에 지우면 PDF 파싱분과 서재 내 인용이 사라진다 — 10-04).
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences } from "@/db/schema";
import { storeReferences } from "@/ingest/harvest";
import type { ReferenceItem } from "@/ingest/semantic-scholar";

const S2_REF: ReferenceItem = {
  citedS2Id: "s2-cited", citedArxivId: null, intents: [], isInfluential: false, citedTitle: "Cited", citedYear: 2020,
  citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null, citedDoi: null,
};
// 서지 파싱 고정값 — references-step 테스트와 같은 꼴(세 항목).
const BIB = "Some Paper\nIntro text.\n" +
  "References\n" +
  "[1] A. One and B. Two. First Cited Paper. arXiv preprint arXiv:2312.00752, 2023.\n" +
  "[2] C. Three, D. Four, and E. Five. Second Cited Paper. NeurIPS, 2020.\n" +
  "[3] F. Six. Third Cited Paper. arXiv preprint arXiv:1706.03762, 2017.\n";

async function paperWith(over: Partial<typeof papers.$inferInsert> = {}) {
  const db = await createTestDb();
  const [p] = await db.insert(papers).values({ title: "P", s2Id: "s2-p", ...over }).returning();
  const rows = async () => db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
  const askedAt = async () => (await db.select().from(papers).where(eq(papers.id, p.id)))[0].s2ReferencesAskedAt;
  return { db, p, rows, askedAt };
}

describe("storeReferences — S2 목록과 PDF 서지 파싱의 한 벌", () => {
  it("S2가 1건 이상 주면 전량 교체(source s2 — PDF 파싱분도 갈아 끼운다) · 물은 시각을 찍는다", async () => {
    const { db, p, rows, askedAt } = await paperWith({ fullText: BIB });
    await db.insert(paperReferences).values({ paperId: p.id, citedTitle: "from pdf", source: "pdf" as const });
    expect(await storeReferences(db, p, vi.fn(async () => [S2_REF]))).toBe("s2");
    expect((await rows()).map((r) => [r.source, r.citedS2Id])).toEqual([["s2", "s2-cited"]]);
    expect(await askedAt()).toBeInstanceOf(Date);
  });

  it("S2가 0건이고 이 논문에 행이 하나도 없으면 PDF 서지 파싱(source pdf) — 물은 시각은 찍는다", async () => {
    const { db, p, rows, askedAt } = await paperWith({ fullText: BIB });
    expect(await storeReferences(db, p, vi.fn(async () => []))).toBe("pdf");
    expect((await rows()).map((r) => r.source)).toEqual(["pdf", "pdf", "pdf"]);
    expect(await askedAt()).toBeInstanceOf(Date);
  });

  it("S2가 0건이고 행이 이미 있으면(S2분이든 PDF분이든) 그대로 둔다 — 지우지도 다시 파싱하지도 않는다", async () => {
    for (const source of ["s2", "pdf"] as const) {
      const { db, p, rows } = await paperWith({ fullText: BIB });
      await db.insert(paperReferences).values({ paperId: p.id, citedTitle: "kept", source });
      expect(await storeReferences(db, p, vi.fn(async () => []))).toBe("none");
      expect((await rows()).map((r) => [r.source, r.citedTitle])).toEqual([[source, "kept"]]);
    }
  });

  it("s2Id가 없으면 S2를 부르지 않고(물은 시각도 없다) PDF 서지 파싱만 · 본문도 없으면 아무것도 쓰지 않는다", async () => {
    const fetch = vi.fn(async () => [S2_REF]);
    const a = await paperWith({ s2Id: null, fullText: BIB });
    expect(await storeReferences(a.db, a.p, fetch)).toBe("pdf");
    expect(await a.askedAt()).toBeNull();
    const b = await paperWith({ s2Id: null });
    expect(await storeReferences(b.db, b.p, fetch)).toBe("none");
    expect(await b.rows()).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("S2 요청이 던지면(429 등) 아무것도 쓰지 않고 그대로 던진다 — 물은 시각도 안 찍는다(다음에 다시 묻는다)", async () => {
    const { db, p, rows, askedAt } = await paperWith({ fullText: BIB });
    await expect(storeReferences(db, p, vi.fn(async () => { throw new Error("Semantic Scholar 429: slow"); }))).rejects.toThrow("429");
    expect(await rows()).toHaveLength(0);
    expect(await askedAt()).toBeNull();
  });

  it("쓰는 곳은 한 벌이다 — PDF 서지 파싱과 paper_references 쓰기는 src/ingest/harvest.ts(storeReferences)에만 있다", () => {
    const root = path.join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (/\.tsx?$/.test(e.name)) files.push(f);
      }
    };
    walk(root);
    const hits = files.flatMap((f) => {
      const text = fs.readFileSync(f, "utf8");
      const rel = path.relative(process.cwd(), f);
      return [/parseBibliography\(/, /(insert|delete|update)\(paperReferences\)/]
        .filter((re) => re.test(text) && rel !== "src/citations/parse-references.ts")
        .map(() => rel);
    });
    expect([...new Set(hits)]).toEqual(["src/ingest/harvest.ts"]);
  });
});
