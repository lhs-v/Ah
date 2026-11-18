/**
 * 팀·기관 이름 저자 한 번 정리 CLI(저자 스펙 §17.7 — 사용자 2026-11-18 승인 · 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/clean-team-authors.ts` = 셈만(같은 트랜잭션을 끝까지 돌리고 되감는다 —
 *       쓰기 0, 수는 적용과 같다) · 끝에 `--apply`를 붙이면 쓴다. `--json`이면 보고 전체를 JSON으로도 찍는다.
 * 하는 일(src/authors/team-cleanup.ts runTeamCleanup 한 벌 — 여기는 연결·확인·출력만): S2가 저자로 실은 팀·기관 이름("OpenAI" · "Qwen Team")의 논문 행을
 * 빼고(행은 남는다 — 서재 저자가 아니게 된다), 팀 이름이 붙어 온 사람("Gemma Team Aishwarya Kamath")의 저자 행 이름을 사람 이름으로 고친다(slug는 그대로).
 * 앞으로 들어오는 목록은 수확(src/ingest/paper-authors.ts writeS2Authors)이 같은 규칙으로 거른다 — 다시 돌리면 0이다.
 * 보고: 논문마다 뺀 팀 이름 · 고친 이름 · 저자 수 앞 → 뒤 · 읽기 원본을 비웠나 · 남은 팀·기관 행 · 같은 이름이 된 저자 행과 합치기 규칙의 판정 ·
 * 사람 수(계열 — positions peopleAt) 앞·뒤.
 * --apply는 러너 데몬 잠금(advisory 7101)을 이 연결로 쥐고, 다른 앱 연결(웹 풀·데몬)이 남아 있으면 멈춘다(printed-backfill acquireBackfillExclusive —
 * merge-duplicate-authors와 같은 규율). 잠금은 이 프로세스가 끝날 때 풀린다.
 * 되돌리기: 통째로는 적용 전 백업(pg_dump). 같은 이름이 된 저자 행은 s2 잡 회차 끝의 합치기 규칙(merge-duplicate-authors와 같은 함수)이 합치거나 인박스에 묻는다.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { acquireBackfillExclusive } from "@/institutions/printed-backfill";
import { runTeamCleanup } from "@/authors/team-cleanup";
import { peopleCountsFor, type PeopleCounts } from "@/authors/people-preview";

/** 이 연결 이름으로 붙는다(acquireBackfillExclusive가 자기 연결은 pid로 뺀다 — 이름은 운영 로그용). */
const APPLICATION_NAME = "ah-clean-team-authors";
/** 사람 수를 보일 기관(이름 — 그 계열 맨 위). 팀·기관 이름 저자가 걸린 계열들. */
const PEOPLE_OF = ["OpenAI", "Google", "Alibaba", "DeepSeek", "Moonshot AI", "NVIDIA", "Physical Intelligence", "Zhipu AI"];

function log(msg: string) {
  console.log(`[clean-team-authors ${new Date().toISOString()}] ${msg}`);
}

const people = (c: PeopleCounts | null): string =>
  c == null ? "(없음)" : `논문에 적힘 ${c.printed} · 온 ${c.arrived} · 간 ${c.departed} · 지금 확인 ${c.confirmedNow}`;

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--apply" && a !== "--json");
  if (unknown.length > 0) {
    log(`알 수 없는 인자: ${unknown.join(" ")} — 인자는 --apply · --json이다(없으면 셈만)`);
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
    if (apply) {
      const ex = await acquireBackfillExclusive(db);
      if (!ex.ok) {
        log(`적용하지 않는다: ${ex.reason}`);
        process.exitCode = 3;
        return;
      }
    }
    const r = await runTeamCleanup(db, { apply, measure: (tx) => peopleCountsFor(tx, PEOPLE_OF) });
    if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
    const removed = r.papers.reduce((s, p) => s + p.bylines.length, 0);
    log(`논문 ${r.papers.length}편 · 뺀 팀·기관 이름 자리 ${removed} · 이름을 고친 저자 행 ${r.renamed.length}`
      + ` · 읽기 원본을 비운 논문 ${r.papers.filter((p) => p.readingCleared).length}`);
    console.log("\n# 논문");
    for (const p of r.papers) {
      const parts = [
        ...(p.bylines.length > 0 ? [`뺌 ${p.bylines.join(", ")}`] : []),
        ...p.labeled.map((l) => `"${l.raw}" → "${l.person}"`),
        `저자 ${p.before} → ${p.after}`,
        ...(p.readingCleared ? ["읽기 원본 비움(다시 읽는다)"] : []),
      ];
      console.log(`- ${p.title ?? p.paperId} — ${parts.join(" · ")}`);
    }
    console.log("\n# 이름을 고친 저자 행(slug 그대로)");
    for (const x of r.renamed) console.log(`- ${x.from} → ${x.to} (/authors/${x.slug})`);
    console.log("\n# 논문 행이 빠진 팀·기관 이름 행(행은 남는다)");
    for (const b of r.bylineAuthors) console.log(`- ${b.name} — 뺀 논문 행 ${b.papers} · 남은 논문 행 ${b.left} (/authors/${b.slug})`);
    if (r.sameName.length > 0) {
      console.log("\n# 같은 이름의 서재 저자 행이 또 있는 사람(s2 잡 회차 끝의 합치기 규칙 판정 미리 보기)");
      for (const s of r.sameName) console.log(`- ${s.name} — ${s.outcome ?? "후보 아님"}${s.pieces.length > 0 ? ` (${s.pieces.join("+")})` : ""}`);
    }
    if (r.measured) {
      console.log("");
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
