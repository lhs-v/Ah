import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import fs from "node:fs";
import path from "node:path";
import * as schema from "@/db/schema";

export async function createTestDb() {
  const pg = new PGlite();
  const migrationsDir = path.join(process.cwd(), "drizzle");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      await pg.exec(stmt);
    }
  }
  return drizzle(pg, { schema });
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/**
 * 논문 노트 1건 — **본문 없는 최소 행**. not null 컬럼만 채운다
 * (sections·signals·context_snapshot·model·prompt_version·source_hash).
 *
 * 여기 있는 이유: Pass D 게이트의 재료는 링크가 아니라 **링크 ∧ 노트**라
 * (`classify/enrich-targets.ts`의 `linkedEntities`), 개념·분야에 논문을 링크하는 시드는 노트도 함께
 * 심어야 그 논문이 게이트에 보인다. 그 요구가 네 파일(enrich-targets·ingest-pass-d·select-targets·
 * status-data)에 걸쳐 있어 각자 복제하는 대신 여기 한 벌을 둔다.
 *
 * ⚠ **발췌 본문이 의미를 갖는 테스트에는 쓰지 말 것.** 여기 sections는 비어 있어
 * `collectEnrichExcerpts`가 그 논문에서 뽑을 것이 없다(발췌 0건). 매칭·폴백을 검사하는 곳은
 * 각자 본문 있는 시드를 갖고 있다(tests/classify/enrich-excerpts.test.ts·tests/notes/run-pass-d.test.ts).
 */
export async function seedMinimalNote(db: TestDb, paperId: string): Promise<void> {
  await db.insert(schema.paperNotes).values({
    paperId, sections: {}, signals: {}, contextSnapshot: {},
    model: "test-model", promptVersion: "test", sourceHash: `h-${paperId}`,
  });
}
