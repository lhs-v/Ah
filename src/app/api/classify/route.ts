/**
 * POST /api/classify
 *   { seed: true }         → seedMyAreas + mapAllTasks + proposeTasksForUnclassified → 카운트 반환
 *   { approve: id }        → classifyInbox 행 approved 처리 (unmapped_task→taskAreaMap, unclassified_paper→paperTasks)
 *   { reject: id }         → classifyInbox 행 rejected 처리
 *
 * GET /api/classify
 *   → classifyInbox pending 목록 + 진화 제안 (split/merge)
 *
 * 로직은 모두 my-areas.ts에 위임 — 이 라우트는 얇은 HTTP 어댑터만.
 */
import { NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { db } from "@/db/client";
import { classifyInbox, taskAreaMap, paperTasks, myAreas } from "@/db/schema";
import {
  seedMyAreas,
  mapAllTasks,
  proposeTasksForUnclassified,
  evolutionProposals,
} from "@/classify/my-areas";

export async function GET() {
  const pending = await db
    .select()
    .from(classifyInbox)
    .where(eq(classifyInbox.status, "pending"))
    .orderBy(classifyInbox.createdAt);

  const unmappedTasks = pending.filter((r) => r.kind === "unmapped_task");
  const unclassifiedPapers = pending.filter((r) => r.kind === "unclassified_paper");
  const splitProposals = pending.filter((r) => r.kind === "split_proposal");
  const mergeProposals = pending.filter((r) => r.kind === "merge_proposal");

  return NextResponse.json({
    unmappedTasks,
    unclassifiedPapers,
    splitProposals,
    mergeProposals,
    totalPending: pending.length,
  });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  // ── 시드 실행 ──────────────────────────────────────────────────────────
  if (body?.seed === true) {
    await seedMyAreas(db);
    await mapAllTasks(db);
    await proposeTasksForUnclassified(db);
    await evolutionProposals(db);

    // 카운트 집계
    const allInbox = await db.select().from(classifyInbox);
    const taskAreaRows = await db.select().from(taskAreaMap);
    const areas = await db.select().from(myAreas);

    const unmappedCount = allInbox.filter((r) => r.kind === "unmapped_task" && r.status === "pending").length;
    const unclassifiedCount = allInbox.filter((r) => r.kind === "unclassified_paper" && r.status === "pending").length;
    const splitCount = allInbox.filter((r) => r.kind === "split_proposal" && r.status === "pending").length;
    const mergeCount = allInbox.filter((r) => r.kind === "merge_proposal" && r.status === "pending").length;

    // Area별 매핑 태스크 수
    const areaTaskCounts: Record<string, number> = {};
    for (const area of areas) {
      areaTaskCounts[area.slug] = taskAreaRows.filter((r) => r.myAreaId === area.id).length;
    }

    return NextResponse.json({
      ok: true,
      areas: areas.length,
      mappedTasks: taskAreaRows.length,
      inbox: {
        unmapped: unmappedCount,
        unclassified: unclassifiedCount,
        splitProposals: splitCount,
        mergeProposals: mergeCount,
      },
      areaTaskCounts,
    });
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

    if (row.kind === "unmapped_task") {
      // payload: { taskId, myAreaId? }. myAreaId는 사용자가 승인 시점에 지정 —
      // 실존하는 myAreas 행인지 검증하고, 없으면 400(존재하지 않는 Area로의 매핑 차단).
      const payload = row.payload as { taskId: string; myAreaId?: string };
      if (payload.myAreaId) {
        const areaExists = await db
          .select({ id: myAreas.id })
          .from(myAreas)
          .where(eq(myAreas.id, payload.myAreaId));
        if (areaExists.length === 0) {
          return NextResponse.json({ error: "존재하지 않는 myAreaId" }, { status: 400 });
        }
        await db
          .insert(taskAreaMap)
          .values({ taskId: payload.taskId, myAreaId: payload.myAreaId, source: "inbox" })
          .onConflictDoUpdate({
            target: taskAreaMap.taskId,
            set: { myAreaId: payload.myAreaId, source: "inbox" },
          });
      }
    } else if (row.kind === "unclassified_paper") {
      // payload: { paperId, candidateTaskId }
      const payload = row.payload as { paperId: string; candidateTaskId?: string };
      if (payload.candidateTaskId) {
        // isPrimary=true if 기존 primary가 없을 때
        const existingPrimary = await db
          .select()
          .from(paperTasks)
          .where(and(eq(paperTasks.paperId, payload.paperId), eq(paperTasks.isPrimary, true)));

        await db
          .insert(paperTasks)
          .values({
            paperId: payload.paperId,
            taskId: payload.candidateTaskId,
            isPrimary: existingPrimary.length === 0,
            source: "manual",
          })
          .onConflictDoNothing();
      }
    }
    // split_proposal / merge_proposal: 사용자 확정은 더 복잡한 작업이므로 상태만 변경

    await db
      .update(classifyInbox)
      .set({ status: "approved" })
      .where(eq(classifyInbox.id, id));

    return NextResponse.json({ ok: true, approved: id });
  }

  // ── 거부 ───────────────────────────────────────────────────────────────
  if (typeof body?.reject === "string") {
    const id = body.reject;
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    if (rows.length === 0) {
      return NextResponse.json({ error: "인박스 행 없음" }, { status: 404 });
    }
    if (rows[0].status !== "pending") {
      return NextResponse.json({ error: "이미 처리된 행" }, { status: 409 });
    }
    await db
      .update(classifyInbox)
      .set({ status: "rejected" })
      .where(eq(classifyInbox.id, id));
    return NextResponse.json({ ok: true, rejected: id });
  }

  return NextResponse.json({ error: "seed, approve, reject 중 하나를 지정하세요" }, { status: 400 });
}
