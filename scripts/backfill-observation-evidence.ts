/**
 * 뒤 판 관찰의 근거 백필 CLI(기관 스펙 §16.5 — 한 번, 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/backfill-observation-evidence.ts` = 셈만(같은 트랜잭션을 끝까지 돌리고
 *       되감는다 — 쓰기 0, 수는 적용과 같다) · 끝에 `--apply`를 붙이면 쓴다 · `--backup <폴더>`로 백업 폴더를 바꾼다(기본
 *       storage/backups/2026-11-16-entity-relations — papers-printed.csv·paper-authors.csv를 읽는다).
 * 하는 일(src/institutions/observation-evidence-backfill.ts runObservationEvidenceBackfill 한 벌 — 여기는 파일 읽기·연결·확인·출력만): 서 있는
 * paper_version 관찰에 근거 samePage(그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름 전부 — 첫 항목이 주 소속)를 채운다. 다시 돌리면 아무것도
 * 쓰지 않는다. 0075 뒤에 처음 읽힌 논문(백업에 읽기가 없다)·저자 목록이 바뀐 논문은 건너뛰고 센다.
 * --apply는 백필 전 코드(새 관찰에 samePage를 싣지 않는 데몬)가 도는 동안 쓰지 않는다 — 러너 데몬 잠금(advisory 7101)을 이 연결로 쥐고 다른 앱
 * 연결(웹 풀·데몬)이 남아 있으면 멈춘다(printed-backfill acquireBackfillExclusive — §15.5·§16.4와 같은 규율). 잠금은 이 프로세스가 끝날 때 풀린다.
 * 출력: 셈 한 덩어리(JSON — observations·alreadyFilled·filled·coListed·primary·skipped·coListedRows).
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { acquireBackfillExclusive } from "@/institutions/printed-backfill";
import {
  OBSERVATION_BACKFILL_APPLICATION_NAME, OBSERVATION_BACKUP_DIR, backupFromCsv, runObservationEvidenceBackfill,
} from "@/institutions/observation-evidence-backfill";

function log(msg: string) {
  console.log(`[backfill-observation-evidence ${new Date().toISOString()}] ${msg}`);
}

function parseArgs(args: readonly string[]): { apply: boolean; backup: string } | null {
  let apply = false;
  let backup = OBSERVATION_BACKUP_DIR;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--apply") apply = true;
    else if (args[i] === "--backup" && args[i + 1] != null) backup = args[++i];
    else return null;
  }
  return { apply, backup };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed) {
    log(`알 수 없는 인자: ${process.argv.slice(2).join(" ")} — 인자는 --apply · --backup <폴더>다(없으면 셈만)`);
    process.exit(2);
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  const dir = path.resolve(parsed.backup);
  const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");
  const backup = backupFromCsv({ papersPrinted: read("papers-printed.csv"), paperAuthors: read("paper-authors.csv") });
  log(`${parsed.apply ? "APPLY" : "DRY-RUN(같은 트랜잭션을 되감는다 — --apply로 적용)"} · 백업 ${dir} — 읽기 ${backup.readings.size}편 · 저자 목록 ${backup.authors.size}편`);

  // max 1 — 잠금(세션)과 트랜잭션이 같은 연결이다. 트랜잭션 안에서 실수로 풀(db)을 쓰면 다른 연결로 새지 않고 멈춘다.
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: OBSERVATION_BACKFILL_APPLICATION_NAME } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    if (parsed.apply) {
      const ex = await acquireBackfillExclusive(db);
      if (!ex.ok) {
        log(`적용하지 않는다: ${ex.reason}`);
        process.exitCode = 3;
        return;
      }
    }
    const r = await runObservationEvidenceBackfill(db, { apply: parsed.apply, backup });
    console.log(JSON.stringify(r, null, 2));
    log(`뒤 판 관찰 ${r.observations} — 채움 ${r.filled}(함께 적힘 ${r.coListed} · 주 소속 ${r.primary}, ${r.papers}편) · 이미 ${r.alreadyFilled}`
      + ` · 건너뜀 백업 없음 ${r.skipped.noBackup}·다른 읽기 ${r.skipped.otherReading}·저자 목록 바뀜 ${r.skipped.authorsChanged}`
      + `·저자 없음 ${r.skipped.authorMissing}·이름 없음 ${r.skipped.nameMissing}`);
    if (!parsed.apply) log("셈만 — 되감았다(쓰기 0)");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
