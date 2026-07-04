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
