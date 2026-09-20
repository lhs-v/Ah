/**
 * 스펙 §4.D·§10 — 정리(제안) 카드 한 장의 일괄 처리. 논문 하나 몫이 **한 트랜잭션**이다.
 *
 * 이 모듈은 규칙을 새로 쓰지 않는다 — 단건 /api/classify가 부르는 것과 **같은 함수**(approveNoteLink·
 * rejectSuggestion)를 묶음으로 부를 뿐이고, 채널 판정은 기술자(note-channels.ts)가 답한다. 그래서
 * 승인 규칙(dedup 재통과·origin·source·approvedAs·merged 가드)이 화면 경로마다 갈리지 않는다.
 *
 * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 커밋한다. 부분 적용("앞의 셋은 승인됐고 넷째에서
 * 400")은 사람이 같은 카드를 다시 제출할 때 무엇이 남았는지 알 수 없게 만든다 — 그래서 모든 실패는
 * BatchAbort throw로 빠지고 전체가 되돌아간다. 동반 승인(withSiblings) 실패도 같다: 편의 기능이지만
 * "한 트랜잭션"이 계약이라 조용한 부분 적용을 두지 않는다.
 *
 * 해제(unlink)는 링크 삭제 + classify_inbox rejected 행이다(§4.D). 그 행의 형상은 재상정 가드
 * (ingest-note.ts — `kind ∈ NOTE_INBOX_KINDS ∧ status ∈ (pending,rejected)` 행을 payload.paperId로
 * 거르고 `${kind}:${payload.slug}` 집합을 만든다)가 읽는 형상과 **같아야 한다**. 어긋나면 다음 suggest가
 * 방금 해제한 링크를 자동으로 되살린다.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { classifyInbox, paperTasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_KIND_TABLES } from "@/classify/entity-kind-tables";
// slug 형식 관문은 단건 승인과 한 벌을 쓴다(정규식 재선언 금지 — src→@/app import 선례:
// src/insights/paper-next-action.ts의 @/app/nav-back).
import { parseApproveOverride } from "@/app/api/classify/parse-approve-override";
// uuid 관문도 같은 관례로 재수출 없이 그대로 쓴다(events/ack·primary-task와 한 벌) — 형식이 아닌 id가
// 쿼리로 내려가면 Postgres가 `invalid input syntax for type uuid`로 던져 **500**이 된다(M-3).
// 카드가 보내는 값이라 평소엔 안 나지만, 500은 트랜잭션 전체를 고장으로 보고해 사람이 무엇을
// 잘못했는지 못 읽는다(이 파일의 다른 실패는 전부 400/404/409로 말한다).
import { isUuid } from "@/app/api/authors/[id]/author-identity";
import { approveNoteLink, rejectSuggestion } from "./approve-suggestion";
import { NOTE_CHANNELS, noteChannelOfInboxKind, type NoteChannel, type NoteChannelKey } from "./note-channels";
import { pickSuccessorPrimary } from "./primary-successor";

/** unlink의 kind는 채널 키("task"|"concept"|"benchmark") — 인박스 kind가 아니라 채널 축이다(계약 표 그대로). */
export type SuggestionBatchBody = {
  paperId: string;
  approve: Array<{ id: string; slug?: string; name?: string }>;
  reject: Array<{ id: string; reason?: string }>;
  unlink: Array<{ kind: NoteChannelKey; entityId: string }>;
  withSiblings: boolean;
};
export type SuggestionBatchResult =
  | { ok: true; approved: number; rejected: number; unlinked: number; siblings: number }
  | { ok: false; status: 400 | 404 | 409; error: string };

class BatchAbort extends Error {
  constructor(readonly result: Extract<SuggestionBatchResult, { ok: false }>) {
    super(result.error);
  }
}

/** 채널 키 → 기술자. `!`가 안전한 이유는 note-channels.ts의 전수성 트립와이어(_noteChannelExhaustive)다. */
const channelOfKey = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;

