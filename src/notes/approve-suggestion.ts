// note 제안 승인(H-2a §5e) — task_link·concept_link를 기존 매핑 테이블에 착지. area_suggest는 §5e에 따라
// 개별 승인 대상 아님(제외). approveUnclassifiedPaper 패턴 동형(실존 검증 → 삽입 → inbox approved).
import { and, eq } from "drizzle-orm";
import { classifyInbox, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveNewConcepts } from "./concept-dedup";
import { labelFromSlug } from "./label-from-slug";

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
      // C-2③: name은 slug 그대로가 아니라 사람이 읽는 표시명(labelFromSlug) — 칩·정렬 품질.
      .values({ cwcId: null, name: labelFromSlug(slug), slug, origin: "approved" })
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
    // 기존 cwc 링크에 승인이 겹치면 source만 manual로 승격(provenance 기록, G) — isPrimary는
    // set에서 제외해 기존 값 보존(§6b: 승인이 기존 primary 배치를 흔들지 않음).
    .onConflictDoUpdate({
      target: [paperTasks.paperId, paperTasks.taskId],
      set: { source: "manual" },
    });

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

  // active만 대상(D — merged 개념은 죽은 포인터라 승인 링크 대상에서 제외).
  let [method] = await db.select({ id: methods.id }).from(methods)
    .where(and(eq(methods.slug, slug), eq(methods.status, "active")));
  if (!method) {
    if (!isNew) return { ok: false, error: "개념 없음(isNew 아님)" };

    // 승인 시에도 dedup 게이트를 통과시킨다(B — pending 대기 중 다른 개념이 먼저 승인/수확돼
    // prefix 확장 관계가 생겼을 수 있음. §6b: 승인이 파편화를 만들지 않게).
    const activeMethods = await db.select({ slug: methods.slug, name: methods.name, aliases: methods.aliases })
      .from(methods).where(eq(methods.status, "active")).orderBy(methods.slug);
    const [resolved] = resolveNewConcepts([{ slug, reason: "", quotes: [], isNew: true }], activeMethods);

    if (resolved.isNew === false) {
      // dedup이 기존 개념을 찾음 — 새로 만들지 않고 그 개념에 링크.
      [method] = await db.select({ id: methods.id }).from(methods)
        .where(and(eq(methods.slug, resolved.slug), eq(methods.status, "active")));
      if (!method) return { ok: false, error: "개념 생성 실패" };
    } else {
      // 신규 개념 = promoted method(§5e — mentions 승격과 동형). 페이지는 조립식 뷰(H-3)라 여기선 엔티티+링크만.
      const inserted = await db.insert(methods)
        // C-2③: name은 slug 그대로가 아니라 사람이 읽는 표시명(labelFromSlug) — 칩·정렬 품질.
        .values({ cwcId: null, name: labelFromSlug(slug), slug, origin: "promoted", status: "active" })
        .onConflictDoNothing()
        .returning({ id: methods.id });
      // 동시 승인 레이스: 다른 실행이 먼저 만들었으면 returning이 비어 있으니 slug로 재조회(멱등).
      method = inserted[0] ?? (await db.select({ id: methods.id }).from(methods).where(eq(methods.slug, slug)))[0];
      if (!method) return { ok: false, error: "개념 생성 실패" };
    }
  }

  await db.insert(paperMethods)
    .values({ paperId, methodId: method.id, source: "note" })
    .onConflictDoNothing();

  await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}
