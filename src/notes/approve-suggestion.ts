// note 제안 승인(H-2a §5e) — task_link·concept_link를 기존 매핑 테이블에 착지. area_suggest는 §5e에 따라
// 개별 승인 대상 아님(제외). approveUnclassifiedPaper 패턴 동형(실존 검증 → 삽입 → inbox approved).
import { and, eq } from "drizzle-orm";
import { classifyInbox, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";

type ApproveResult = { ok: true } | { ok: false; error: string };
type NotePayload = { paperId: string; slug: string; isNew?: boolean };

type LoadedNoteRow = { error: string } | { payload: NotePayload };

async function loadNoteRow(db: Db, inboxId: string, kind: "note_task_link" | "note_concept_link"): Promise<LoadedNoteRow> {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { error: "인박스 행 없음" };
  if (row.status !== "pending") return { error: "이미 처리된 행" };
  if (row.kind !== kind) return { error: "kind 불일치" };
  return { payload: row.payload as NotePayload };
}

export async function approveNoteTaskLink(db: Db, inboxId: string): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_task_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, slug, isNew } = loaded.payload;

  let [task] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.slug, slug));
  if (!task) {
    if (!isNew) return { ok: false, error: "태스크 없음(isNew 아님)" };
    const inserted = await db.insert(tasks)
      .values({ cwcId: null, name: slug, slug, origin: "approved" })
      .onConflictDoNothing()
      .returning({ id: tasks.id });
    // 동시 승인 레이스: 다른 실행이 먼저 만들었으면 returning이 비어 있으니 slug로 재조회(멱등).
    task = inserted[0] ?? (await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.slug, slug)))[0];
    if (!task) return { ok: false, error: "태스크 생성 실패" };
  }

  const existingPrimary = await db.select().from(paperTasks)
    .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));
  await db.insert(paperTasks)
    .values({ paperId, taskId: task.id, isPrimary: existingPrimary.length === 0, source: "manual" })
    .onConflictDoNothing();

  await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}

type RejectResult = { ok: true } | { ok: false; status: number; error: string };

/** 인박스 행 거절(모든 kind 공통) + §5d 선택적 사유를 payload.rejectReason에 병합(다음 배치 거절 피드용). */
export async function rejectSuggestion(db: Db, inboxId: string, reason?: string): Promise<RejectResult> {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { ok: false, status: 404, error: "인박스 행 없음" };
  if (row.status !== "pending") return { ok: false, status: 409, error: "이미 처리된 행" };
  const trimmed = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
  const payload = trimmed ? { ...(row.payload as object), rejectReason: trimmed } : row.payload;
  await db.update(classifyInbox).set({ status: "rejected", payload }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}

export async function approveNoteConceptLink(db: Db, inboxId: string): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_concept_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, slug, isNew } = loaded.payload;

  let [method] = await db.select({ id: methods.id }).from(methods).where(eq(methods.slug, slug));
  if (!method) {
    if (!isNew) return { ok: false, error: "개념 없음(isNew 아님)" };
    // 신규 개념 = promoted method(§5e — mentions 승격과 동형). 페이지는 조립식 뷰(H-3)라 여기선 엔티티+링크만.
    const inserted = await db.insert(methods)
      .values({ cwcId: null, name: slug, slug, origin: "promoted", status: "active" })
      .onConflictDoNothing()
      .returning({ id: methods.id });
    // 동시 승인 레이스: 다른 실행이 먼저 만들었으면 returning이 비어 있으니 slug로 재조회(멱등).
    method = inserted[0] ?? (await db.select({ id: methods.id }).from(methods).where(eq(methods.slug, slug)))[0];
    if (!method) return { ok: false, error: "개념 생성 실패" };
  }

  await db.insert(paperMethods)
    .values({ paperId, methodId: method.id, source: "note" })
    .onConflictDoNothing();

  await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}