/**
 * 카드 로드 + 소속 검증(승인·거절 공통 — 리뷰 라운드 1). 행 없음 404 · 채널 kind가 아님(비링크
 * 인박스·폐지된 구 카드) 400 · **다른 논문의 행** 400. §4.D "타 논문 행은 400"은
 * batch 전체(승인·거절 둘 다)의 제약이다 — 거절만 이 검증을 건너뛰면 `{paperId: A, reject:[다른
 * 논문 B의 pending 행]}`으로 B의 제안을 조용히 죽이고 그 rejected 행이 재상정 가드로 B의
 * (kind,slug)를 영구 차단하는 경로가 열린다(rejectSuggestion은 존재·pending만 보고 소속을 안 본다).
 */
async function loadOwnedProposal(
  tx: Db,
  paperId: string,
  inboxId: string,
): Promise<{ ch: NoteChannel; payload: { paperId?: string; slug?: string } }> {
  // 형식 관문이 먼저다 — uuid가 아닌 id는 아래 where절에서 Postgres가 던져 500이 된다(M-3).
  // 승인·거절 두 갈래가 이 함수를 지나므로 관문도 여기 한 자리면 충분하다.
  if (!isUuid(inboxId)) throw new BatchAbort({ ok: false, status: 400, error: "인박스 id는 uuid 형식이어야 합니다" });
  const [row] = await tx.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) throw new BatchAbort({ ok: false, status: 404, error: "인박스 행 없음" });
  const ch = noteChannelOfInboxKind(row.kind);
  if (!ch) throw new BatchAbort({ ok: false, status: 400, error: "제안 카드가 아닙니다" });
  const payload = row.payload as { paperId?: string; slug?: string };
  // 카드는 논문 하나 몫이다 — 다른 논문의 행이 섞이면 사람이 안 본 것을 승인/거절하게 된다.
  if (payload?.paperId !== paperId) throw new BatchAbort({ ok: false, status: 400, error: "다른 논문의 제안" });
  return { ch, payload };
}

