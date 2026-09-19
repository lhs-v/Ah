/**
 * 링크 quotes 승인분 백필 러너 — 일회성·idempotent(잡 큐 밖 — backfill-references 선례).
 * 로직은 src/corpus/backfill-link-quotes.ts에 있고 여기는 접속·실행·집계 출력뿐이다.
 * 실행: npx tsx --env-file=.env.local scripts/backfill-link-quotes.ts
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { backfillLinkQuotes } from "@/corpus/backfill-link-quotes";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const r = await backfillLinkQuotes(db);
    console.log(
      `[backfill-link-quotes] 채움 ${r.filled}건 · 이미 quotes 있음 ${r.skippedHasQuotes}건`
      + ` · 빈 quotes 건너뜀 ${r.skippedEmpty}건 · 링크 없음 ${r.noLink}건`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
