/**
 * 대화 포착 원장의 백필 CLI(2026-11-24 0078 — S2의 답을 원장에 · 2026-11-25 0079 — S2가 알아본 arXiv 밖 논문을 서재로) — dev 서버 없이 tsx로 직접 실행.
 * 실행(프로젝트 루트에서, **0079 마이그레이션을 먼저 적용**):
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/backfill-capture-s2.ts --limit 10`  = 앞 10개 ref만 셈(S2 조회는 하고 DB 쓰기 0)
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/backfill-capture-s2.ts`             = 전부 셈
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/backfill-capture-s2.ts --apply`     = 쓴다
 *   `… --apply --recheck-unknown` = S2가 "모름"이라던 제목 ref도 출처 꼬리를 뗀 제목으로 다시 묻는다(2026-11-24 — 꼬리를 붙인 채 물어 못 찾은 ref)
 * 하는 일은 src/capture/s2-backfill.ts backfillCaptureS2 한 벌이다(대상·순서·갈래 — 그 파일 머리 · 묻기는 포착과 같은 identify, 쓰기는 다시 묻기와
 * 같은 settleS2Answer — 알아본 논문은 arXiv 입구 또는 수집 입구 collectPaper로 들인다) — 여기는 인자·연결·S2 429 회로·신호·출력만 쥔다.
 * DOI·알아본 ref는 먼저 묶음 한 번(s2PaperMetaBatch "DOI:…"·S2 id — 같은 칸·같은 해석), 제목은 한 편씩(S2_PACE_MS 간격). 모든 S2 호출에 같은 429 회로
 * (s2Circuit — 연속 거절이면 멈춘다)를 건다. **S2 키 한도는 데몬의 s2·authors 잡과 나눠 쓴다** — 그 잡이 도는 중이면 둘 다 429를 더 받는다.
 * 다시 돌리면 들인 ref(paper_id)와 모른다고 답한 ref(s2_checked_at)는 건너뛴다. 들인 논문의 인입(PDF 받기·서지·임베딩…)은 인입 워커가 잇는다.
 * Ctrl-C 한 번 = 지금 ref를 마치고 멈춘 뒤 요약을 찍는다.
 * 출력: 갈래별 수와 예(앞 5개 — ref · S2 제목 · 해·출처·DOI) + 끝에 JSON 한 덩어리. 끝 코드: 0 = 다 됨 · 1 = 멈춤·실패가 있다 · 2 = 인자 오류.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { s2ByDoi, s2MatchByTitle, s2PaperMetaBatch, s2RetryCount, resetS2RetryCount } from "@/ingest/semantic-scholar";
import { S2_PACE_MS, s2Circuit } from "@/jobs/runners/harvest";
import { BACKFILL_CLASSES, BACKFILL_CLASS_LABEL, backfillCaptureS2 } from "@/capture/s2-backfill";

function log(msg: string) {
  console.log(`[backfill-capture-s2 ${new Date().toISOString()}] ${msg}`);
}

/** --apply · --limit N(또는 --limit=N). 그 밖은 거부. */
function parseArgs(argv: string[]): { apply: boolean; limit: number | null; recheckUnknown: boolean } | string {
  let apply = false;
  let recheckUnknown = false;
  let limit: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") apply = true;
    else if (a === "--recheck-unknown") recheckUnknown = true;
    else if (a === "--limit" || a.startsWith("--limit=")) {
      const v = a === "--limit" ? argv[++i] : a.slice("--limit=".length);
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) return `--limit 값이 1 이상의 정수가 아니다: ${v}`;
      limit = n;
    } else return `알 수 없는 인자: ${a} — 인자는 --apply · --limit N · --recheck-unknown이다(없으면 셈만)`;
  }
  return { apply, limit, recheckUnknown };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (typeof args === "string") { log(args); process.exit(2); }
  const url = process.env.DATABASE_URL;
  if (!url) { log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요"); process.exit(1); }
  log(`${args.apply ? "APPLY — S2가 알아본 논문은 서재에 들이고(arXiv에 없으면 수집 입구 — 공개 PDF가 없으면 서지만 있는 논문), 모르는 논문은 답을 원장에 쓴다" : "DRY-RUN(셈만 — DB 쓰기 0, --apply로 적용)"}${args.limit ? ` · 앞 ${args.limit}개 ref` : ""}${args.recheckUnknown ? " · S2가 모른다던 제목 ref도 다시 묻는다" : ""}`);
  let stopRequested = false;
  process.on("SIGINT", () => {
    if (stopRequested) process.exit(1);
    stopRequested = true;
    log("멈춤 요청 — 지금 ref를 마치고 요약을 찍는다(한 번 더 누르면 바로 끝)");
  });
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: "ah-backfill-capture-s2" } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  resetS2RetryCount();
  const circuit = s2Circuit(s2RetryCount);
  try {
    const r = await backfillCaptureS2(
      db,
      {
        s2MatchByTitle: circuit.guard(s2MatchByTitle), s2ByDoi: circuit.guard(s2ByDoi), batch: circuit.guard(s2PaperMetaBatch),
        shouldStop: () => stopRequested || circuit.tripped(), paceMs: S2_PACE_MS,
      },
      { apply: args.apply, limit: args.limit, log, recheckUnknown: args.recheckUnknown },
    );
    log(`대상 미해결 ref ${r.targets}개(그중 S2가 이미 알아본 ref ${r.known}) — 이번에 본 ${r.seen}개(DOI ${r.byKind.doi} · 제목 ${r.byKind.title} · 묻지 않음 ${r.skipped})`
      + `${r.stopped ? "(멈춤 — 남은 ref는 다음에)" : ""} · S2 재시도 ${s2RetryCount()}회`);
    if (r.batch) log(`묶음: 물은 id ${r.batch.asked} · S2가 아는 id ${r.batch.known}${r.batch.failed ? " · 묶음 실패(DOI는 한 편씩 · 알아본 ref는 원장의 서지로)" : ""}`);
    if (r.fromLedger > 0) log(`원장의 서지로 들인(셈한) ref ${r.fromLedger}개 — 지금의 S2 답을 받지 못했다`);
    for (const c of BACKFILL_CLASSES) {
      if (r.counts[c] === 0) continue;
      console.log(`  ${BACKFILL_CLASS_LABEL[c]}: ${r.counts[c]}개`);
      for (const e of r.examples[c]) console.log(`    · ${e.ref.slice(0, 80)}${e.title ? ` → ${e.title.slice(0, 80)}` : ""}${e.note ? ` · ${e.note}` : ""}`);
    }
    log(args.apply ? "적용 — 서재에 들이고 원장을 이었다(인입은 인입 워커가 잇는다)" : "셈만 — 쓰기 0");
    if (circuit.tripped()) log(`S2 429 회로 — 연속 거절 ${circuit.trippedAt()}건에 멈춤(데몬의 s2·authors 잡과 키 한도를 나눠 쓴다 — 잠시 뒤 다시)`);
    console.log(JSON.stringify({ ...r, examples: undefined }, null, 2));
    process.exitCode = r.stopped || r.counts.failed > 0 ? 1 : 0;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
