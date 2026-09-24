/**
 * 큐레이터 원장 되돌리기(개념 층 스펙 §3.3) — **최신 applied 행 하나**를 되감는다.
 *
 * 저자 identity-revert(원장 행 단위·스택 규율)·기관 alias revert(revert의 revert 409)의 동형이되, 개념은
 * 되돌릴 것이 컬럼 스냅샷 하나가 아니라 **네 갈래**(링크·별칭·절·status)다 — merge 되돌리기는
 * `mergeMethod`(src/notes/merge-method.ts)의 역연산이고, 그 파일의 "to 우선" 규칙과 **대칭**으로 움직인다:
 *   · 링크: evidence.paperIds 중 **to에 아직 있는 것만** from으로(사람이 그 사이 뺀 링크는 되살리지 않는다).
 *     이동은 delete+insert가 아니라 update다 — source·quotes 열이 그대로 따라온다(병합 방향의 quotes 누수는
 *     T2가 mergeMethod에서 고친다 — R2. 되돌리기는 to에 있는 값을 그대로 돌려줄 뿐 없는 값을 만들지 않는다).
 *   · 절: evidence.sectionKeys 중 to에 아직 있는 키만 from으로. **from에 같은 키가 다시 생겼으면 건너뛴다** —
 *     PK가 (kind, entityId, sectionKey)라 그대로 update하면 PK 위반으로 트랜잭션 전체가 날아간다.
 *   · 이력(entity_revisions)은 **옮기지 않는다**(이관된 채 둔다) — 스펙 §3.3. 인과는 되쓰지 않는다.
 *   · 앵커(앵커 묶음 A10): 원장 before의 표지대로 — anchor면 to로 갔던 앵커 행을 from으로 되돌리고(같은 행),
 *     anchor+anchorTo면 to 행은 두고 from을 addAnchor로 다시 올린다(상한 6이 차 있으면 건너뛴다).
 *
 * 병합 대상 to는 **methods.merged_into_id**(from 행)에서 **먼저** 읽는다 — 살아 있는 포인터가 진실이고, jsonb는
 * 적힌 시점에 멈춰 있다(merged_into_id는 T2의 계약이다). 그것이 null일 때만 원장 `after.to`로 **폴백**한다:
 * R8이 merge 행의 after를 `{to, toName}`으로 정본화해 그 키는 더는 T5 사유물이 아니다(라우트의 id 검증도
 * 같은 키를 읽는다 — R20). 둘 다 없거나 가리키는 개념이 실재하지 않으면 409 RESTORE_MISSING.
 * `after.mergedIntoId`는 **금지 키**다(R8) — 읽지 않는다.
 *
 * 반환형에 400이 없다(계약: 404 | 409). uuid 형식 밖 revisionId는 DB에 묻기 전에 **404**로 착지한다
 * (저자 쪽 400 자리) — 형식 400은 라우트의 몫이다.
 */