export async function applySuggestionBatch(db: Db, body: SuggestionBatchBody): Promise<SuggestionBatchResult> {
  try {
    return await db.transaction(async (tx): Promise<SuggestionBatchResult> => {
      let approved = 0;
      let rejected = 0;
      let unlinked = 0;
      let siblings = 0;
      // 본문 승인 대상은 동반 승인이 다시 집지 않는다(중복 approveNoteLink = 두 번째는 "이미 처리된 행").
      const touched = new Set(body.approve.map((a) => a.id));
      // 같은 (kind, 최종 slug)를 두 번 승인하면 동반 조회도 두 번 돈다 — 한 번만.
      const siblingKeys = new Set<string>();

      // ── 승인 ────────────────────────────────────────────────────────────────
      for (const item of body.approve) {
        const { ch, payload } = await loadOwnedProposal(tx, body.paperId, item.id);

        const parsed = parseApproveOverride({ slug: item.slug, name: item.name });
        if (!parsed.ok) throw new BatchAbort({ ok: false, status: 400, error: parsed.error });
        const override = parsed.override;

        const res = await approveNoteLink(tx, ch, item.id, override);
        if (!res.ok) throw new BatchAbort({ ok: false, status: 400, error: res.error });
        approved++;

        if (!body.withSiblings) continue;
        // 동반 승인은 **최종 slug**(override 적용 후) 기준이다 — 사람이 교정한 이름으로 묶는 것이
        // "같은 것을 같게" 만드는 유일한 방법이다(원 제안 slug로 묶으면 교정 전 오타끼리 묶인다).
        const finalSlug = override?.slug ?? payload.slug ?? "";
        const key = `${ch.inboxKind}:${finalSlug}`;
        if (finalSlug === "" || siblingKeys.has(key)) continue;
        siblingKeys.add(key);

        const sibRows = await tx
          .select({ id: classifyInbox.id })
          .from(classifyInbox)
          .where(
            and(
              eq(classifyInbox.kind, ch.inboxKind),
              eq(classifyInbox.status, "pending"),
              sql`${classifyInbox.payload}->>'slug' = ${finalSlug}`,
              sql`${classifyInbox.payload}->>'paperId' <> ${body.paperId}`,
            ),
          )
          .orderBy(classifyInbox.createdAt);
        for (const sib of sibRows) {
          if (touched.has(sib.id)) continue;
          touched.add(sib.id);
          const sibRes = await approveNoteLink(tx, ch, sib.id, override);
          if (!sibRes.ok) throw new BatchAbort({ ok: false, status: 400, error: sibRes.error });
          siblings++;
        }
      }

      // ── 거절 ────────────────────────────────────────────────────────────────
      for (const item of body.reject) {
        // 승인과 같은 소속 가드(리뷰 라운드 1) — 다른 논문의 행·채널 밖 kind(폐지된 구 카드 등)는
        // rejectSuggestion에 닿기 전에 400으로 막는다(그 함수는 존재·pending만 보고 소속을 안 본다).
        await loadOwnedProposal(tx, body.paperId, item.id);
        const res = await rejectSuggestion(tx, item.id, item.reason);
        if (!res.ok) throw new BatchAbort({ ok: false, status: res.status === 404 ? 404 : 409, error: res.error });
        rejected++;
      }

      // ── 해제 ────────────────────────────────────────────────────────────────
      for (const item of body.unlink) {
        // 승인·거절과 같은 관문(M-3) — entityId는 엔티티 테이블의 uuid 기본키로 그대로 내려간다.
        if (!isUuid(item.entityId)) {
          throw new BatchAbort({ ok: false, status: 400, error: "entityId는 uuid 형식이어야 합니다" });
        }
        const ch = channelOfKey(item.kind);
        const t = ENTITY_KIND_TABLES[ch.entityKind];
        // 가드 행의 slug는 엔티티에서 읽는다(화면이 보낸 이름을 믿지 않는다 — 가드가 slug로 대조한다).
        const [entity] = await tx
          .select({ slug: t.entity.slug })
          .from(t.entity.table)
          .where(eq(t.entity.id, item.entityId));
        if (!entity) throw new BatchAbort({ ok: false, status: 404, error: "엔티티 없음" });

        const removed = await ch.unlinkAuto(tx, { paperId: body.paperId, entityId: item.entityId });
        if (removed) unlinked++;   // 이미 없던 링크는 세지 않는다(멱등 — 오류도 아니다)

        // 재상정 가드 행. 같은 (kind, paperId, slug)에 pending·rejected가 이미 있으면 새로 만들지 않는다
        // (가드는 둘 다 읽으므로 한 행이면 충분하고, 두 번 누를 때마다 쌓이면 거절 피드가 더러워진다).
        const [guard] = await tx
          .select({ id: classifyInbox.id })
          .from(classifyInbox)
          .where(
            and(
              eq(classifyInbox.kind, ch.inboxKind),
              inArray(classifyInbox.status, ["pending", "rejected"]),
              sql`${classifyInbox.payload}->>'paperId' = ${body.paperId}`,
              sql`${classifyInbox.payload}->>'slug' = ${entity.slug}`,
            ),
          );
        if (!guard) {
          await tx.insert(classifyInbox).values({
            kind: ch.inboxKind,
            status: "rejected",
            payload: { paperId: body.paperId, slug: entity.slug, reason: "unlinked", quotes: [], isNew: false },
          });
        }
      }

      // 주 태스크 승계(리뷰 1 #2) — 자동 primary를 [빼기]로 되돌리면 primary가 0행이 될 수 있고,
      // 그 논문은 지도 Area를 잃는다. 같은 트랜잭션 안에서 남은 링크 하나가 자리를 잇는다.
      // task 해제가 있었을 때만 묻는다(개념·벤치마크 해제는 primary와 무관하다).
      if (body.unlink.some((u) => u.kind === "task")) {
        const rows = await tx
          .select({ taskId: paperTasks.taskId, source: paperTasks.source, isPrimary: paperTasks.isPrimary })
          .from(paperTasks)
          .where(eq(paperTasks.paperId, body.paperId));
        if (rows.length > 0 && !rows.some((r) => r.isPrimary)) {
          const next = pickSuccessorPrimary(rows);
          if (next) {
            await tx
              .update(paperTasks)
              .set({ isPrimary: true })
              .where(and(eq(paperTasks.paperId, body.paperId), eq(paperTasks.taskId, next.taskId)));
          }
        }
      }

      return { ok: true, approved, rejected, unlinked, siblings };
    });
  } catch (e) {
    if (e instanceof BatchAbort) return e.result;
    throw e;
  }
}

