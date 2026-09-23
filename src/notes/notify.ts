/**
 * 러너 깨우기 NOTIFY 한 자리(스펙 §7.4·§8.4). 채널은 `NOTE_RUNNER_CHANNEL` 하나, 페이로드는
 * `paper_ready:<id>` · `run:<jobId>` · `resume:<provider>` 셋이다(정본 파서 src/jobs/signals.ts parseSignal — 듣는 쪽은 scripts/note-run.ts 데몬).
 *
 * 왜 `NOTIFY chan, 'payload'`가 아니라 `select pg_notify($1,$2)`인가: NOTIFY 문은 채널·페이로드가
 * **리터럴**이라 파라미터 바인딩이 안 된다 — 문자열로 조립하는 순간 논문 id가 SQL 문법 안으로
 * 들어간다. pg_notify는 보통 함수라 값이 그대로 바인딩된다.
 *
 * 실측(2026-09-19): PGlite에서도 `select pg_notify('note_runner','resume')`가 그대로 돈다
 * (드라이즐 `db.execute(sql`…`)` 경유 확인) — 그래서 테스트가 목 없이 이 경로를 탄다.
 * 웹 서버가 이 모듈을 부르는 것은 규율 위반이 아니다: NOTIFY는 LLM 호출이 아니다(§7.8).
 */
import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { NOTE_RUNNER_CHANNEL } from "@/db/schema";

export async function notifyNoteRunner(db: Db, payload: string): Promise<void> {
  await db.execute(sql`select pg_notify(${NOTE_RUNNER_CHANNEL}, ${payload})`);
}
