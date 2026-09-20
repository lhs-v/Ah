/**
 * 러너 깨우기 NOTIFY 한 자리(스펙 §7.4·§8.4). 채널은 `NOTE_RUNNER_CHANNEL` 하나, 페이로드는
 * `paper_ready:<id>` · `run_now` · `curate` · `resume` 넷뿐이다(듣는 쪽 LISTEN은 T9 데몬).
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

/**
 * 큐레이션 신호(개념 층 §3.1) — /status [지금 큐레이션] 버튼의 입구. 페이로드 리터럴이 여기저기
 * 흩어지지 않게 한 자리에 둔다(듣는 쪽은 note-runner-loop.ts의 parseNotifyPayload).
 *
 * run_now와 달리 **플래그가 없다**(§7.8의 비대칭): 데몬이 꺼져 있던 동안의 버튼 요청은 사라진다.
 * 대가를 감수하는 근거는 R5 — 큐레이션 주기는 데몬이 스스로 재므로(curateDue) 유실의 대가가
 * "다음 주기까지 기다림"이고, 그 대신 컬럼을 하나 안 만든다. 버튼 문구가 이 사실을 그대로 말한다
 * (curate-proposals.tsx). notify 주입은 applyPolicyPatch 관례 — 실 NOTIFY는 테스트에 수신자가 없다.
 */
export async function notifyCurate(
  db: Db,
  deps: { notify?: (db: Db, payload: string) => Promise<void> } = {},
): Promise<{ notified: true }> {
  await (deps.notify ?? notifyNoteRunner)(db, "curate");
  return { notified: true };
}
