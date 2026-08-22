// 개념 병합 primitive(H-3a·§5f #2) — from 개념을 to로 병합. paper_methods 재지정(포인터만·논문 행 무접촉)
// + from의 slug/name/aliases를 to.aliases로 흡수(딥링크·재제안 차단) + from status=merged
// + **절·이력 이관**(S-Task A1 · 위험 대장 R1 — 08-05 Minor 5의 "Pass D가 붙기 시작하면" 조건이
// 참이 된 뒤에도 이관이 없어, 병합마다 절(사용자 잠금 절 포함)·이력이 죽은 from 행에 남아
// 화면(loadEntitySections는 살아 있는 엔티티 id로만 조회)에서 소실되던 활성 결함의 수리).
// 절 충돌 정책: to에 같은 sectionKey 절이 있으면 **to 유지**(이 리포의 "사람 값 불가침·비어 있을
// 때만 채움" 정신 — to의 절은 to의 큐레이션이다. from 절은 버리되 그 절을 만든 이력은 이관해
// 흔적을 보존한다), 없으면 from 절 이동(lockedAt·actor·본문·updatedAt 그대로 — 이동은 편집이
// 아니다). 이력(entity_revisions)은 절의 승패와 무관하게 **전량** entityId 재지정(인과 보존 —
// LLM 기준선(reviewedPaperIds)·사용자 편집 흔적이 to의 이력으로 이어진다).
// Area executeMerge(taskAreaMap 재지정) 동형. 트리거(Pass C 제안/수동)는 별도 — 여긴 원자 기계만.
import { and, eq } from "drizzle-orm";
import { entityRevisions, entitySections, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";

type MergeResult = { ok: true } | { ok: false; error: string };

export async function mergeMethod(db: Db, fromId: string, toId: string): Promise<MergeResult> {
  if (fromId === toId) return { ok: false, error: "from==to" };
  const [from] = await db.select().from(methods).where(eq(methods.id, fromId));
  const [to] = await db.select().from(methods).where(eq(methods.id, toId));
  if (!from || !to) return { ok: false, error: "개념 없음" };
  if (from.status === "merged") return { ok: false, error: "from 이미 병합됨" };
  if (to.status === "merged") return { ok: false, error: "to가 병합된 dead target" };

  // 크래시 반쪽 방지 — 쓰기 전부를 원자적으로(유령 활성 개념 창 제거). 가드 select는 트랜잭션 밖(위)에서 이미 완료.
  await db.transaction(async (tx) => {
    // paper_methods 재지정: from을 가리키는 링크를 to로. to에 이미 있으면 onConflictDoNothing 후 from행 삭제.
    const fromLinks = await tx.select().from(paperMethods).where(eq(paperMethods.methodId, fromId));
    for (const l of fromLinks) {
      await tx.insert(paperMethods).values({ paperId: l.paperId, methodId: toId, source: l.source }).onConflictDoNothing();
    }
    await tx.delete(paperMethods).where(eq(paperMethods.methodId, fromId));

    // 절 이관(머리주석의 충돌 정책). entity_sections는 다형(FK 없음 — schema.ts 헤더)이라 모든
    // 조건에 entityKind='method'를 건다 — 같은 uuid를 쓰는 task/benchmark의 절을 끌어오면 안 된다
    // (계약: tests "다형 테이블이라 kind를 건다"). PK가 (kind, entityId, sectionKey)라 이동은
    // update로 충분하고, 충돌 절은 to를 남기고 from 행을 지운다(합치지도 덮지도 않는다).
    const fromSections = await tx.select({ sectionKey: entitySections.sectionKey }).from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, fromId)));
    const toKeys = new Set(
      (await tx.select({ sectionKey: entitySections.sectionKey }).from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, toId))))
        .map((s) => s.sectionKey),
    );
    for (const s of fromSections) {
      const where = and(
        eq(entitySections.entityKind, "method"), eq(entitySections.entityId, fromId),
        eq(entitySections.sectionKey, s.sectionKey),
      );
      if (toKeys.has(s.sectionKey)) {
        await tx.delete(entitySections).where(where); // to 우선 — from 절은 버린다(이력은 아래서 전량 이관)
      } else {
        // entityId만 바꾼다 — updatedAt·lockedAt·actor·passDVersion 전부 보존(이동은 편집이 아니다).
        await tx.update(entitySections).set({ entityId: toId }).where(where);
      }
    }

    // 이력 이관 — 전량 entityId 재지정(인과 보존). 절이 충돌로 버려져도 그 절의 생성·편집 흔적은
    // to의 이력으로 남는다. 다음 회차 Pass D 게이트(llmBaselines)는 to의 이력에서 "마지막 LLM 검토"를
    // 읽게 되고, from의 기준선이 to의 기준선보다 최신이면 그쪽이 이긴다 — 어느 쪽이든 실제로 있었던
    // 검토라 거짓 기준선이 아니다(없던 인과를 만들지 않는 것이 이 이관의 전부다).
    await tx.update(entityRevisions).set({ entityId: toId })
      .where(and(eq(entityRevisions.entityKind, "method"), eq(entityRevisions.entityId, fromId)));

    // alias 흡수: from.slug·name·from.aliases를 to.aliases에 합집합(중복 제거).
    const merged = Array.from(new Set([...(to.aliases ?? []), from.slug, from.name, ...(from.aliases ?? [])].filter(Boolean)));
    await tx.update(methods).set({ aliases: merged }).where(eq(methods.id, toId));
    await tx.update(methods).set({ status: "merged" }).where(eq(methods.id, fromId));
  });
  return { ok: true };
}
