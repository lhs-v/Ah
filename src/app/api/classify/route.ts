/**
 * POST /api/classify
 *   { seed: true }         → seedMyAreas만(구 mapAllTasks·proposeTasksForUnclassified·evolutionProposals
 *                            호출은 인박스 여정 사이클에서 폐지 — 화면과 함께 생산도 끊는다)
 *   { approve: id }        → classifyInbox 행 approved 처리 (unclassified_paper→paperTasks, note 링크 3종)
 *   { reject: id }         → classifyInbox 행 rejected 처리
 *
 * (구 GET은 S-Task C에서 제거 — 소비자 0 실측(인박스 화면은 SSR 로더 사용, fetch는 전부 POST).
 *  여정 큐의 잔량·단계 계산은 src/journey/queue.ts가 단일 원천이다.)
 *
 * 로직은 모두 my-areas.ts에 위임 — 이 라우트는 얇은 HTTP 어댑터만.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { classifyInbox, taskAreaMap, myAreas } from "@/db/schema";
import { approveNoteLink, rejectSuggestion } from "@/notes/approve-suggestion";
import { noteChannelOfInboxKind } from "@/notes/note-channels";
import {
  seedMyAreas,
  approveUnclassifiedPaper,
  reproposeAllPending,
} from "@/classify/my-areas";
import { ollamaProvider, ollamaAvailable } from "@/llm/ollama";
import { refineAreaName } from "./refine-name";
import { parseApproveOverride } from "./parse-approve-override";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  // ── Area 이름 다듬기 (E-4 §7): Ollama로 2~4자 한국어명 제안(적용은 사용자 — 인박스 아님, 즉시 제안만) ──
  if (typeof body?.refineName === "string") {
    const areaId = body.refineName;
    const provider = (await ollamaAvailable()) ? ollamaProvider() : null;
    const result = await refineAreaName(db, areaId, provider);
    return NextResponse.json(result.body, { status: result.status });
  }

  // ── pending unclassified 후보 재계산 (새 다수결 로직) ─────────────────────
  if (body?.reproposeAll === true) {
    const result = await reproposeAllPending(db);
    return NextResponse.json({ ok: true, updated: result.updated, sample: result.sample });
  }

  // ── 시드 실행(§6.1 폐지 후): 내 Area 8종 upsert만. 미매핑·미분류·분화/병합 적립은 없다 —
  //    화면(구 ①③ 절)과 함께 생산도 끊었다. 내 Area 층 자체는 사이클 2(앵커 묶음)까지 동결.
  if (body?.seed === true) {
    await seedMyAreas(db);
    const areas = await db.select().from(myAreas);
    return NextResponse.json({ ok: true, areas: areas.length });
  }

  // ── 승인 ───────────────────────────────────────────────────────────────
  if (typeof body?.approve === "string") {
    const id = body.approve;
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    if (rows.length === 0) {
      return NextResponse.json({ error: "인박스 행 없음" }, { status: 404 });
    }
    const row = rows[0];
    if (row.status !== "pending") {
      return NextResponse.json({ error: "이미 처리된 행" }, { status: 409 });
    }

    if (row.kind === "split_proposal" || row.kind === "merge_proposal" || row.kind === "unmapped_task") {
      // 인박스 여정 사이클에서 폐지된 카드(§6.1). 구 행은 DB에 남아 있을 수 있으므로 조용히 approved로
      // 삼키지 않고 거절한다 — 부작용 없는 승인이 "처리됐다"고 속이는 것이 이 코드베이스의 금지 패턴이다.
      return NextResponse.json({ error: "폐지된 카드 종류입니다(인박스 여정 사이클)" }, { status: 400 });
    }

    // note 링크 채널 3종(구 kind 3분기 삼항 — E-Task 2에서 채널 기술자 조회로 수렴: 채널이 늘면
    // NOTE_CHANNEL_BY_INBOX_KIND satisfies가 기술자를 강제하고 이 분기는 자동 수용된다).
    // ⚠ 트립와이어: tests/api/classify-route-dispatch.test.ts — 이 분기가 빠지면 카드가 말단
    // generic-approve로 떨어져 부작용 없이 조용히 approved가 된다(그 테스트의 존재 이유).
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
    if (row.kind === "note_area_suggest") {
      return NextResponse.json({ error: "area 제안은 개별 승인 대상이 아닙니다(§5e)" }, { status: 400 });
    }

    if (row.kind === "unclassified_paper") {
      // payload: { paperId, candidateTaskId }. 승인 시점 요청 바디 candidateTaskId 우선(datalist 선택).
      const payload = row.payload as { paperId: string; candidateTaskId?: string };
      const candidateTaskId =
        (typeof body.candidateTaskId === "string" ? body.candidateTaskId : undefined) ?? payload.candidateTaskId ?? null;

      // Fix 1: candidateTaskId 실존 검증 포함 — 없으면 400 {error:"태스크 없음"}
      const approveResult = await approveUnclassifiedPaper(db, id, candidateTaskId);
      if (!approveResult.ok) {
        return NextResponse.json({ error: approveResult.error }, { status: 400 });
      }
      return NextResponse.json({ ok: true, approved: id });
    }
    // 말단 generic-approve — 위 분기에 안 걸린 kind(부작용 없는 상태 전이만 필요한 행)의 자리다.
    await db
      .update(classifyInbox)
      .set({ status: "approved" })
      .where(eq(classifyInbox.id, id));

    return NextResponse.json({ ok: true, approved: id });
  }

  // ── 거부 ───────────────────────────────────────────────────────────────
  if (typeof body?.reject === "string") {
    const res = await rejectSuggestion(db, body.reject, typeof body.reason === "string" ? body.reason : undefined);
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
    return NextResponse.json({ ok: true, rejected: body.reject });
  }

  return NextResponse.json({ error: "seed, approve, reject 중 하나를 지정하세요" }, { status: 400 });
}
