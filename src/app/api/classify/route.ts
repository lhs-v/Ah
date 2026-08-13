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
import { and, eq, notInArray } from "drizzle-orm";
import { db } from "@/db/client";
import { classifyInbox, taskAreaMap, myAreas, tasks } from "@/db/schema";
import { NOTE_INBOX_KINDS } from "@/notes/ingest-note";
import { approveNoteTaskLink, approveNoteConceptLink, approveNoteBenchmarkLink, rejectSuggestion } from "@/notes/approve-suggestion";
import {
  seedMyAreas,
  mapAllTasks,
  proposeTasksForUnclassified,
  evolutionProposals,
  approveUnclassifiedPaper,
  reproposeAllPending,
} from "@/classify/my-areas";
import { executeSplit, executeMerge, computeSplitLine } from "@/classify/evolution";
import { ollamaProvider, ollamaAvailable } from "@/llm/ollama";
import { refineAreaName } from "./refine-name";
import { parseApproveOverride } from "./parse-approve-override";

export async function GET() {
  const pending = await db
    .select()
    .from(classifyInbox)
    // H-1: note_* 는 적립만(표시·승인 H-2) — totalPending이 보이지 않는 것을 세면 총량을 속인다(W2-2).
    .where(and(eq(classifyInbox.status, "pending"), notInArray(classifyInbox.kind, [...NOTE_INBOX_KINDS])))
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

    // ── 분화 제안: 분화선 계산 후 executeSplit(TOP_CAP=6 강제·색 자리 없으면 정직 실패·재배치·approved는 executor가 처리) ──
    if (row.kind === "split_proposal") {
      const payload = row.payload as { areaId: string; splitTaskIds?: string[]; dominantName?: string };
      // payload에 분화선이 없으면(제안 생성 시점엔 없음) 지금 결정론적으로 계산해 채운다.
      if (!payload.splitTaskIds || payload.splitTaskIds.length === 0) {
        const line = await computeSplitLine(db, payload.areaId);
        if (!line) {
          return NextResponse.json({ error: "분화할 태스크가 부족합니다" }, { status: 400 });
        }
        payload.splitTaskIds = line.splitTaskIds;
        payload.dominantName = line.dominantName;
        await db.update(classifyInbox).set({ payload }).where(eq(classifyInbox.id, id));
      }
      const res = await executeSplit(db, id);
      if (!res.ok) {
        return NextResponse.json({ error: res.error ?? "분화 실패" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, approved: id, areaId: res.areaId });
    }

    // ── 병합 제안: executeMerge(재배치·merged·approved는 executor가 처리) ──
    if (row.kind === "merge_proposal") {
      const res = await executeMerge(db, id);
      if (!res.ok) {
        return NextResponse.json({ error: res.error ?? "병합 실패" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, approved: id, areaId: res.areaId });
    }

    if (row.kind === "note_task_link" || row.kind === "note_concept_link" || row.kind === "note_benchmark_link") {
      // E-1: 승인 시점 slug·표시명 교정(§9) — body.slug/name 없으면 override undefined(기존 동작 보존).
      // benchmark(벤치마크 엔티티 Task 4)도 같은 override 관문을 지난다 — 교정 규칙이 kind별로 갈리면 안 된다.
      const overrideResult = parseApproveOverride(body);
      if (!overrideResult.ok) return NextResponse.json({ error: overrideResult.error }, { status: 400 });
      const res = row.kind === "note_task_link"
        ? await approveNoteTaskLink(db, id, overrideResult.override)
        : row.kind === "note_concept_link"
          ? await approveNoteConceptLink(db, id, overrideResult.override)
          : await approveNoteBenchmarkLink(db, id, overrideResult.override);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ ok: true, approved: id });
    }
    if (row.kind === "note_area_suggest") {
      return NextResponse.json({ error: "area 제안은 개별 승인 대상이 아닙니다(§5e)" }, { status: 400 });
    }

    if (row.kind === "unmapped_task") {
      // payload: { taskId }. myAreaId는 승인 시점 요청 바디로 지정(UI 드롭다운) — payload 폴백도 허용.
      // 실존하는 myAreas 행인지 검증하고, 없으면 400(존재하지 않는 Area로의 매핑 차단).
      const payload = row.payload as { taskId: string; myAreaId?: string };
      const myAreaId = (typeof body.myAreaId === "string" ? body.myAreaId : undefined) ?? payload.myAreaId;
      if (myAreaId) {
        const areaExists = await db
          .select({ id: myAreas.id })
          .from(myAreas)
          .where(eq(myAreas.id, myAreaId));
        if (areaExists.length === 0) {
          return NextResponse.json({ error: "존재하지 않는 myAreaId" }, { status: 400 });
        }
        await db
          .insert(taskAreaMap)
          .values({ taskId: payload.taskId, myAreaId, source: "inbox" })
          .onConflictDoUpdate({
            target: taskAreaMap.taskId,
            set: { myAreaId, source: "inbox" },
          });
      }
    } else if (row.kind === "unclassified_paper") {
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
    // (split_proposal·merge_proposal은 위에서 executor 호출 후 early return — 여기 도달 안 함)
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
