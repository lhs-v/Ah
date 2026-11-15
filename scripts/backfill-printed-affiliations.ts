/**
 * 첫 쪽 소속 이행 백필 CLI(기관 스펙 §15.5 ⑦ — 한 번, 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/backfill-printed-affiliations.ts` = 셈만(같은 트랜잭션을 끝까지 돌리고
 *       되감는다 — 쓰기 0, 수는 적용과 같다) · 끝에 `--apply`를 붙이면 쓴다. 0074 적용 뒤에 돌린다(papers.printed_affiliations 칸이 있어야 한다).
 * 순서(§15.5): 데몬 내림 → 백업 → 0074 → 셈만 → 웹 내림 → --apply → 웹·데몬 올림. 옛 코드의 s2 재수확(데몬)·인입 metadata 스텝(웹
 * instrumentation 워커)은 S2 문자열을 paper_authors에 다시 쓰고, 옛 재구축은 바이라인 링크를 지운다 — 그래서 --apply는 러너 데몬 잠금을
 * 이 연결로 쥐고 다른 앱 연결(웹 풀·데몬)이 남아 있으면 쓰지 않고 멈춘다(acquireBackfillExclusive). 잠금은 이 프로세스가 끝날 때 풀린다.
 * 입력: reports/institutions/2026-11-15-printed-affiliations/raw/ — batch-*.json(11-15 시험 읽기) · authors-at-export.json(그때 DB 저자 목록).
 * 하는 일은 src/institutions/printed-backfill.ts runPrintedBackfill 한 벌이고 여기는 파일 읽기·연결·확인·출력만 쥔다.
 * 출력: 셈 한 덩어리(JSON — firstRun·movedS2·clearedRows·applied·skipped*·seed·links.before/after·profileRefresh) + 건너뛴 논문 id.
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { cmpStr } from "@/lib/cmp";
import {
  BACKFILL_APPLICATION_NAME, acquireBackfillExclusive, runPrintedBackfill, type BackfillInput, type DryrunAuthorLists, type DryrunPaper,
} from "@/institutions/printed-backfill";

const RAW_DIR = path.join(process.cwd(), "reports", "institutions", "2026-11-15-printed-affiliations", "raw");

function log(msg: string) {
  console.log(`[backfill-printed ${new Date().toISOString()}] ${msg}`);
}

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, "utf8"));

/** 시험 파일 → 입력. 형이 어긋난 파일은 아무것도 쓰기 전에 멈춘다(항목 내용의 형식은 잡의 파서가 본다 — printed-backfill.ts). */
function loadInput(dir: string): { input: BackfillInput; files: string[] } {
  const files = fs.readdirSync(dir).filter((f) => /^batch-\d+\.json$/.test(f)).sort(cmpStr);
  if (files.length === 0) throw new Error(`시험값 파일 없음: ${path.join(dir, "batch-*.json")}`);
  const papers: DryrunPaper[] = [];
  for (const f of files) {
    const arr = readJson(path.join(dir, f));
    if (!Array.isArray(arr)) throw new Error(`${f}: 배열이 아님`);
    arr.forEach((row: unknown, i) => {
      if (row == null || typeof row !== "object" || typeof (row as { paperId?: unknown }).paperId !== "string") throw new Error(`${f}[${i}]: paperId 없음`);
      papers.push(row as DryrunPaper);
    });
  }
  const exported = readJson(path.join(dir, "authors-at-export.json")) as { papers?: unknown } | null;
  if (exported?.papers == null || typeof exported.papers !== "object") throw new Error("authors-at-export.json: papers 없음");
  return { input: { papers, authorsAtExport: exported.papers as DryrunAuthorLists }, files };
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
  const { input, files } = loadInput(RAW_DIR);
  log(`시험값 ${input.papers.length}편(${files.join(" ")}) · 그때 저자 목록 ${Object.keys(input.authorsAtExport).length}편 — `
    + (apply ? "APPLY" : "DRY-RUN(같은 트랜잭션을 되감는다 — --apply로 적용)"));

  // max 1 — 잠금(세션)과 트랜잭션이 같은 연결이다. 트랜잭션 안에서 실수로 풀(db)을 쓰면 다른 연결로 새지 않고 멈춘다.
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: BACKFILL_APPLICATION_NAME } });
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
    const r = await runPrintedBackfill(db, input, { apply });
    const { skipped, ...counts } = r;
    console.log(JSON.stringify(counts, null, 2));
    if (skipped.changed.length > 0) log(`저자 목록이 바뀐 논문 ${skipped.changed.length}편(잡이 읽는다): ${skipped.changed.join(" ")}`);
    if (skipped.invalid.length > 0) log(`형식이 어긋난 논문 ${skipped.invalid.length}편(잡이 읽는다): ${skipped.invalid.map((s) => `${s.paperId}(${s.error})`).join(" · ")}`);
    if (skipped.read.length > 0) log(`잡이 이미 읽은 논문 ${skipped.read.length}편(덮지 않는다): ${skipped.read.join(" ")}`);
    if (skipped.noInfo.length > 0) log(`첫 쪽에 소속이 없던 논문 ${skipped.noInfo.length}편(null로 둔다 — 잡이 읽는다): ${skipped.noInfo.join(" ")}`);
    if (r.profileRefresh.length > 0) log(`프로필 갱신 요청 ${r.profileRefresh.length}곳(링크가 바뀐 기관 — 기관 검증이 다시 쓴다): ${r.profileRefresh.join(" ")}`);
    if (!apply) log("셈만 — 되감았다(쓰기 0)");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
