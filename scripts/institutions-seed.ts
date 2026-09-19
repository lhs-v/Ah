/**
 * 기관 씨앗 적용 CLI(기관 스펙 §4 applySeedAliases·§9 시드 경로·§11 운영) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `npm run institutions:seed`(--env-file=.env.local로 DATABASE_URL 주입). CWC 시드가 없는 kind라
 * 씨앗표(normalize.ts)를 원장에 옮기는 유일한 수동 진입점이다. 멱등 — 기존 별칭 행(manual·llm)은 건드리지 않는다.
 * 끝에 원장 실측(기관 수·source별 별칭 수)을 찍는다 — 운영 절차의 "pending 수·기관 수 실측" 자리.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql as dsql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { institutionAliases, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { applySeedAliases } from "@/institutions/seed";

function log(msg: string) {
  console.log(`[institutions-seed ${new Date().toISOString()}] ${msg}`);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  const sql = postgres(url, { max: 4, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const r = await applySeedAliases(db);
    log(`씨앗 적용 — 기관 +${r.institutions} · 별칭 rule +${r.aliases.rule} · pending +${r.aliases.pending} · 링크 ${r.links}`);
    const [{ n }] = await db.select({ n: dsql<number>`count(*)::int` }).from(institutions);
    const bySource = await db
      .select({ source: institutionAliases.source, n: dsql<number>`count(*)::int` })
      .from(institutionAliases)
      .groupBy(institutionAliases.source)
      .orderBy(institutionAliases.source);
    log(`원장 실측 — 기관 ${n} · 별칭 ${bySource.map((s) => `${s.source} ${s.n}`).join(" · ") || "0"}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
