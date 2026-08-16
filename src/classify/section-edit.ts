/**
 * 사용자 절 편집·잠금(Pass D 프런트 Task 3) — `entity_sections`에 쓰는 **두 번째이자 마지막** 경로다
 * (첫째는 notes/ingest-pass-d.ts). 스펙 §6: "저장하면 그 절이 actor='user' · lockedAt 세팅" —
 * **저장이 곧 잠금이다.** 잠긴 절은 Pass D가 건드리지 않는다(게이트가 전 절 잠김을 후보에서 빼고,
 * 인입이 잠긴 절을 스킵 — 둘 다 이미 테스트로 고정).
 *
 * 절 upsert와 user_edit 이력은 **한 트랜잭션**이다(ingestPassD의 원자성과 같은 논리, 방향만 반대):
 * 절만 남으면 페이지는 "내가 수정"으로 바뀌었는데 이력에는 그 흔적이 없고, 이력만 남으면 이력이
 * 일어나지 않은 변경을 주장한다.
 *
 * user 행의 값 계약(schema.ts entityRevisions 주석 — 없던 사실을 만들어 채우지 않는다):
 *   - passDVersion null — 사용자 편집은 어떤 Pass D 버전의 산출도 아니다.
 *   - reviewedPaperIds [] — 사용자는 논문 집합을 검토한 것이 아니다. 이력 계층(entity-history.ts)이
 *     기준선을 "마지막 **LLM** 행"으로 한정하는 것이 이 값에 기댄 계약이다(user 행을 기준선으로
 *     삼으면 []와의 차집합 = 링크 전량이 새 논문으로 오판된다).
 */
import { and, eq } from "drizzle-orm";
import { benchmarks, entityRevisions, entitySections, methods, tasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadEntitySections, type EntityKind, type SectionKey } from "./entity-description";

export type SectionEditResult = { ok: true } | { ok: false; error: string };

/**
 * 엔티티 존재 검증. entity_sections는 다형이라 FK가 없다 — "참조 무결성은 애플리케이션 층에 있다"
 * (entity-description.ts 도크)는 계약에서, 이 검증이 없으면 API가 아무 uuid로나 유령 절·이력을
 * 만든다(kind가 어긋난 uuid 포함 — kind 필터가 곧 무결성이므로 kind에 맞는 테이블만 본다).
 */
async function entityExists(db: Db, kind: EntityKind, id: string): Promise<boolean> {
  const rows = kind === "method"
    ? await db.select({ id: methods.id }).from(methods).where(eq(methods.id, id))
    : kind === "task"
      ? await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id))
      : await db.select({ id: benchmarks.id }).from(benchmarks).where(eq(benchmarks.id, id));
  return rows.length > 0;
}

// kind별 명사를 명시 분기로 둔다(템플릿 문자열이 아니라) — 조사(이/가)가 받침에 갈려 한 틀로 못 접는다.
const NOT_FOUND = (kind: EntityKind) =>
  kind === "method" ? "해당 개념이 없습니다"
  : kind === "task" ? "해당 분야가 없습니다"
  : "해당 벤치마크가 없습니다";

