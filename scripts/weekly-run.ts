/**
 * §10 헤드리스 주간 러너 — dev 서버 없이 tsx로 직접 실행(작업 스케줄러가 호출).
 *
 * 흐름:
 *  ① Docker/DB 기동 확인 — select 1 실패 시 `docker start ah-db-1` 후 폴링(최대 ~30초).
 *  ② 러너 신선도 가드 — job_runs의 마지막 weekly 성공이 6일 이내면 즉시 종료(중복 방지).
 *     "요일이 지나서 켠" 경우도 다음 로그온에서 자동 만회 — 고정 시각은 규칙, 실행은 신선도가 결정.
 *  ③ runWeekly — 개별 스텝·전체를 job_runs로 기록(신선도의 다음 입력).
 *
 * 실행: `npm run ops:weekly`(--env-file=.env.local로 DATABASE_URL 주입). dev 풀(client.ts)과
 * 별개로 전용 풀을 만들어 끝나면 명시적으로 닫는다(스크립트가 매달리지 않게).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options"; // 세션 tz 고정(I-2) — pg-options.ts 도크
import { runWeekly } from "@/ops/run-weekly";
import { lastOkOf } from "@/ops/job-runs";
import { runnerShouldSkip } from "@/ops/schedule";

const DB_CONTAINER = "ah-db-1";

function log(msg: string) {
  console.log(`[weekly-run ${new Date().toISOString()}] ${msg}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** select 1이 될 때까지 — 안 되면 docker start 1회 후 재폴링. 총 ~30초. */
async function ensureDb(sql: ReturnType<typeof postgres>): Promise<boolean> {
  const probe = async () => {
    try {
      await sql`select 1`;
      return true;
    } catch {
      return false;
    }
  };
  if (await probe()) return true;

  log(`DB 무응답 — docker start ${DB_CONTAINER} 시도`);
  try {
    execFileSync("docker", ["start", DB_CONTAINER], { stdio: "ignore" });
  } catch (e) {
    log(`docker start 실패: ${e instanceof Error ? e.message : e}`);
  }
  for (let i = 0; i < 15; i++) {
    await sleep(2000);
    if (await probe()) {
      log(`DB 기동 확인(${(i + 1) * 2}초)`);
      return true;
    }
  }
  return false;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  const sql = postgres(url, { max: 4, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(sql, { schema }) as unknown as Db;

  try {
    if (!(await ensureDb(sql))) {
      log("DB 기동 실패 — 종료(다음 트리거에서 재시도)");
      process.exitCode = 1;
      return;
    }

    const lastWeekly = await lastOkOf(db, "weekly");
    if (runnerShouldSkip(lastWeekly, Date.now())) {
      log(`skip — 마지막 weekly 성공 ${lastWeekly?.toISOString()} (6일 이내, 중복 방지)`);
      return;
    }

    // --dry: 연결·가드 판정까지만(수확·판정 미실행) — 스케줄러 등록 후 배선 확인용.
    if (process.argv.includes("--dry")) {
      log(`dry-run OK — ${lastWeekly ? `마지막 성공 ${lastWeekly.toISOString()}` : "이력 없음"}, 실제라면 실행됨`);
      return;
    }

    log(lastWeekly ? `마지막 성공 ${lastWeekly.toISOString()} — 실행` : "이력 없음 — 최초 실행");
    const result = await runWeekly(db);

    // 부분 실패(스텝 error)는 status 200이라 스케줄러 이력엔 성공으로 뜬다 — 실패 스텝을 로그·exitCode로 노출.
    const steps = (result.body.steps ?? {}) as Record<string, unknown>;
    const failed = Object.entries(steps)
      .filter(([, v]) => v != null && typeof v === "object" && "error" in (v as object))
      .map(([k]) => k);
    if (failed.length > 0) {
      log(`부분 실패 — 스텝 [${failed.join(", ")}] (상세는 /status 실행 이력)`);
      process.exitCode = 1;
    }
    log(`완료 status=${result.status} — ${JSON.stringify(result.body).slice(0, 500)}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
