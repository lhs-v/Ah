/**
 * 같은 이름 중복 기관 합치기 CLI(기관 스펙 §5.5 — 한 번, 사용자 2026-11-16 "합치기" 승인 · 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/merge-duplicate-institutions.ts` = 셈만(같은 트랜잭션을 끝까지 돌리고 되감는다 —
 *       쓰기 0, 수는 적용과 같다) · 끝에 `--apply`를 붙이면 쓴다. `--json`이면 보고 전체를 JSON으로도 찍는다.
 * 하는 일(src/institutions/duplicate-merge.ts runDuplicateMerge 한 벌 — 여기는 연결·확인·출력만): 흡수되지 않은 기관을 비교 키(same-name.ts
 * institutionNameKey)로 묶어 무리마다 정본(서재 링크 → 프로필 → 별칭 → slug 충돌 접미)을 고르고, 나머지를 relations.ts로 정본에 흡수(merged_into ·
 * source user)시킨 뒤 링크를 다시 만든다. 무리 밖의 닮은 쌍(괄호 속만·낱말 순서만 다름)은 합치지 않고 찍기만 한다. 다시 돌리면 아무것도 쓰지 않는다.
 * --apply는 승격 회차(데몬)가 그사이 같은 이름의 새 기관을 만들거나 재구축하지 않게 러너 데몬 잠금(advisory 7101)을 이 연결로 쥐고, 다른 앱
 * 연결(웹 풀·데몬)이 남아 있으면 멈춘다(printed-backfill acquireBackfillExclusive — §15.5·§16.4와 같은 규율). 잠금은 이 프로세스가 끝날 때 풀린다.
 * 되돌리기: 적용 전 백업(pg_dump — §15.5 순서와 같다)으로 되돌린다. 이 스크립트가 적은 행은 entity_relations의 kind merged_into ·
 * source user · evidence.reason = DUPLICATE_MERGE_REASON으로 가려진다(캐시 merged_into_id는 relations.ts가 그 행에서 세운다).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { acquireBackfillExclusive } from "@/institutions/printed-backfill";
import { DUPLICATE_MERGE_APPLICATION_NAME, runDuplicateMerge, type DuplicateMember } from "@/institutions/duplicate-merge";

function log(msg: string) {
  console.log(`[merge-duplicate-institutions ${new Date().toISOString()}] ${msg}`);
}

const member = (m: DuplicateMember): string =>
  `${m.slug}(링크 ${m.links}${m.profiled ? " · 프로필" : ""} · 별칭 ${m.aliases})`;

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

  // max 1 — 잠금(세션)과 트랜잭션이 같은 연결이다. 트랜잭션 안에서 실수로 풀(db)을 쓰면 다른 연결로 새지 않고 멈춘다.
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: DUPLICATE_MERGE_APPLICATION_NAME } });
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
    const r = await runDuplicateMerge(db, { apply });
    if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
    for (const g of r.groups) {
      const before = [g.canonical, ...g.merged, ...g.kept.map((k) => k.member)].map((m) => m.links).join("+");
      console.log(`- ${g.key}\n    정본 ${member(g.canonical)} ← ${g.merged.length > 0 ? g.merged.map(member).join(", ") : "(흡수 없음)"}`
        + `\n    링크 ${before} → 정본 ${g.linksAfter}`
        + g.kept.map((k) => `\n    남김 ${member(k.member)} — ${k.reason}`).join(""));
    }
    for (const b of r.borderline) {
      console.log(`? ${b.why === "paren" ? "괄호 속만 다름" : "낱말 순서만 다름"} — ${b.a.name} [${b.a.slug}] · ${b.b.name} [${b.b.slug}] (합치지 않음)`);
    }
    log(`무리 ${r.groups.length} · 흡수 ${r.mergedRows}행 · 남김 ${r.groups.reduce((s, g) => s + g.kept.length, 0)} · 닮은 쌍(합치지 않음) ${r.borderline.length}`
      + ` · paper_institutions ${r.links.before} → ${r.links.after}`);
    if (r.profiledCanonicalsChanged.length > 0) {
      log(`프로필이 있는 정본의 링크가 바뀜(갱신 요청은 하지 않는다 — 기관 페이지 갱신 버튼): ${r.profiledCanonicalsChanged.join(", ")}`);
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
