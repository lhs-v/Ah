/**
 * POST /api/notes/curate-now — /status [지금 큐레이션](개념 층 §3.1·§5 표).
 *
 * 웹 서버가 하는 일은 NOTIFY 한 줄이다(§7.8 — 웹은 LLM을 부르지 않는다): 후보 수집·판정 1회·적용·
 * job_runs 'curate' 행은 전부 상주 러너의 drain_curate가 한다. 그래서 응답이 200(끝났다)이 아니라
 * **202(받았다)**다 — 화면이 "완료"라고 쓰면 거짓말이 된다.
 *
 * 신호 실패는 삼키지 않는다: run_now와 달리 남는 플래그가 없어(notify.ts notifyCurate 도크) 삼키면
 * 버튼이 아무 일도 안 하고 성공처럼 보인다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { notifyCurate } from "@/notes/notify";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    await notifyCurate(db);
  } catch (e) {
    return NextResponse.json(
      { error: `러너에 신호를 못 보냈습니다: ${String(e instanceof Error ? e.message : e).slice(0, 200)}` },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, queued: true }, { status: 202 });
}
