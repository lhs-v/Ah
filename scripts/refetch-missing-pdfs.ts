/**
 * PDF 다시 받기 CLI(2026-11-18 넘겨주기) — 이 기기에 없는 논문 PDF를 arXiv(arXiv 밖 논문은 공개 PDF 주소)에서 받아 보관 폴더에 놓는다. dev 서버 없이 tsx로 직접 실행.
 * 실행(프로젝트 루트에서):
 *   `npm run pdfs:refetch`                       = 셈만 — 몇 편이 없고 어느 주소에서 받을지(네트워크·파일·DB 쓰기 0)
 *   `npm run pdfs:refetch -- --apply`            = 받는다(요청 사이 3초 이상 — 400편이면 30분 안팎)
 *   `npm run pdfs:refetch -- --apply --limit 3`  = 처음 3편만(시험)
 *   같은 것: `npx tsx --env-file=.env.local scripts/refetch-missing-pdfs.ts [--apply] [--limit N]` (macOS 운영 환경이면 앞에 `sh scripts/mac/run.sh`)
 * 하는 일은 src/papers/refetch-pdfs.ts refetchMissingPdfs 한 벌이고(대상·판 고르기·간격·다시 시도·이어 받기는 그 파일 머리) 여기는
 * 인자·연결·잠금·신호·출력만 쥔다. 보관 폴더는 웹과 같은 곳이다(pdfStorageDir — .env.local STORAGE_DIR, 없으면 <프로젝트>/storage/pdfs).
 * --apply는 전용 advisory 잠금(REFETCH_PDFS_LOCK_KEY)을 이 연결로 쥔다 — 두 벌이 동시에 돌면 arXiv 간격이 깨진다. 웹·데몬은 내리지 않아도 된다
 * (pdf_path가 있는 논문의 파일은 다른 프로세스가 쓰지 않는다).
 * Ctrl-C 한 번 = 지금 논문을 마치고 멈춘 뒤 요약을 찍는다 · 두 번 = 바로 끝(쓰던 파일은 .part로 남고 다음 실행이 덮어쓴다).
 * 끝 코드: 0 = 다 됨(셈만 포함) · 1 = 실패·멈춤이 있다(다시 돌리면 남은 것만 받는다) · 2 = 인자 오류 · 3 = 다른 받기가 돌고 있다.
 */
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { pdfStorageDir } from "@/papers/pdf-file";
import { ARXIV_MIN_GAP_MS, REFETCH_PDFS_LOCK_KEY, refetchMissingPdfs, type RefetchReport } from "@/papers/refetch-pdfs";

/** 이 연결 이름으로 붙는다(운영 로그·pg_stat_activity에서 알아보게). */
const APPLICATION_NAME = "ah-refetch-pdfs";

function log(msg: string) {
  console.log(`[refetch-pdfs ${new Date().toISOString()}] ${msg}`);
}

const mb = (n: number): string => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)}GB` : `${(n / 1024 ** 2).toFixed(1)}MB`);

/** --apply · --limit N(또는 --limit=N). 그 밖은 거부. */
function parseArgs(argv: string[]): { apply: boolean; limit: number | null } | string {
  let apply = false;
  let limit: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") apply = true;
    else if (a === "--limit" || a.startsWith("--limit=")) {
      const raw = a === "--limit" ? argv[++i] : a.slice("--limit=".length);
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) return `--limit 뒤에는 1 이상의 정수(받은 값: ${raw ?? "없음"})`;
      limit = n;
    } else return `알 수 없는 인자: ${a} — 인자는 --apply · --limit N이다(없으면 셈만)`;
  }
  return { apply, limit };
}

function summary(r: RefetchReport): string[] {
  const out = [`요약 — ${r.apply ? "받기" : "셈만(받지 않았다)"}`];
  out.push(`  대상(pdf_path 있음) ${r.total}편 · 이 기기에 이미 있음 ${r.present} · 없음 ${r.missing}`
    + (r.withoutPath > 0 ? ` · (pdf_path가 빈 ${r.withoutPath}편은 대상 밖)` : ""));
  if (r.apply) out.push(`  받음 ${r.downloaded}편(${mb(r.downloadedBytes)}) · arXiv 요청 ${r.requests}번`);
  else if (r.planned > 0) out.push(`  받을 것 ${r.planned}편 — 요청 사이 ${ARXIV_MIN_GAP_MS / 1000}초라 최소 ${Math.ceil((r.planned * ARXIV_MIN_GAP_MS) / 60_000)}분(받는 시간 별도)`);
  if (r.failed.length > 0) {
    out.push(`  ${r.apply ? "실패" : "받을 수 없음"} ${r.failed.length}편:`);
    for (const f of r.failed) out.push(`    - ${f.paperId}${f.arxivId ? ` arXiv:${f.arxivId}` : ""} — ${f.reason}`);
  }
  if (r.left > 0) out.push(`  이번에 손대지 않음 ${r.left}편(--limit·멈춤)`);
  if (r.stopped) out.push(`  멈춤: ${r.stopped}`);
  if (!r.apply && r.planned > 0) out.push("  다음: `npm run pdfs:refetch -- --apply`로 받는다");
  else if (r.apply && (r.failed.length > 0 || r.left > 0)) out.push("  다시 돌리면 남은 것만 받는다(이미 받은 PDF는 건너뛴다)");
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (typeof args === "string") {
    log(args);
    process.exit(2);
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요(npm run pdfs:refetch가 그렇게 부른다)");
    process.exit(1);
  }
  const storageDir = path.resolve(pdfStorageDir()); // pdf_path에 그대로 적힌다 — 절대 경로로

  // Ctrl-C 한 번 = 지금 논문을 마치고 멈춤 · 두 번 = 바로 끝.
  let stop = false;
  const onSignal = () => {
    if (stop) process.exit(130);
    stop = true;
    log("멈춤 요청 — 지금 논문을 마치고 멈춘다(한 번 더 누르면 바로 끝)");
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  // max 1 — 잠금(세션)이 이 연결에 붙는다.
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: APPLICATION_NAME } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    if (args.apply) {
      const [lock] = await sql<{ ok: boolean }[]>`select pg_try_advisory_lock(${REFETCH_PDFS_LOCK_KEY}) as ok`;
      if (!lock?.ok) {
        log(`다른 PDF 다시 받기가 돌고 있다(advisory ${REFETCH_PDFS_LOCK_KEY}) — 그것이 끝난 뒤 다시`);
        process.exitCode = 3;
        return;
      }
    }
    const report = await refetchMissingPdfs(db, { apply: args.apply, limit: args.limit }, {
      storageDir, log, stopRequested: () => stop,
    });
    for (const line of summary(report)) console.log(line);
    if (report.apply && (report.failed.length > 0 || report.stopped)) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
