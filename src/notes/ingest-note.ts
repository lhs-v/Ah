// 파스→검증→저장(H-1 §4) — Pass A는 paper_notes 전량 교체 upsert(트랜잭션),
// Pass B는 인박스 적립만(§0 판단 계층 — 표시·승인은 H-2). 재상정 가드(§5d)는 결정론:
// 같은 (paperId, kind, slug)의 rejected/pending 이 있으면 스킵. LLM 판단이 아니라 대조다.
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { papers, paperNotes, classifyInbox, methods, tasks, paperTasks, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { parsePassAOutput, parsePassBOutput, SUMMARY_KEY, type NoteSections } from "./types";
import { verifyAnchors } from "./verify-anchors";
import { PROMPT_VERSION } from "./prompts";
import { resolveNewConcepts } from "./concept-dedup";

export function sourceHashOf(fullText: string | null): string {
  return createHash("sha256").update(fullText ?? "").digest("hex").slice(0, 32);
}

export async function ingestPassA(
  db: Db,
  paperId: string,
  raw: string,
  meta: { model: string; contextSnapshot: unknown },
): Promise<void> {
  const [paper] = await db.select({ pages: papers.pages, fullText: papers.fullText }).from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);
  const out = parsePassAOutput(raw);
  const sections = {} as NoteSections;
  for (const [key, s] of Object.entries(out.sections))
    (sections as Record<string, unknown>)[key] = { ...s, anchors: verifyAnchors(s.anchors, paper.pages as string[] | null, paper.fullText) };
  // h1-4 A: summary를 sections._summary 특수 키로 저장(마이그레이션 회피). 앵커는 섹션과 동일 검증 파이프.
  //   NOTE_SECTIONS 순회엔 없으므로 그룹·목차·순번에 끼지 않고, note-view가 최상단 리드 블록으로 별도 렌더.
  (sections as Record<string, unknown>)[SUMMARY_KEY] = {
    md: out.summary.md,
    anchors: verifyAnchors(out.summary.anchors, paper.pages as string[] | null, paper.fullText),
  };
  const values = {
    paperId,
    sections,
    signals: out.signals,
    contextSnapshot: meta.contextSnapshot,
    model: meta.model,
    promptVersion: PROMPT_VERSION,
    sourceHash: sourceHashOf(paper.fullText),
    updatedAt: new Date(), // 재생성 추적(H-2) — set: values로 재사용되어 upsert 시에도 갱신
  };
  await db.insert(paperNotes).values(values).onConflictDoUpdate({ target: paperNotes.paperId, set: values });
}

/** note_* 인박스 kind 3종 — 단일 원천(SSOT). 적립은 여기, 노출은 H-2a부터 갈린다:
 *  classify GET(4섹션)은 전량 제외 · status-data(nav 뱃지)는 note_area_suggest만 제외(task_link·concept_link는 포함)
 *  · inbox-data는 note_task_link·note_concept_link를 별도 쿼리로 노출(area_suggest는 §5e에 따라 제외). */
export const NOTE_INBOX_KINDS = ["note_area_suggest", "note_task_link", "note_concept_link"] as const;

const KIND_OF = { area: NOTE_INBOX_KINDS[0], task: NOTE_INBOX_KINDS[1], concept: NOTE_INBOX_KINDS[2] } as const;

/** 적립 건수 반환. 재상정 가드: (paperId, kind, slug) 기존 rejected/pending 존재 시 스킵. */
export async function ingestPassB(db: Db, paperId: string, raw: string): Promise<number> {
  const out = parsePassBOutput(raw);
  // 개념 dedup 게이트(§5f): 신규 개념 제안을 기존 methods와 보수적 대조해 false-new를 기존 링크로 강등.
  const existingMethods = await db.select({ slug: methods.slug, name: methods.name, aliases: methods.aliases }).from(methods).where(eq(methods.status, "active")).orderBy(methods.slug);
  const conceptLinks = resolveNewConcepts(out.conceptLinks, existingMethods.map((m) => ({ slug: m.slug, name: m.name, aliases: m.aliases ?? [] })));
  // 이미 연결된 task/concept 재제안 방지(A-2·§1) — 이 논문의 현재 paperTasks/paperMethods와 대조해 드롭.
  // resolveNewConcepts의 기존-강등 **이후** 적용해, 강등된 slug가 이미 linked면 그것도 드롭한다.
  const linkedTasks = new Set(
    (await db.select({ slug: tasks.slug }).from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)).where(eq(paperTasks.paperId, paperId))).map((r) => r.slug),
  );
  const linkedConcepts = new Set(
    (await db.select({ slug: methods.slug }).from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(paperMethods.paperId, paperId))).map((r) => r.slug),
  );
  const taskLinks = out.taskLinks.filter((p) => !linkedTasks.has(p.slug));
  const conceptLinksNew = conceptLinks.filter((p) => !linkedConcepts.has(p.slug));
  const candidates = [
    ...(out.areaSuggest ? [{ kind: KIND_OF.area, p: out.areaSuggest }] : []),
    ...taskLinks.map((p) => ({ kind: KIND_OF.task, p })),
    ...conceptLinksNew.map((p) => ({ kind: KIND_OF.concept, p })),
  ];
  if (candidates.length === 0) return 0;
  const existing = await db
    .select({ kind: classifyInbox.kind, payload: classifyInbox.payload, status: classifyInbox.status })
    .from(classifyInbox)
    .where(and(inArray(classifyInbox.kind, [...NOTE_INBOX_KINDS]), inArray(classifyInbox.status, ["pending", "rejected"])));
  const seen = new Set(
    existing
      .filter((e) => (e.payload as { paperId?: string })?.paperId === paperId)
      .map((e) => `${e.kind}:${(e.payload as { slug?: string })?.slug ?? ""}`),
  );
  let n = 0;
  for (const c of candidates) {
    if (seen.has(`${c.kind}:${c.p.slug}`)) continue;
    await db.insert(classifyInbox).values({
      kind: c.kind,
      status: "pending",
      payload: { paperId, slug: c.p.slug, reason: c.p.reason, quotes: c.p.quotes, isNew: c.p.isNew === true },
    });
    seen.add(`${c.kind}:${c.p.slug}`); // 같은 출력 안의 동일 (kind,slug) 반복도 차단 — LLM 출력 불신
    n++;
  }
  return n;
}
