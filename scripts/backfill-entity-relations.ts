/**
 * 날짜 있는 관계 이행 백필 CLI(기관 스펙 §16 — 한 번, 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/backfill-entity-relations.ts` = 셈만(같은 트랜잭션을 끝까지 돌리고
 *       되감는다 — 쓰기 0, 수는 적용과 같다) · 끝에 `--apply`를 붙이면 쓴다. 0075 적용 뒤에 돌린다(entity_relations 표·papers.first_page_v1
 *       칸이 있어야 한다).
 * 하는 일(src/institutions/relations-backfill.ts runRelationsBackfill 한 벌 — 여기는 연결·확인·출력만): ① 판을 적기 전의 읽기 기록에 first_page
 * 스탬프로 판을 적는다(v2 이후 판 ∧ arXiv id면 소속 읽기 잡이 v1을 받아 다시 읽는다 — 이 스크립트는 arXiv·LLM을 부르지 않는다) ② 지금의
 * institutions.parent_id·merged_into_id → 기관 관계(seed·user·llm) ③ 지금의 authors.current_affiliation → 현 소속 관찰 ④ 읽기 기록의 now_at
 * 각주 → 관찰. 다시 돌리면 아무것도 쓰지 않는다.
 * --apply는 옛 코드(씨앗 적용이 상위를 덮고 검증기가 현 소속 칸에 직접 쓴다)가 도는 동안 쓰지 않는다 — 러너 데몬 잠금(advisory 7101)을 이
 * 연결로 쥐고 다른 앱 연결(웹 풀·데몬)이 남아 있으면 멈춘다(printed-backfill acquireBackfillExclusive — §15.5와 같은 규율). 잠금은 이
 * 프로세스가 끝날 때 풀린다.
 * 출력: 셈 한 덩어리(JSON — readings.byVersion·v1Targets · institutionRelations seed/llm/user · authorObservations · nowAt).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { acquireBackfillExclusive } from "@/institutions/printed-backfill";
import { RELATIONS_BACKFILL_APPLICATION_NAME, runRelationsBackfill } from "@/institutions/relations-backfill";

function log(msg: string) {
  console.log(`[backfill-relations ${new Date().toISOString()}] ${msg}`);
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--apply");
  if (unknown.length > 0) {
    log(`알 수 없는 인자: ${unknown.join(" ")} — 인자는 --apply 하나다(없으면 셈만)`);
    process.exit(2);
  }
  const apply = args.includes("--apply");
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  log(apply ? "APPLY" : "DRY-RUN(같은 트랜잭션을 되감는다 — --apply로 적용)");

  // max 1 — 잠금(세션)과 트랜잭션이 같은 연결이다. 트랜잭션 안에서 실수로 풀(db)을 쓰면 다른 연결로 새지 않고 멈춘다.
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: RELATIONS_BACKFILL_APPLICATION_NAME } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    if (apply) {
      const ex = await acquireBackfillExclusive(db);
      if (!ex.ok) {
        log(`적용하지 않는다: ${ex.reason}`);
        process.exitCode = 3;
        return;
      }
    }
    const r = await runRelationsBackfill(db, { apply });
    console.log(JSON.stringify(r, null, 2));
    log(`읽기 기록 판 적기 ${r.readings.annotated}(이미 ${r.readings.alreadyAnnotated}) — 잡의 v1 대상 ${r.readings.v1Targets}편`);
    log(`기관 관계 +${r.institutionRelations.seed + r.institutionRelations.llm + r.institutionRelations.user}`
      + `(seed ${r.institutionRelations.seed}·llm ${r.institutionRelations.llm}·user ${r.institutionRelations.user}, 건너뜀 ${r.institutionRelations.skipped})`
      + ` · 현 소속 관찰 +${r.authorObservations.author_verify + r.authorObservations.user}(건너뜀 ${r.authorObservations.skipped})`
      + ` · now_at 관찰 +${r.nowAt.observations}(${r.nowAt.papers}편)`);
    if (!apply) log("셈만 — 되감았다(쓰기 0)");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
