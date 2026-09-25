/**
 * 자동 링크 해제 한 건(개념 층 자동화 설계 §5) — 구 `src/notes/suggestion-batch.ts`의 **해제 갈래만**
 * 남긴 것이다.
 *
 * 왜 남는가: 정리(suggest) 단계가 폐지되며 승인·거절·동반 승인은 갈 곳이 없어졌다(새 개념은 인입에서
 * 전부 자동 승인된다 — §2.1). 그러나 "묻지 않고 붙은 링크를 사람이 되돌리는 손잡이"는 그대로 필요하고,
 * 자동 승인 뒤로는 오히려 **유일한 교정 수단**이다. 그 손잡이는 이제 화면 둘에 있다:
 *   · 개념 페이지의 [자동 링크 빼기]  → POST /api/concepts/[id]/unlink { paperId }
 *   · 논문 페이지 태스크 칩의 [빼기]    → POST /api/tasks/[id]/unlink { paperId }
 *
 * 해제 = **링크 삭제 + classify_inbox rejected 행**이다. 그 행의 형상은 재상정 가드
 * (ingest-note.ts — `kind ∈ NOTE_INBOX_KINDS ∧ status ∈ (pending,rejected)` 행을 payload.paperId로
 * 거르고 `${kind}:${payload.slug}` 집합을 만든다)가 읽는 형상과 **같아야 한다**. 어긋나면 다음 suggest가
 * 방금 해제한 링크를 자동으로 되살린다 — 자동 승인 시대에는 그 되살림이 조용하다.
 *
 * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 커밋한다. 중간 가드에서 그냥 return하면 앞선
 * 삭제가 살아남는다 — 그래서 실패는 전부 UnlinkAbort throw로 빠지고 전체가 되돌아간다.
 * ⚠ uuid 관문(M-3): 형식이 아닌 id가 그대로 where절로 내려가면 Postgres가 던져 **500**이 된다.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { classifyInbox, paperTasks, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_KIND_TABLES } from "@/classify/entity-kind-tables";
import { NOTE_CHANNELS, type NoteChannel, type NoteChannelKey } from "./note-channels";
import { pickSuccessorPrimary } from "./primary-successor";
import { isUuid } from "@/lib/uuid";

export type UnlinkAutoLinkInput = { paperId: string; kind: NoteChannelKey; entityId: string };
export type UnlinkAutoLinkResult =
  | { ok: true; unlinked: boolean }
  | { ok: false; status: 400 | 404; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

class UnlinkAbort extends Error {
  constructor(readonly result: Extract<UnlinkAutoLinkResult, { ok: false }>) {
    super(result.error);
  }
}

/** 채널 키 → 기술자. `!`가 안전한 이유는 note-channels.ts의 전수성 트립와이어(_noteChannelExhaustive)다. */
const channelOfKey = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;

/** 오류 명사는 채널마다 다르다(조사·표기가 한 틀로 안 접힌다 — note-channels notFoundError와 같은 이유). */
const ENTITY_NOUN: Record<NoteChannelKey, string> = { task: "태스크", concept: "개념", benchmark: "벤치마크" };

export async function unlinkAutoLink(db: Db, input: UnlinkAutoLinkInput): Promise<UnlinkAutoLinkResult> {
  // 형식 관문은 트랜잭션 **밖**이다 — 열 이유가 없는 요청으로 커넥션을 잡지 않는다(primary-task 관례).
  // 형식 밖 id는 "그런 것이 없다"와 결말이 같으므로 400이 아니라 404다(status 라우트의 같은 판단).
  if (!isUuid(input.paperId)) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
  if (!isUuid(input.entityId)) return { ok: false, status: 404, error: "not_found", message: `${ENTITY_NOUN[input.kind]} 없음` };

  try {
    return await db.transaction(async (tx): Promise<UnlinkAutoLinkResult> => {
      const [paper] = await tx.select({ id: papers.id }).from(papers).where(eq(papers.id, input.paperId));
      if (!paper) throw new UnlinkAbort({ ok: false, status: 404, error: "not_found", message: "논문 없음" });

      const ch = channelOfKey(input.kind);
      const t = ENTITY_KIND_TABLES[ch.entityKind];
      // 가드 행의 slug는 엔티티에서 읽는다(화면이 보낸 이름을 믿지 않는다 — 가드가 slug로 대조한다).
      const [entity] = await tx
        .select({ slug: t.entity.slug })
        .from(t.entity.table)
        .where(eq(t.entity.id, input.entityId));
      if (!entity) throw new UnlinkAbort({ ok: false, status: 404, error: "not_found", message: `${ENTITY_NOUN[input.kind]} 없음` });

      // 이미 없던 링크는 오류가 아니라 false다(두 번 눌러도 안전 — 기술자 도크).
      const unlinked = await ch.unlinkAuto(tx, { paperId: input.paperId, entityId: input.entityId });

      // 재상정 가드 행. 같은 (kind, paperId, slug)에 pending·rejected가 이미 있으면 새로 만들지 않는다
      // (가드는 둘 다 읽으므로 한 행이면 충분하고, 두 번 누를 때마다 쌓이면 거절 피드가 더러워진다).
      const [guard] = await tx
        .select({ id: classifyInbox.id })
        .from(classifyInbox)
        .where(
          and(
            eq(classifyInbox.kind, ch.inboxKind),
            inArray(classifyInbox.status, ["pending", "rejected"]),
            sql`${classifyInbox.payload}->>'paperId' = ${input.paperId}`,
            sql`${classifyInbox.payload}->>'slug' = ${entity.slug}`,
          ),
        );
      if (!guard) {
        await tx.insert(classifyInbox).values({
          kind: ch.inboxKind,
          status: "rejected",
          payload: { paperId: input.paperId, slug: entity.slug, reason: "unlinked", quotes: [], isNew: false },
        });
      }

      // 주 태스크 승계 — 자동 primary를 [빼기]로 되돌리면 primary가 0행이 될 수 있고, 그 논문은
      // 지도 섹터를 잃는다(query2 primaryTaskSlug가 primary 행을 읽는다 — 앵커 소속은 벡터라 무관). 같은 트랜잭션
      // 안에서 남은 링크 하나가 자리를 잇는다. 개념·벤치마크 해제는 primary와 무관하다.
      if (input.kind === "task") {
        const rows = await tx
          .select({ taskId: paperTasks.taskId, source: paperTasks.source, isPrimary: paperTasks.isPrimary })
          .from(paperTasks)
          .where(eq(paperTasks.paperId, input.paperId));
        if (rows.length > 0 && !rows.some((r) => r.isPrimary)) {
          const next = pickSuccessorPrimary(rows);
          if (next) {
            await tx
              .update(paperTasks)
              .set({ isPrimary: true })
              .where(and(eq(paperTasks.paperId, input.paperId), eq(paperTasks.taskId, next.taskId)));
          }
        }
      }

      return { ok: true, unlinked };
    });
  } catch (e) {
    if (e instanceof UnlinkAbort) return e.result;
    throw e;
  }
}
