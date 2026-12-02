/**
 * 0081 수기 백필(2026-12-02 — 참고문헌 다시 묻기 30일 간격): papers.s2_references_asked_at = S2에 참고문헌을 마지막으로 물은 시각.
 * 규칙(harvest.ts referencesWanted)은 S2분 목록이 없는 논문만 이 시각을 본다. 그런 논문은 지금까지 수확마다 참고문헌을 물었으므로
 * 마지막으로 물은 때 = 마지막 수확 시각(s2_fetched_at)이다. S2분 목록이 있는 논문은 수가 바뀔 때만 물어 언제 물었는지 모른다 — 비워 둔다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const dir = path.join(process.cwd(), "drizzle");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const run = async (pg: PGlite, f: string) => {
  for (const stmt of fs.readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) await pg.exec(stmt);
};

const PDF_ONLY = "00000000-0000-4000-8000-0000000000b1";
const NO_REFS = "00000000-0000-4000-8000-0000000000b2";
const S2_LIST = "00000000-0000-4000-8000-0000000000b3";
const NEVER = "00000000-0000-4000-8000-0000000000b4";

describe("0081 참고문헌을 물은 시각 백필", () => {
  it("S2분 목록이 없는 논문 = 마지막 수확 시각 · S2분 목록이 있거나 수확한 적 없는 논문 = 비움", async () => {
    const pg = new PGlite();
    for (const f of files.filter((f) => f < "0081")) await run(pg, f);
    await pg.exec(`
      insert into papers (id, title, s2_id, s2_fetched_at) values
        ('${PDF_ONLY}', 'PDF 서지만', 's2-a', '2026-11-25 03:00:00'),
        ('${NO_REFS}', '참고문헌 없음', 's2-b', '2026-11-20 03:00:00'),
        ('${S2_LIST}', 'S2 목록', 's2-c', '2026-11-28 03:00:00'),
        ('${NEVER}', '수확 전', 's2-d', null);
      insert into paper_references (paper_id, cited_title, source) values
        ('${PDF_ONLY}', 'from pdf', 'pdf'),
        ('${S2_LIST}', 'from s2', 's2');
    `);
    for (const f of files.filter((f) => f >= "0081")) await run(pg, f);
    const rows = (await pg.query<{ id: string; asked: Date | null }>(
      "select id, s2_references_asked_at as asked from papers order by id",
    )).rows;
    const at = Object.fromEntries(rows.map((r) => [r.id, r.asked ? new Date(r.asked).toISOString() : null]));
    expect(at).toEqual({
      [PDF_ONLY]: "2026-11-25T03:00:00.000Z",
      [NO_REFS]: "2026-11-20T03:00:00.000Z",
      [S2_LIST]: null,
      [NEVER]: null,
    });
  });
});
