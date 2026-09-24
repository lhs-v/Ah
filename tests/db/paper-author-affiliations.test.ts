/**
 * 0055 paper_author_affiliations(기관 후속 ⑤) — paper_authors.affiliations jsonb not null default [] +
 * 백필(affiliation 있는 행 → [affiliation]). 백필은 기존 행에만 의미가 있으므로 0054까지 적용한 DB에 행을 심고
 * 0055를 적용해 동치를 실증한다(createTestDb는 빈 DB에 전량을 돌리므로 백필이 빈 표에 돈다).
 */
import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { authors, paperAuthors, papers } from "@/db/schema";

const DIR = path.join(process.cwd(), "drizzle");
const FILES = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const MIGRATION = FILES.find((f) => f.startsWith("0055_"));

async function exec(pg: PGlite, file: string) {
  const sql = fs.readFileSync(path.join(DIR, file), "utf8");
  for (const stmt of sql.split("--> statement-breakpoint")) await pg.exec(stmt);
}

describe("0055 paper_authors.affiliations", () => {
  it("마이그레이션 파일이 있다(0055_paper_author_affiliations)", () => {
    expect(MIGRATION).toBe("0055_paper_author_affiliations.sql");
  });

  it("백필 동치 — affiliation 있는 행은 길이 1 배열 [affiliation] · null이면 []", async () => {
    const pg = new PGlite();
    for (const f of FILES.filter((f) => f < "0055_")) await exec(pg, f);
    await pg.exec(`
      INSERT INTO papers (id, title) VALUES ('00000000-0000-4000-8000-000000000001', 'P');
      INSERT INTO authors (id, name, slug) VALUES
        ('00000000-0000-4000-8000-0000000000a1', 'A1', 'a1'),
        ('00000000-0000-4000-8000-0000000000a2', 'A2', 'a2');
      INSERT INTO paper_authors (paper_id, author_id, position, affiliation) VALUES
        ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 0, 'Google Brain'),
        ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a2', 1, NULL);
    `);
    await exec(pg, MIGRATION!);
    const r = await pg.query<{ position: number; affiliation: string | null; affiliations: string[] }>(
      "SELECT position, affiliation, affiliations FROM paper_authors ORDER BY position",
    );
    expect(r.rows).toEqual([
      { position: 0, affiliation: "Google Brain", affiliations: ["Google Brain"] },
      { position: 1, affiliation: null, affiliations: [] },
    ]);
  });

  it("새 행의 기본값은 [](not null) — drizzle 스키마 경유", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0, affiliation: "X" });
    const [row] = await db.select().from(paperAuthors);
    expect(row.affiliations).toEqual([]);
  });
});
