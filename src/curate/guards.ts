// 큐레이터 안전장치(개념 층 스펙 §3.2 K5) — "이 개념에 사람 손길이 있는가" 판정 한 벌.
//
// 참이면 apply.ts가 자동 적용을 **제안으로 강등**한다. 사람이 쓴 것을 LLM이 조용히 지우지 않는다는
// 이 리포의 "사람 값 불가침" 정신의 개념 층 판본이다.
//
// ⚠ **이 판정을 거치는 동작은 merge의 from과 rename뿐이다.** split·discard는 K3로 **언제나** 제안이라
// 자동 경로가 없고(강등할 것이 없다), 그래서 apply.ts의 그 두 갈래는 이 함수를 부르지 않는다 —
// 부르면 결과와 무관하게 같은 행이 나오면서 "게이트가 참이라 제안이 됐다"는 거짓 신호만 남는다.
// merge에서도 보는 것은 **사라지는 쪽(from)뿐**이다: to는 링크·절·별칭을 받기만 하고 사람이 쓴 절은
// to 우선 규칙으로 그대로 남으므로 잃을 것이 없다(to를 걸면 잘 큐레이션된 정본에 파편을 못 붙인다).
//
// 세 조건은 층이 다르다 — 절(다형 저장소 entity_sections/entity_revisions)과 개념 이름(개념 층 원장
// method_revisions). 합치는 자리가 여기 하나여야 "어디를 봐야 사람 흔적인가"가 두 벌이 되지 않는다.
//   ① entity_sections.lockedAt(kind=method) — Pass D 게이트와 **같은 컬럼 하나**다(actor='user'가
//      아니다: 잠금 해제된 절은 다시 LLM의 것이라는 schema.ts entity_sections 주석의 계약).
//   ② entity_revisions.action='user_edit'(kind=method) — 잠금을 풀었어도 편집한 사실은 남는다.
//   ③ method_revisions.actor='user' — 사람이 개명했거나 되돌렸다(T6 revert가 이 actor로 쓴다).
//      llm 행은 흔적이 아니다 — 그렇게 세면 첫 자동 병합 뒤 그 개념이 영구히 잠긴다.
//
// 다형 표(entity_sections/entity_revisions)에는 **반드시 entityKind='method'를 건다** — 같은 uuid를
// 쓰는 task/benchmark의 절을 끌어오면 안 된다(merge-method.ts의 같은 계약).
//
// 비용: 개념 하나당 최대 3번의 인덱스 질의. 한 회차 상한이 CURATE_BATCH_MAX(30)라 총량이 작아
// 배치 선조회로 접지 않는다 — 접으면 "세 조건 한 자리" 가독성을 잃는다.
import { and, eq, isNotNull } from "drizzle-orm";
import { entityRevisions, entitySections, methodRevisions } from "@/db/schema";
import type { Db } from "@/db/client";

export async function userTouched(db: Db, methodId: string): Promise<boolean> {
  const locked = await db
    .select({ key: entitySections.sectionKey })
    .from(entitySections)
    .where(and(
      eq(entitySections.entityKind, "method"),
      eq(entitySections.entityId, methodId),
      isNotNull(entitySections.lockedAt),
    ))
    .limit(1);
  if (locked.length > 0) return true;

  const edited = await db
    .select({ id: entityRevisions.id })
    .from(entityRevisions)
    .where(and(
      eq(entityRevisions.entityKind, "method"),
      eq(entityRevisions.entityId, methodId),
      eq(entityRevisions.action, "user_edit"),
    ))
    .limit(1);
  if (edited.length > 0) return true;

  const byUser = await db
    .select({ id: methodRevisions.id })
    .from(methodRevisions)
    .where(and(eq(methodRevisions.methodId, methodId), eq(methodRevisions.actor, "user")))
    .limit(1);
  return byUser.length > 0;
}