import { and, desc, eq, gt } from "drizzle-orm";
import { entitySections, methodRevisions, methods, paperMethods, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/app/api/authors/[id]/author-identity";
import { addAnchor, moveAnchorEntity } from "@/anchors/store";

export type RevertMethodResult = { ok: true } | { ok: false; error: string; status: 404 | 409 };

export const REVISION_NOT_FOUND = "되돌릴 원장 행이 없습니다";
export const REVERT_OF_REVERT_ERROR = "되돌리기 행은 다시 되돌릴 수 없습니다 — 새로 병합·개명하세요";
export const NOT_APPLIED_ERROR = "적용된 행만 되돌릴 수 있습니다(제안·무시·이미 되돌린 행 제외)";
export const NEWER_APPLIED_FIRST = "먼저 최신 행을 되돌리세요";
export const UNSUPPORTED_ACTION_ERROR = "분리·폐기는 되돌릴 수 없습니다 — 되돌리기는 병합·개명만";
export const RESTORE_MISSING = "복원할 값이 없는 행입니다(before·병합 대상 포인터 부재)";

/** merge 행의 evidence(T5 소유 형상) — 키가 없거나 타입이 어긋나면 "그 갈래는 되돌릴 것이 없음"으로 읽는다. */
type MergeEvidence = { paperIds?: unknown; sectionKeys?: unknown; aliasesAdded?: unknown };
type SectionKey = (typeof SECTION_KEYS)[number];

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** merge 행의 `after.to`(R8 정본 키) — 없거나 문자열이 아니면 null. `after.mergedIntoId`는 금지 키라 보지 않는다. */
const afterTo = (after: unknown): string | null => {
  const to = (after as { to?: unknown } | null)?.to;
  return typeof to === "string" && to !== "" ? to : null;
};

/**
 * 라우트의 id 일치 검사용(§5 표 1행 · **R7·R20**) — 한 원장 행의 주인은 **둘**이다: 병합된 `from`(`method_id`)과
 * 그것을 흡수한 `to`(`after.to`). 병합 뒤 from 페이지는 리다이렉트로 사라지므로 화면의 [되돌리기]는 언제나
 * **보고 있는 개념**(= to) id로 부른다 — methodId 하나만 비교하면 병합 되돌리기가 **항상 400**이다.
 * 그래서 행 전체를 읽어 둘을 함께 돌려준다. 없는 행·uuid 형식 밖은 null(라우트는 그 경우 본체에 맡겨 404를 낸다).
 * `to`를 푸는 사다리는 본체와 같다: `after.to` → 없으면 from 행의 `merged_into_id`(옛 행·손수 심은 행).
 */
export type RevisionOwner = { methodId: string; to: string | null };

export async function loadRevisionOwner(db: Db, revisionId: unknown): Promise<RevisionOwner | null> {
  if (!isUuid(revisionId)) return null;
  const [row] = await db
    // from 행의 `merged_into_id`를 함께 읽는다 — **본체와 같은 폴백**(수정 라운드 1 M): `after.toName`처럼
    // `after.to`도 옛 행·손수 심은 행에는 없을 수 있고(T9 타임라인이 같은 사정을 폴백 사다리로 푼다),
    // 그때 guard가 `after.to` 하나만 보면 to 페이지의 [되돌리기]가 400으로 막힌다 — 정작 본체
    // (revertMethodRevision)는 살아 있는 포인터로 같은 행을 **200으로 되돌릴 수 있는데도**. 가드가 본체보다
    // 좁으면 누를 수 있는 버튼이 안 눌린다.
    .select({
      methodId: methodRevisions.methodId, after: methodRevisions.after, mergedIntoId: methods.mergedIntoId,
    })
    .from(methodRevisions)
    .leftJoin(methods, eq(methods.id, methodRevisions.methodId))
    .where(eq(methodRevisions.id, revisionId))
    .limit(1);
  if (!row) return null;
  return { methodId: row.methodId, to: afterTo(row.after) ?? row.mergedIntoId };
}

export async function revertMethodRevision(db: Db, revisionId: string): Promise<RevertMethodResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: REVISION_NOT_FOUND };

  return db.transaction(async (tx): Promise<RevertMethodResult> => {
    // `for("update")` — 같은 행에 대한 두 번째 요청(버튼 더블클릭)은 첫 트랜잭션이 끝날 때까지 기다렸다가
    // 갱신된 status('reverted')를 읽고 409로 떨어진다. 잠그지 않으면 둘 다 'applied'를 보고 둘 다 되감는다.
    const [row] = await tx.select().from(methodRevisions).where(eq(methodRevisions.id, revisionId)).limit(1).for("update");
    if (!row) return { ok: false, status: 404, error: REVISION_NOT_FOUND };
    if (row.action === "revert") return { ok: false, status: 409, error: REVERT_OF_REVERT_ERROR };
    if (row.status !== "applied") return { ok: false, status: 409, error: NOT_APPLIED_ERROR };
    if (row.action !== "merge" && row.action !== "rename") {
      return { ok: false, status: 409, error: UNSUPPORTED_ACTION_ERROR };
    }
    // 스택 규율 — 같은 개념에 더 최신 applied 행이 있으면 무쓰기 409. 동률(createdAt 같음)은 가르지 않는다:
    // id는 defaultRandom()이라 삽입 순서를 담지 않고(기관 D16), 한 회차는 같은 개념에 첫 동작만 적용한다(§3.2).
    const [newer] = await tx
      .select({ id: methodRevisions.id })
      .from(methodRevisions)
      .where(and(
        eq(methodRevisions.methodId, row.methodId),
        eq(methodRevisions.status, "applied"),
        gt(methodRevisions.createdAt, row.createdAt),
      ))
      .orderBy(desc(methodRevisions.createdAt))
      .limit(1);
    if (newer) return { ok: false, status: 409, error: NEWER_APPLIED_FIRST };

    if (row.action === "merge") {
      const fromId = row.methodId;
      const [from] = await tx.select().from(methods).where(eq(methods.id, fromId)).limit(1);
      // 살아 있는 포인터가 먼저, 없으면 원장 after.to로 폴백(D-T6-1) — 둘 다 없으면 복원할 곳이 없다.
      const toId = from?.mergedIntoId ?? afterTo(row.after);
      if (!from || toId == null) return { ok: false, status: 409, error: RESTORE_MISSING };
      const [to] = await tx.select().from(methods).where(eq(methods.id, toId)).limit(1);
      // **연쇄 병합·폐기 뒤의 빈 부활 방지**(코디네이터 M): to가 그 사이 다시 다른 개념으로 병합됐거나
      // 폐기됐으면 evidence가 가리키는 링크·절·별칭은 이미 to에 없다 — 되감아도 아무것도 돌아오지 않고
      // 원장만 reverted로 갈린다(A→B 적립 후 B→C 병합 → A 되돌리기). 스택 규율은 `methodId` 그룹 안만
      // 보므로 B의 최신 행이 A의 원장을 막지 못한다 — 그 구멍을 여기서 닫는다. 먼저 B→C를 되돌려야 한다.
      if (!to || to.status === "merged" || to.status === "discarded") {
        return { ok: false, status: 409, error: RESTORE_MISSING };
      }

      const ev = (row.evidence ?? {}) as MergeEvidence;

      // ① 링크 되돌리기(to에 아직 있는 것만)
      const fromPapers = new Set(
        (await tx.select({ paperId: paperMethods.paperId }).from(paperMethods).where(eq(paperMethods.methodId, fromId)))
          .map((l) => l.paperId),
      );
      for (const paperId of strings(ev.paperIds)) {
        const where = and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, toId));
        if (fromPapers.has(paperId)) {
          await tx.delete(paperMethods).where(where); // from에 이미 있다 — 중복을 만들지 않는다
          continue;
        }
        const moved = await tx.update(paperMethods).set({ methodId: fromId }).where(where)
          .returning({ paperId: paperMethods.paperId });
        if (moved.length > 0) fromPapers.add(paperId); // 0행 = 사람이 뺀 링크(건너뜀)
      }

      // ② 흡수한 별칭 제거(to가 원래 갖던 것은 남긴다)
      const added = new Set(strings(ev.aliasesAdded));
      if (added.size > 0) {
        await tx.update(methods)
          .set({ aliases: (to.aliases ?? []).filter((a) => !added.has(a)) })
          .where(eq(methods.id, toId));
      }

      // ③ 절 되돌리기(to에 아직 있고 from에 같은 키가 없을 때만 — 머리주석)
      const fromKeys = new Set(
        (await tx.select({ sectionKey: entitySections.sectionKey }).from(entitySections)
          .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, fromId))))
          .map((s) => s.sectionKey as string),
      );
      const keys = strings(ev.sectionKeys).filter((k): k is SectionKey => (SECTION_KEYS as readonly string[]).includes(k));
      for (const key of keys) {
        if (fromKeys.has(key)) continue;
        await tx.update(entitySections).set({ entityId: fromId }).where(and(
          eq(entitySections.entityKind, "method"),
          eq(entitySections.entityId, toId),
          eq(entitySections.sectionKey, key),
        ));
        fromKeys.add(key);
      }

      // ④ from 되살리기
      await tx.update(methods).set({ status: "active", mergedIntoId: null }).where(eq(methods.id, fromId));

      // ⑤ 앵커 되돌리기 — 원장 before 표지가 병합 때 일어난 일을 말한다(apply.ts anchorMark).
      //   anchor만: from 앵커 행이 to로 옮겨졌다 → 그 행을 from으로. 사람이 그 사이 내렸으면 "none"(무동작 —
      //     되돌리기가 사람의 내림을 되살리지 않는다, ① 링크 규율과 같다).
      //   anchor+anchorTo: to가 원래 앵커라 from 행이 지워졌다 → to 행을 옮기면 병합 전부터 있던 to 앵커를
      //     빼앗으므로 from만 새로 올린다. addAnchor가 상한·중복·active를 본다 — ④ 뒤에 두는 이유(from이 방금
      //     active가 됐다). limit이면 조용히 건너뛴다: 상한은 API 규칙이고 되돌리기도 그 밖으로 나가지 않는다.
      const mark = (row.before ?? {}) as { anchor?: unknown; anchorTo?: unknown };
      if (mark.anchor === true) {
        if (mark.anchorTo === true) await addAnchor(tx, "method", fromId);
        else await moveAnchorEntity(tx, "method", toId, fromId);
      }
    } else {
      // rename 되돌리기 — before의 name·aliases 둘만 되돌린다(slug는 병합 흡수의 열쇠라 개명이 안 건드린다).
      const before = (row.before ?? {}) as { name?: unknown; aliases?: unknown };
      if (typeof before.name !== "string" || before.name.trim() === "") {
        return { ok: false, status: 409, error: RESTORE_MISSING };
      }
      await tx.update(methods)
        .set({ name: before.name, aliases: strings(before.aliases) })
        .where(eq(methods.id, row.methodId));
    }

    // revert 행을 먼저 적립하고(before/after 교환 — 원 행이 "무엇을 무엇으로" 바꿨는지의 거울),
    // 그 id를 **원 행의 revertedBy**에 담는다(R21 · 기관 원장 `reverted_by_id` 동형).
    // 방향이 중요하다: revertedBy는 "이 행은 무엇에 의해 무효가 됐나"이지 "이 행이 무엇을 되돌렸나"가 아니다.
    // 그래서 **revert 행 자신의 revertedBy는 null**이고("아직 무효가 아니다"), 무엇을 되돌렸는지는 그 행의
    // reason(`사용자 되돌리기 #<원 행 id>`)이 말한다. 되돌리기의 되돌리기는 action='revert' 가드가 막는다.
    const [revertRow] = await tx.insert(methodRevisions).values({
      methodId: row.methodId, action: "revert", status: "applied", actor: "user",
      before: row.after, after: row.before, reason: `사용자 되돌리기 #${row.id}`,
      evidence: row.evidence, // revertedBy는 넘기지 않는다 → null
    }).returning({ id: methodRevisions.id });
    // 도달 불가 — 여기까지 왔으면 위의 복원 쓰기가 이미 일어났다. `ok:false`로 돌아가면 호출자는 409를 받는데
    // 트랜잭션은 커밋돼 "거절했다고 말하면서 반쯤 되돌린" 상태가 남는다. throw만이 그 쓰기를 물린다.
    if (!revertRow) throw new Error("revert 원장 행 적립이 0행을 돌려줬다");
    await tx.update(methodRevisions)
      .set({ status: "reverted", revertedBy: revertRow.id })
      .where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}
