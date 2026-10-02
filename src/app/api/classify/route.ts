/**
 * POST /api/classify
 *   { approve: id }        → classifyInbox 행 approved 처리 (**note 링크 채널 3종** — kind enum이 곧 그 3종이다.
 *                            enum 밖 잔존 행(0053 전 DB 가정)은 400)
 *   { reject: id }         → classifyInbox 행 rejected 처리
 *
 * (구 { seed: true } 갈래 — 내 Area 8종 upsert — 는 앵커 묶음에서 은퇴: my_areas·task_area_map이 0054로 사라졌고 앵커는
 *  사용자가 /api/anchors로 고른다. {seed}는 이제 말단 400 — tests/api/classify-route-dispatch.test.ts. 구 GET은 S-Task C에서
 *  제거 — 여정 큐의 잔량·단계 계산은 src/journey/queue.ts가 단일 원천이다.)
 *
 * 로직은 전부 위임한다(notes의 승인·거절) — 이 라우트는 얇은 HTTP 어댑터만.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { classifyInbox } from "@/db/schema";
import { approveNoteLink, rejectSuggestion } from "@/notes/approve-suggestion";
import { noteChannelOfInboxKind } from "@/notes/note-channels";
import { parseApproveOverride } from "./parse-approve-override";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  // (구 refineName 갈래 — Ollama로 Area 이름 다듬기 — 는 2026-09-24 은퇴: 화면 호출처 0·내 Area 층 동결.)

  // ── 승인 ───────────────────────────────────────────────────────────────
  if (typeof body?.approve === "string") {
    const id = body.approve;
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    if (rows.length === 0) {
      return NextResponse.json({ error: "not_found", message: "인박스 행 없음" }, { status: 404 });
    }
    const row = rows[0];
    if (row.status !== "pending") {
      return NextResponse.json({ error: "이미 처리된 행" }, { status: 409 });
    }

    // note 링크 채널 3종(구 kind 3분기 삼항 — E-Task 2에서 채널 기술자 조회로 수렴: 채널이 늘면
    // NOTE_CHANNEL_BY_INBOX_KIND satisfies가 기술자를 강제하고 이 분기는 자동 수용된다).
    // ⚠ 트립와이어: tests/api/classify-route-dispatch.test.ts — 이 분기가 빠지면 카드가 아래
    // 말단으로 떨어져 부작용 없이 거절된다(그 테스트의 존재 이유).
    const noteChannel = noteChannelOfInboxKind(row.kind);
    if (noteChannel) {
      // E-1: 승인 시점 slug·표시명 교정(§9) — body.slug/name 없으면 override undefined(기존 동작 보존).
      // 세 채널이 같은 override 관문을 지난다 — 교정 규칙이 kind별로 갈리면 안 된다.
      const overrideResult = parseApproveOverride(body);
      if (!overrideResult.ok) return NextResponse.json({ error: overrideResult.error }, { status: 400 });
      const res = await approveNoteLink(db, noteChannel, id, overrideResult.override);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ ok: true, approved: id });
    }

    // 말단 — 여기 오는 kind는 enum 밖 **잔존 행**뿐이다(0053이 구 5종 행을 지웠으므로 정상 경로에선 0 — 0053 전 행이 남은
    // DB의 방어). 구 generic-approve처럼 조용히 approved로 삼키지 않고 거절한다 — 부작용 없는 승인이 "처리됐다"고 속이는
    // 것이 이 코드베이스의 금지 패턴이다(그 자리가 note_benchmark_link 누락을 감춘 전례가 있다 — 위 트립와이어).
    return NextResponse.json({ error: "폐지된 카드 종류입니다" }, { status: 400 });
  }

  // ── 거부 ───────────────────────────────────────────────────────────────
  if (typeof body?.reject === "string") {
    const res = await rejectSuggestion(db, body.reject, typeof body.reason === "string" ? body.reason : undefined);
    if (!res.ok) {
      // 404는 오류 계약(감사 B6) — 본체 문장은 message로.
      const fail = res.status === 404 ? { error: "not_found", message: res.error } : { error: res.error };
      return NextResponse.json(fail, { status: res.status });
    }
    return NextResponse.json({ ok: true, rejected: body.reject });
  }

  return NextResponse.json({ error: "approve, reject 중 하나를 지정하세요" }, { status: 400 });
}
