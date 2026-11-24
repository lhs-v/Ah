/**
 * 출처 없는 현 소속 다시 묻기 CLI(저자 스펙 §16.5 — 한 번, 코디네이터 실행) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `sh scripts/mac/run.sh npx tsx --env-file=.env.local scripts/request-affiliation-reverify.ts` = 셈만(읽기만 — 쓰기 0) · 끝에 `--apply`를
 *       붙이면 쓴다.
 * 하는 일(src/verify/author/affiliation-reverify.ts requestAffiliationReverify 한 벌 — 여기는 연결·출력만): ① 서 있는 author_verify 관찰 중 근거에 출처
 * (url·quote)가 없는 것이 있는 저자 ② 지금 소속이 사람 차례로 열려 있는 저자(인박스 소속 카드 — 2026-11-24)에게 갱신 요청을 세운다 —
 * profile_refresh_requested_at = 지금(UTC 벽시계 — 저자 페이지 [갱신] 버튼·refresh API와 같은 값) · verify_attempts = 0. 정체성 검증 전·모호 저자와 이미
 * 요청이 서 있는 저자는 건너뛰고 센다. verify.author 잡이 ①은 refresh 회차로 집어 출처 있는 소속을 다시 찾고(프롬프트 ap2 — 못 찾으면 출처 없는 옛 값을
 * 거두고 인박스 저자 흐름에 소속 카드를 세운다), ②는 지금 소속만 묻는 짧은 회차로 집는다(저자 스펙 §16.6 — 못 찾으면 카드가 새 시각으로 돌아온다).
 * **데몬을 내리지 않아도 된다**: 이 두 칸만 쓴다 — 웹의 [갱신] 버튼과 같은 쓰기이고, 러너 apply의 refresh 가드가 경쟁을 가린다(다른 백필
 * 스크립트의 데몬 잠금(advisory 7101) 규율은 관계 표·읽기 기록을 통째로 바꾸는 쓰기의 몫이다). 잡 수동 요청은 세우지 않는다(서두르려면 잡 관리의
 * [지금 실행]). 다시 돌리면 이미 요청이 선 저자는 건너뛴다.
 * 출력: 셈 한 덩어리(JSON — unsourcedObservations·authors·awaitingAuthors·skipped*·alreadyRequested·requested·slugs).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — new Date()가 UTC 벽시계로 적힌다(refresh API와 같은 값)
import { requestAffiliationReverify } from "@/verify/author/affiliation-reverify";

function log(msg: string) {
  console.log(`[request-affiliation-reverify ${new Date().toISOString()}] ${msg}`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--apply")) {
    log(`알 수 없는 인자: ${args.join(" ")} — 인자는 --apply 하나다(없으면 셈만)`);
    process.exit(2);
  }
  const apply = args.includes("--apply");
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  log(apply ? "APPLY — 갱신 요청을 세운다" : "DRY-RUN(읽기만 — --apply로 적용)");
  const sql = postgres(url, { max: 1, idle_timeout: 10, connection: { ...PG_CONNECTION, application_name: "request-affiliation-reverify" } });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const r = await requestAffiliationReverify(db, { apply });
    console.log(JSON.stringify(r, null, 2));
    log(`출처 없는 현 소속 관찰 ${r.unsourcedObservations}(${r.authors}명) · 지금 소속 사람 차례 ${r.awaitingAuthors}명 — 요청 ${r.requested}명${apply ? " 세움" : "(셈만)"}`
      + ` · 건너뜀 검증 전 ${r.skippedUnchecked}·모호 ${r.skippedAmbiguous}·이미 요청 ${r.alreadyRequested}`);
    if (!apply) log("셈만 — 쓰기 0");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
