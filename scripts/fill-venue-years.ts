/**
 * 실린 해 백필 CLI(2026-11-19 — 한 번, 코디네이터가 돌린다) — dev 서버 없이 tsx로 직접 실행.
 * 실행(프로젝트 루트에서):
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/fill-venue-years.ts`                = 셈만(S2 조회는 하고 DB 쓰기 0)
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/fill-venue-years.ts --limit 20`     = 앞 20편만 셈(시험)
 *   `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/fill-venue-years.ts --apply`        = 쓴다
 * 하는 일은 src/ingest/venue-year-fill.ts fillVenueYears 한 벌이고(대상·갈래·쓰기 = applyS2Venue 한 관문 — 그 파일 머리) 여기는 인자·연결·
 * S2 429 회로·신호·출력만 쥔다. S2 조회는 먼저 묶음 한 번(s2PaperMetaBatch — 같은 칸·같은 해석, 2026-11-19 첫 적용이 한 편씩은 12편째에
 * 429 회로로 멈춰서), 못 받은 논문만 s2 잡과 같은 원천(s2ById·s2ByArxivId — 모듈 단일 큐 1초 간격·429/5xx 재시도)이고 같은 429 회로
 * (S2_429_CIRCUIT — 연속 거절이면 멈춘다)를 건다. **S2 키 한도는 데몬의 s2·authors 잡과 나눠 쓴다**(같은 키 · 프로세스마다 따로 1초 간격) —
 * 그 잡이 도는 중이면 둘 다 429를 더 받는다. 데몬을 내리지 않아도 된다: 쓰기는 논문 한 편씩 applyVenue의 CAS(우선순위 게이트)라 s2 잡의
 * 같은 쓰기와 경쟁해도 깨지지 않는다(다시 돌리면 이미 채운 논문은 대상에서 빠진다).
 * Ctrl-C 한 번 = 지금 논문을 마치고 멈춘 뒤 요약을 찍는다.
 * 출력: 갈래별 수와 예(앞 5편 — 제목 · arXiv · DBLP 키 · 출처 · 해) + 끝에 JSON 한 덩어리. 끝 코드: 0 = 다 됨 · 1 = 멈춤·실패가 있다 · 2 = 인자 오류.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { s2ByArxivId, s2ById, s2PaperMetaBatch, s2RetryCount, resetS2RetryCount } from "@/ingest/semantic-scholar";
import { S2_PACE_MS, s2Circuit } from "@/jobs/runners/harvest";
import { FILL_CLASSES, FILL_CLASS_LABEL, fillVenueYears } from "@/ingest/venue-year-fill";

function log(msg: string) {
  console.log(`[fill-venue-years ${new Date().toISOString()}] ${msg}`);
}

/** --apply · --limit N(또는 --limit=N). 그 밖은 거부. */
function parseArgs(argv: string[]): { apply: boolean; limit: number | null } | string {
  let apply = false;
  let limit: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") apply = true;
    else if (a === "--limit" || a.startsWith("--limit=")) {
      const v = a === "--limit" ? argv[++i] : a.slice("--limit=".length);
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) return `--limit 값이 1 이상의 정수가 아니다: ${v}`;
      limit = n;
    } else return `알 수 없는 인자: ${a} — 인자는 --apply · --limit N 둘이다(없으면 셈만)`;
  }
  return { apply, limit };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (typeof args === "string") { log(args); process.exit(2); }
  const url = process.env.DATABASE_URL;
  if (!url) { log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요"); process.exit(1); }
  log(`${args.apply ? "APPLY — applyS2Venue로 실린 해를 쓴다" : "DRY-RUN(셈만 — DB 쓰기 0, --apply로 적용)"}${args.limit ? ` · 앞 ${args.limit}편` : ""}`);
  let stopRequested = false;
  process.on("SIGINT", () => {
    if (stopRequested) process.exit(1);
    stopRequested = true;
    log("멈춤 요청 — 지금 논문을 마치고 요약을 찍는다(한 번 더 누르면 바로 끝)");
  });
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: "ah-fill-venue-years" } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  resetS2RetryCount();
  const circuit = s2Circuit(s2RetryCount);
  try {
    const r = await fillVenueYears(
      db,
      {
        paper: circuit.guard(s2ById), byArxivId: circuit.guard(s2ByArxivId), batch: s2PaperMetaBatch,
        shouldStop: () => stopRequested || circuit.tripped(), paceMs: S2_PACE_MS,
      },
      { apply: args.apply, limit: args.limit },
    );
    log(`출처는 있는데 실린 해가 없는 논문 ${r.targets}편 — 이번에 본 ${r.seen}편${r.stopped ? "(멈춤 — 남은 논문은 다음에)" : ""} · S2 재시도 ${s2RetryCount()}회`);
    for (const c of FILL_CLASSES) {
      if (r.counts[c] === 0) continue;
      console.log(`  ${FILL_CLASS_LABEL[c]}: ${r.counts[c]}편`);
      for (const e of r.examples[c]) {
        console.log(`    · ${e.title} · arXiv ${e.arxivId ?? "-"} · ${e.venue}${e.year != null ? ` ${e.year}` : ""} · DBLP ${e.dblpKey ?? "-"}${e.note ? ` · ${e.note}` : ""}`);
      }
    }
    if (args.apply) log(`실린 해를 채운 논문 ${r.filled}편(쓰기 뒤 다시 읽어 셈)`);
    else log("셈만 — 쓰기 0");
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