export async function saveUserSection(
  db: Db, kind: EntityKind, id: string, key: SectionKey, text: string,
): Promise<SectionEditResult> {
  // 빈 본문(공백뿐 포함) 거부 — "절을 지우고 싶은 것"과 "잠그고 싶은 것"은 다른 행위다.
  // 지우기(절 삭제)는 이 API의 어휘에 없고, 필요해지면 별도 이름으로 만든다(revert처럼).
  if (text.trim() === "") return { ok: false, error: "빈 본문은 저장할 수 없습니다" };
  // 트랜잭션 밖 검증으로 충분한 이유: 세 엔티티 모두 hard delete 경로가 없다(병합도
  // status='merged'로 남는다 — entity-history.ts recentEntityRevisions 주석과 같은 사실).
  // "있다가 사라지는" 경쟁이 없으므로 존재 확인을 쓰기와 묶을 필요가 없다.
  if (!(await entityExists(db, kind, id))) return { ok: false, error: NOT_FOUND(kind) };

  await db.transaction(async (tx) => {
    // before용 현재 절 조회 — 트랜잭션 안에서 읽는 것이 곧 정합이고, 읽기는 로더 하나만 거친다
    // (schema.ts entity_sections 헤더 "새 읽기 경로는 반드시 로더를 거칠 것" — ingestPassD의
    // 재독과 같은 관용구다).
    const cur = (await loadEntitySections(tx, kind, [id])).get(id)?.[key];

    const now = new Date();
    const values = {
      entityKind: kind,
      entityId: id,
      sectionKey: key,
      text,
      actor: "user" as const,
      // 저장이 곧 잠금(§6). 해제는 unlockSection의 몫이라 여기서 조건 없이 세운다.
      lockedAt: now,
      // **명시적 null** — 이 컬럼의 뜻은 "이 텍스트를 만든 버전"(schema.ts 주석)인데 사용자가
      // 다시 쓴 절은 어떤 Pass D 버전의 산출도 아니다. set에서 빼면 기존 LLM 값("d-old" 등)이
      // 남아 그 의미가 거짓이 된다.
      passDVersion: null,
      // defaultNow()는 insert 전용 — upsert에서 손으로 채워야 실제로 갱신된다(ingest-pass-d.ts:121과
      // 같은 함정. set: values로 재사용되어 update 경로에도 실린다).
      updatedAt: now,
    };
    await tx.insert(entitySections).values(values).onConflictDoUpdate({
      target: [entitySections.entityKind, entitySections.entityId, entitySections.sectionKey],
      set: values,
    });

    await tx.insert(entityRevisions).values({
      entityKind: kind,
      entityId: id,
      sectionKey: key,
      // 절이 있었든 없었든 **user_edit 하나다** — create는 "LLM이 처음 만들었다"의 이름이고,
      // 사용자 행위를 둘로 가르면 화면·피드의 라벨("직접 수정")이 원인 아닌 우연(절의 유무)에
      // 갈린다. 있고 없음은 before의 null 여부가 이미 말한다.
      action: "user_edit",
      before: cur?.text ?? null,
      after: text,
      reason: null,
      sourcePaperId: null,
      reviewedPaperIds: [],
      passDVersion: null,
      actor: "user",
    });
  });

  return { ok: true };
}

/**
 * 잠금 해제 — lockedAt만 null. 본문·actor·updatedAt·이력 전부 불변: 내용이 바뀌지 않았으므로
 * 이력 행을 남기지 않는다(no_change조차 아니다 — 검토가 아니라 게이트 문만 다시 연 것이다).
 * 해제 후 상태(actor='user'·lockedAt=null)는 스키마가 예비한 그 상태다 — Pass D 게이트 판정은
 * lockedAt 하나만 본다(schema.ts 컬럼 주석). 단 해제는 게이트 **문만** 연다 — 기준선이 엔티티 단위라
 * 잠긴 동안 다른 절 검토가 전 링크를 기준선에 남겼으면, 새 논문이 붙거나 버전이 오르기 전까지 이 절은
 * 재선정되지 않는다(에디터의 해제 확인 문구가 같은 사실을 말한다).
 */
export async function unlockSection(
  db: Db, kind: EntityKind, id: string, key: SectionKey,
): Promise<SectionEditResult> {
  // 절 부재("해제할 절이 없습니다")와 엔티티 부재를 가른다 — 유령 uuid에는 절 유무를 묻기 전에
  // 엔티티부터 없다고 답하는 것이 정직하다(save와 같은 검증, 같은 문구).
  if (!(await entityExists(db, kind, id))) return { ok: false, error: NOT_FOUND(kind) };
  const updated = await db.update(entitySections)
    .set({ lockedAt: null })
    .where(and(
      eq(entitySections.entityKind, kind),
      eq(entitySections.entityId, id),
      eq(entitySections.sectionKey, key),
    ))
    .returning({ sectionKey: entitySections.sectionKey });
  if (updated.length === 0) return { ok: false, error: "해제할 절이 없습니다" };
  return { ok: true };
}
