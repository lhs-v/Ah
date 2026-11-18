/**
 * 같은 사람 두 저자 행 합치기 CLI(저자 스펙 §17.5 — 사용자 2026-11-18 승인 "근거가 있으면 합치기" · 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/merge-duplicate-authors.ts` = 셈만(같은 트랜잭션을 끝까지 돌리고 되감는다 —
 *       쓰기 0, 수는 적용과 같다) · 끝에 `--apply`를 붙이면 쓴다. `--json`이면 보고 전체를 JSON으로도 찍는다.
 * 하는 일(src/authors/duplicate-run.ts runAuthorDuplicates 한 벌 — s2 잡 회차 끝과 같은 함수, 여기는 연결·확인·출력만): 이름이 이어지는 두 서재
 * 저자 행마다 결정론 규칙(src/authors/duplicates.ts)으로 auto | card | none을 가르고, auto 무리는 정본 하나로 합친다(merge.ts — 논문 행·소속 관찰·
 * S2 id를 옮기고 entity_relations에 author merged_into author · source auto를 적는다). card는 인박스 저자 흐름 카드 표로 간다. 합친 뒤 다시 본다.
 * 보고: 첫 판정의 결과별 수와 예 15개씩 · 합친 행 수 · 카드 수 · 사람 수(OpenAI·Google 계열 — positions peopleAt) 앞·뒤.
 * --apply는 러너 데몬 잠금(advisory 7101)을 이 연결로 쥐고, 다른 앱 연결(웹 풀·데몬)이 남아 있으면 멈춘다(printed-backfill acquireBackfillExclusive —
 * merge-duplicate-institutions와 같은 규율). 잠금은 이 프로세스가 끝날 때 풀린다.
 * 되돌리기: 한 쌍씩 `--undo <관계 id>`(이 스크립트 — 사람 되돌리기와 같은 merge.ts undoAuthorMerge · 인박스 [되돌리기]·API POST /api/authors/merge
 * {action:"undo_merge"}와 같은 길) — 근거에 옮긴 것을 다 적어 두어 정확히 되감는다. 사람이 되돌린 쌍은 규칙이 다시 자동으로 합치지 않는다(카드로 묻는다).
 * 통째로는 적용 전 백업(pg_dump)으로. 이 스크립트가 적은 행은 entity_relations의 kind merged_into · subject_kind author · source auto로 가려진다.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { acquireBackfillExclusive } from "@/institutions/printed-backfill";
import { runAuthorDuplicates } from "@/authors/duplicate-run";
import { undoAuthorMerge } from "@/authors/merge";
import { isUuid } from "@/lib/uuid";
import { peopleCountsFor, type PeopleCounts } from "@/authors/people-preview";
import type { DuplicatePair } from "@/authors/duplicates";

/** 이 연결 이름으로 붙는다(acquireBackfillExclusive가 자기 연결은 pid로 뺀다 — 이름은 운영 로그용). */
const APPLICATION_NAME = "ah-merge-duplicate-authors";
/** 사람 수를 보일 기관(이름 — 그 계열 맨 위). */
const PEOPLE_OF = ["OpenAI", "Google"];
const EXAMPLES = 15;

function log(msg: string) {
  console.log(`[merge-duplicate-authors ${new Date().toISOString()}] ${msg}`);
}

const pairLine = (p: DuplicatePair): string => {
  const e = p.evidence;
  const inst = e.sameInstitution.map((s) => `${s.name} ${s.years[0]}/${s.years[1]}`).join(", ");
  return `${e.names.a} / ${e.names.b} — ${e.match}`
    + ` · 함께 쓴 사람 ${e.closeCoauthors}(큰 논문 ${e.reportCoauthors})`
    + (inst ? ` · 같은 기관 ${inst}` : e.sameOrg ? " · 같은 기관(저자 표시 없는 것 포함)" : "")
    + (e.conflict ? " · 엇갈림" : "") + (e.common.common ? ` · 흔한 이름(${e.common.rows}행·기대 ${e.common.expected})` : "")
    + (e.pieces.length > 0 ? ` · 조각 ${e.pieces.join("+")}` : "");
};

