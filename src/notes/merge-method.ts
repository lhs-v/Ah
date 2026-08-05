// 개념 병합 primitive(H-3a·§5f #2) — from 개념을 to로 병합. paper_methods 재지정(포인터만·논문 행 무접촉)
// + from의 slug/name/aliases를 to.aliases로 흡수(딥링크·재제안 차단) + from status=merged.
// Area executeMerge(taskAreaMap 재지정) 동형. 트리거(Pass C 제안/수동)는 별도 — 여긴 원자 기계만.
// ⚠ 08-05 리뷰 Minor 5: entity_sections/entity_revisions(Pass D 절 저장소, schema.ts)는 아직 여기
// 목록에 없다 — Pass D가 아직 안 돌아 절이 존재하지 않기 때문. Pass D가 붙기 시작하면 이 함수는
// from의 절도 to로 옮겨야 한다(지금처럼 두면 병합된 개념의 절이 죽은 from 행에 남고 to는 빈 절로
// 시작한다). 구현은 범위 밖 — 여기 기록만 남긴다.
import { eq } from "drizzle-orm";
import { methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";

type MergeResult = { ok: true } | { ok: false; error: string };

export async function mergeMethod(db: Db, fromId: string, toId: string): Promise<MergeResult> {
  if (fromId === toId) return { ok: false, error: "from==to" };
  const [from] = await db.select().from(methods).where(eq(methods.id, fromId));
  const [to] = await db.select().from(methods).where(eq(methods.id, toId));
  if (!from || !to) return { ok: false, error: "개념 없음" };
  if (from.status === "merged") return { ok: false, error: "from 이미 병합됨" };
  if (to.status === "merged") return { ok: false, error: "to가 병합된 dead target" };

  // 크래시 반쪽 방지 — 4개 쓰기를 원자적으로(유령 활성 개념 창 제거). 가드 select는 트랜잭션 밖(위)에서 이미 완료.
  await db.transaction(async (tx) => {
    // paper_methods 재지정: from을 가리키는 링크를 to로. to에 이미 있으면 onConflictDoNothing 후 from행 삭제.
    const fromLinks = await tx.select().from(paperMethods).where(eq(paperMethods.methodId, fromId));
    for (const l of fromLinks) {
      await tx.insert(paperMethods).values({ paperId: l.paperId, methodId: toId, source: l.source }).onConflictDoNothing();
    }
    await tx.delete(paperMethods).where(eq(paperMethods.methodId, fromId));

    // alias 흡수: from.slug·name·from.aliases를 to.aliases에 합집합(중복 제거).
    const merged = Array.from(new Set([...(to.aliases ?? []), from.slug, from.name, ...(from.aliases ?? [])].filter(Boolean)));
    await tx.update(methods).set({ aliases: merged }).where(eq(methods.id, toId));
    await tx.update(methods).set({ status: "merged" }).where(eq(methods.id, fromId));
  });
  return { ok: true };
}
