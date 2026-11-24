/**
 * 대기 인용 쌍의 발췌 다시 만들기 CLI(2026-11-24 — 발췌 규칙을 고친 뒤 한 번, 코디네이터가 돌린다) — dev 서버 없이 tsx로 직접 실행.
 * 실행(프로젝트 루트에서):
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/refresh-pending-excerpts.ts`          = 셈만(DB 쓰기 0)
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/refresh-pending-excerpts.ts --apply`  = 쓴다
 * 하는 일은 src/citations/build.ts refreshPendingExcerpts 한 벌이다(재구축 1패스와 같은 함수로 발췌를 만들고, signals.excerpt 한 칸과 LLM 인용
 * 확인 기록 잇기 규칙만 쓴다 — 발췌가 바뀐 쌍은 identityLlm이 지워져 verify.citation이 다시 본다). 여기는 인자·연결·출력만 쥔다.
 * 외부 호출 없음(S2·LLM 0) · pending 행만 · 다시 돌리면 이미 바뀐 쌍은 "그대로"로 센다.
 * 출력: 바뀌는 쌍마다 인용 논문 → 피인용 논문 · 지금 LLM 판정 · 전후 발췌(앞 160자) + 끝에 JSON 한 덩어리. 끝 코드: 0 = 다 됨 · 1 = 오류 · 2 = 인자 오류.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { refreshPendingExcerpts } from "@/citations/build";

function log(msg: string) {
  console.log(`[refresh-pending-excerpts ${new Date().toISOString()}] ${msg}`);
}

const clip = (s: string | null, n = 160) => (s == null ? "(발췌 없음)" : s.length > n ? `${s.slice(0, n)}…` : s);

async function main() {
  const argv = process.argv.slice(2);
  const bad = argv.find((a) => a !== "--apply");
  if (bad) { log(`알 수 없는 인자: ${bad} — 인자는 --apply 하나다(없으면 셈만)`); process.exit(2); }
  const apply = argv.includes("--apply");
  const url = process.env.DATABASE_URL;
  if (!url) { log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요"); process.exit(1); }
  log(apply ? "APPLY — 대기 쌍의 발췌를 쓴다(바뀐 쌍은 LLM 판정 기록이 지워진다)" : "DRY-RUN(셈만 — DB 쓰기 0, --apply로 적용)");
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: "ah-refresh-pending-excerpts" } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const r = await refreshPendingExcerpts(db, { apply });
    log(`대기 쌍 ${r.pending} · 발췌가 바뀌는 쌍 ${r.changed.length} · 그대로 ${r.same} · 로컬 대기 쌍이 아님 ${r.notProbable}`);
    for (const c of r.changed) {
      console.log(`  · ${clip(c.citingTitle, 60)} → ${clip(c.citedTitle, 60)} · LLM ${c.llmVerdict ?? "판정 없음"}`);
      console.log(`      전: ${clip(c.before)}`);
      console.log(`      후: ${clip(c.after)}`);
    }
    if (apply) log(`쓴 행 ${r.written}(가드 — 그 사이 판정됐거나 발췌가 바뀐 행은 건너뛴다)`);
    else log("셈만 — 쓰기 0");
    console.log(JSON.stringify({ ...r, changed: r.changed.map((c) => ({ citingId: c.citingId, citedId: c.citedId, llmVerdict: c.llmVerdict })) }, null, 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
