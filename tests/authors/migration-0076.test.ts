/**
 * 0076 백필(저자 스펙 §17.3) — 0075까지 적용한 PGlite에 옛 aliases와 정체성 원장을 심고 0076을 적용한다. 원장이 들인 이름(after에 새로 든 것 ·
 * 이름을 바꾼 행의 옛 이름 — 되돌린 행은 빼고)은 identity_aliases로, 나머지는 legacy_aliases로 · aliases 칸은 그대로(그 집합이 곧 둘의 합).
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

describe("0076 aliases 백필", () => {
  it("원장이 들인 이름 → identity · 그 밖 → legacy · 되돌린 원장 행은 세지 않는다", async () => {
    const pg = new PGlite();
    for (const f of files.filter((f) => f < "0076")) await run(pg, f);
    await pg.exec(`
      insert into authors (id, name, slug, aliases) values
        ('00000000-0000-4000-8000-000000000001', 'Amanda Askell', 'amanda-askell', '["A. Askell", "Askell, A.", "Amanda A."]'),
        ('00000000-0000-4000-8000-000000000002', 'Lukasz Kaiser', 'lukasz-kaiser', '["L. Kaiser"]');
      insert into author_identity_revisions (id, author_id, action, verdict, before, after, actor) values
        ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'verify', 'confirmed',
          '{"name": "A. Askell", "aliases": ["Askell, A."]}', '{"name": "Amanda Askell", "aliases": ["Askell, A.", "A. Askell"]}', 'llm'),
        ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001', 'profile_set', null,
          '{"name": "Amanda Askell", "aliases": ["Askell, A.", "A. Askell"]}', '{"name": "Amanda Askell", "aliases": ["Askell, A.", "A. Askell", "Amanda A."]}', 'llm');
      insert into author_identity_revisions (id, author_id, action, actor) values
        ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000001', 'revert', 'user');
      update author_identity_revisions set reverted_by_id = '00000000-0000-4000-8000-0000000000a3' where id = '00000000-0000-4000-8000-0000000000a2';
    `);
    for (const f of files.filter((f) => f >= "0076")) await run(pg, f);
    const rows = (await pg.query<{ name: string; aliases: string[]; identity_aliases: string[]; legacy_aliases: string[] }>(
      "select name, aliases, identity_aliases, legacy_aliases from authors order by name",
    )).rows;
    expect(rows).toEqual([
      // "A. Askell" = 이름을 바꾼 행의 옛 이름 · "Amanda A." = 되돌린 행이 들인 이름이라 원장 몫이 아니다 · "Askell, A." = 원장 밖(옛 덧붙임)
      { name: "Amanda Askell", aliases: ["A. Askell", "Askell, A.", "Amanda A."], identity_aliases: ["A. Askell"], legacy_aliases: ["Askell, A.", "Amanda A."] },
      { name: "Lukasz Kaiser", aliases: ["L. Kaiser"], identity_aliases: [], legacy_aliases: ["L. Kaiser"] },
    ]);
  });
});