const people = (c: PeopleCounts | null): string =>
  c == null ? "(없음)" : `논문에 적힘 ${c.printed} · 온 ${c.arrived} · 간 ${c.departed} · 지금 확인 ${c.confirmedNow}`;

async function main() {
  const args = process.argv.slice(2);
  const undoAt = args.indexOf("--undo");
  const undoId = undoAt >= 0 ? args[undoAt + 1] : undefined;
  const unknown = args.filter((a, i) => a !== "--apply" && a !== "--json" && !(undoAt >= 0 && (i === undoAt || i === undoAt + 1)));
  if (unknown.length > 0 || (undoAt >= 0 && !isUuid(undoId))) {
    log(`알 수 없는 인자: ${unknown.join(" ") || "--undo 뒤 관계 id"} — 인자는 --apply · --json · --undo <관계 id>다(없으면 셈만)`);
    process.exit(2);
  }
  const apply = args.includes("--apply");
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  log(apply ? "APPLY" : "DRY-RUN(같은 트랜잭션을 되감는다 — --apply로 적용)");

  // max 1 — 잠금(세션)과 트랜잭션이 같은 연결이다.
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: APPLICATION_NAME } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    if (undoId != null) {
      // 한 쌍 되돌리기 — 인박스 [되돌리기]와 같은 작은 한 트랜잭션이라 웹·데몬을 내리지 않는다(사람 되돌리기 — by user).
      const u = await undoAuthorMerge(db, { relationId: undoId, by: "user", at: new Date() });
      log(u.ok ? `되돌림: ${u.absorbedId} ← ${u.canonicalId}(논문 행 ${u.papers})` : `되돌리지 않음: ${u.reason}`);
      if (!u.ok) process.exitCode = 3;
      return;
    }
    if (apply) {
      const ex = await acquireBackfillExclusive(db);
      if (!ex.ok) {
        log(`적용하지 않는다: ${ex.reason}`);
        process.exitCode = 3;
        return;
      }
    }
    const r = await runAuthorDuplicates(db, { apply, measure: (tx) => peopleCountsFor(tx, PEOPLE_OF) });
    if (args.includes("--json")) console.log(JSON.stringify({ ...r, first: { ...r.first, pairs: r.first.pairs.length } }, null, 2));
    log(`서재 저자 ${r.libraryAuthors}행 · 이름이 이어지는 쌍 ${r.first.pairs.length}(같은 논문의 두 저자라 뺀 쌍 ${r.first.coAuthorPairs})`
      + ` · auto ${r.outcomes.auto} · card ${r.outcomes.card} · none ${r.outcomes.none}`);
    for (const outcome of ["auto", "card", "none"] as const) {
      const xs = r.first.pairs.filter((p) => p.outcome === outcome);
      console.log(`\n# ${outcome} 예(${Math.min(EXAMPLES, xs.length)}/${xs.length})`);
      for (const p of xs.slice(0, EXAMPLES)) console.log(`- ${pairLine(p)}`);
    }
    log(`바퀴 ${r.passes} · 합친 행 ${r.merged.length}(옮긴 논문 행 ${r.merged.reduce((s, m) => s + m.papers, 0)}) · 거절 ${r.refused.length} · 인박스 카드 ${r.cards}`);
    for (const x of r.refused) log(`거절 ${x.absorbedId} → ${x.canonicalId}: ${x.reason}`);
    if (r.measured) {
      for (const name of PEOPLE_OF) {
        log(`${name} 사람 수 — 앞: ${people(r.measured.before[name] ?? null)} / 뒤: ${people(r.measured.after[name] ?? null)}`);
      }
    }
    if (!apply) log("셈만 — 되감았다(쓰기 0)");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