// ── 본문 파서(라우트 400의 단일 관문) ───────────────────────────────────────────
export type ParseSuggestionBatchResult = { ok: true; body: SuggestionBatchBody } | { ok: false; error: string };

const BODY_SHAPE_ERROR = "본문 형식이 올바르지 않습니다";
const UNLINK_KEYS: readonly string[] = NOTE_CHANNELS.map((c) => c.key);

/** 없는 배열은 빈 배열(카드가 비는 절을 안 보낸다), 배열 아닌 값은 오류(오타를 조용히 삼키지 않는다). */
function asItems(value: unknown, field: string): unknown[] | { error: string } {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return { error: `${field}는 배열이어야 합니다` };
  return value;
}

export function parseSuggestionBatchBody(raw: unknown): ParseSuggestionBatchResult {
  if (typeof raw !== "object" || raw === null) return { ok: false, error: BODY_SHAPE_ERROR };
  const b = raw as Record<string, unknown>;
  if (typeof b.paperId !== "string" || b.paperId.trim() === "") return { ok: false, error: "paperId가 필요합니다" };

  const approveItems = asItems(b.approve, "approve");
  if (!Array.isArray(approveItems)) return { ok: false, error: approveItems.error };
  const approve: SuggestionBatchBody["approve"] = [];
  for (const it of approveItems) {
    const o = it as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.id !== "string" || o.id === "") {
      return { ok: false, error: "approve 항목에는 id가 필요합니다" };
    }
    approve.push({
      id: o.id,
      slug: typeof o.slug === "string" ? o.slug : undefined,
      name: typeof o.name === "string" ? o.name : undefined,
    });
  }

  const rejectItems = asItems(b.reject, "reject");
  if (!Array.isArray(rejectItems)) return { ok: false, error: rejectItems.error };
  const reject: SuggestionBatchBody["reject"] = [];
  for (const it of rejectItems) {
    const o = it as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.id !== "string" || o.id === "") {
      return { ok: false, error: "reject 항목에는 id가 필요합니다" };
    }
    reject.push({ id: o.id, reason: typeof o.reason === "string" ? o.reason : undefined });
  }

  const unlinkItems = asItems(b.unlink, "unlink");
  if (!Array.isArray(unlinkItems)) return { ok: false, error: unlinkItems.error };
  const unlink: SuggestionBatchBody["unlink"] = [];
  for (const it of unlinkItems) {
    const o = it as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.entityId !== "string" || o.entityId === "") {
      return { ok: false, error: "unlink 항목에는 entityId가 필요합니다" };
    }
    if (typeof o.kind !== "string" || !UNLINK_KEYS.includes(o.kind)) {
      return { ok: false, error: "unlink kind는 task·concept·benchmark 중 하나여야 합니다" };
    }
    unlink.push({ kind: o.kind as NoteChannelKey, entityId: o.entityId });
  }

  return { ok: true, body: { paperId: b.paperId, approve, reject, unlink, withSiblings: b.withSiblings === true } };
}
