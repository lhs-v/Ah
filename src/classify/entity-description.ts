/**
 * 개념(`methods`)·분야(`tasks`) 설명의 두 층을 읽는 단일 접근점.
 *
 * - `description` = **CWC 원천의 정직한 사본**. cwc 잡 재수확(`harvest-cwc.ts`)이 자유롭게 덮어쓴다.
 *   우리가 여기에 쓰면 다음 cwc 수확 회차(상주 러너의 주기 잡 — 7일)에 사라진다.
 * - `curated` = **우리 층**. 재수확이 닿지 않는 `entity_sections`의 `definition` 절에서 온다.
 *   (2026-08-05 이전에는 `methods/tasks.curated_description` 컬럼이었다. 그 컬럼은 이 절로 이관하고
 *   제거했다(drizzle/0040) — 키 이름이 `curated`인 것이 "출처가 컬럼이 아니다"의 표시다.)
 *
 * 소비처는 저장소를 직접 읽지 않고 이 함수만 거친다. 이유 ① 저장소가 컬럼→절로 바뀌어도 소비처를
 * 다시 안 고친다(실제로 이 교체에서 화면 코드는 한 줄도 바뀌지 않았다) ② 화면이 출처를 표시할 수
 * 있다("CWC 원문" vs "정리됨").
 */

import { and, eq, inArray } from "drizzle-orm";
import { entitySections, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_KIND_TABLES } from "./entity-kind-tables";

export type DescriptionSource = "curated" | "cwc";

/** 두 층의 본문(methods·tasks 공통 형태). `curated`는 컬럼이 아니라 절에서 채워 넘긴다. */
export type DescriptionLayers = {
  description: string | null;
  curated: string | null;
};

export type ResolvedDescription = {
  /** 화면·프롬프트에 쓸 본문. 어느 층에도 내용이 없으면 null. */
  text: string | null;
  /** 그 본문이 어느 층에서 왔는지. text가 null이면 null. */
  source: DescriptionSource | null;
};

/**
 * 공백만 있는 값은 내용이 아니다 — 빈 문자열이 CWC 폴백을 가리는 것을 막는다.
 *
 * export인 이유: Pass D 게이트의 "빈 페이지" 판정(enrich-targets.ts의 isEmptyPage)이 같은 잣대를
 * 써야 하기 때문이다 — 판정이 두 벌이 되면 "화면상 비어 보이는 페이지"와 "정렬상 빈 페이지"가
 * 어긋난다(공백뿐인 절을 화면은 없다고 보는데 정렬은 있다고 보는 식).
 */
export function hasContent(value: string | null | undefined): value is string {
  return value != null && value.trim() !== "";
}

/** 우리 층 우선, 없으면 CWC 원천, 둘 다 없으면 null. 본문은 원형 그대로(마크다운 보존). */
export function entityDescription(row: DescriptionLayers): ResolvedDescription {
  if (hasContent(row.curated)) return { text: row.curated, source: "curated" };
  if (hasContent(row.description)) return { text: row.description, source: "cwc" };
  return { text: null, source: null };
}

// ── 절 저장소 읽기 ─────────────────────────────────────────────────────────

// schema.ts의 entity_sections `entityKind` enum에서 **파생**한다(SECTION_KEYS와 같은 원리 — 값·
// 타입·DDL이 한 원천). 2026-08-22 이전에는 수동 동기 리터럴 유니언이었다("enum 값 export가 없다"가
// 근거였는데, drizzle 컬럼의 `enumValues`가 값·타입을 이미 들고 있어 전제가 사실이 아니었다). 파생으로
// 바꾼 이유는 E-Task 1의 계약이다: schema enum에 kind가 늘면 이 타입이 **즉시** 넓어져 디스패치
// 테이블(entity-kind-tables.ts·entity-kind-ui.ts)의 Record 전수성이 컴파일에서 깨져야 한다 — 수동
// 동기면 여기를 같이 고칠 때까지 전부 침묵한다. 타입만 필요한 소비처(클라 포함)는 여전히 여기서
// type-only로 가져간다 — 이 파일은 어차피 schema 값을 물고 있고, 타입 파생은 컴파일에서 지워진다.
// 전수 **배열**(값)이 필요한 소비처는 entity-kind-tables.ts의 ENTITY_KINDS를 쓴다(같은 enum 파생).
export type EntityKind = (typeof entitySections.entityKind.enumValues)[number];

/**
 * 절 키 타입. 원천은 여기가 아니라 `schema.ts`의 `SECTION_KEYS`이고 이 타입은 거기서 **파생**한다 —
 * 그 배열이 두 테이블의 `section_key` enum도 함께 만든다(값·타입·DDL이 한 줄에서 나온다).
 * 값(배열)이 필요한 곳은 절 목록을 순회하는 쪽이다(Pass D 게이트의 "전 절 잠김" 판정) — 그쪽은
 * `schema.ts`에서 직접 가져간다.
 */
export type SectionKey = (typeof SECTION_KEYS)[number];

/**
 * 절 한 행의 읽기 형태.
 *
 * 컬럼 선택 기준: **읽는 쪽이 화면에 쓰는 값 + Pass D 게이트 판정에 필요한 값**만 노출한다.
 * `passDVersion`은 2026-12-02부터 싣는다 — 첫 독자는 저자·기관 검증기의 규율 다시 쓰기 선별이다(아래 필드 주석). Pass D 재검토 큐잉은
 * 여전히 절이 아니라 `entity_revisions`의 "마지막 LLM 검토"를 본다(schema.ts entityRevisions 헤더의 게이트 규칙).
 * 로더는 `db.select()`로 어차피 전 컬럼을 가져오므로 **필드를 늘려도 쿼리 비용은 그대로다** — 이 타입은
 * 성능이 아니라 노출 범위의 선택이니, 실제 독자가 생기면 늘려도 된다(추측으로 미리 늘리지는 말 것).
 */
export type SectionRow = {
  text: string; actor: "llm" | "user"; lockedAt: Date | null; updatedAt: Date;
  /** 이 글을 만든 프롬프트 버전(no_change·검토는 바꾸지 않는다 — section-write.ts). 독자: 저자·기관 검증기의 규율 다시 쓰기 선별(2026-12-02 —
   *  옛 버전으로 만든 글이 규율을 어기면 한 번 다시 쓴다. 검토 행의 버전이 아니라 글의 버전이라야 갱신 회차가 no_change로 넘긴 옛 글도 잡힌다). */
  passDVersion?: string | null;
};

/** 엔티티 하나 몫의 절들. 없는 절은 키 자체가 없다(빈 문자열이 아니다). */
export type EntitySectionEntry = Partial<Record<SectionKey, SectionRow>>;
export type EntitySectionMap = Map<string, EntitySectionEntry>;

/**
 * 엔티티 id 목록 → 절 맵. 소비처가 절 테이블을 직접 조회하지 않게 하는 단일 진입점.
 *
 * ⚠ `kind`를 반드시 건다. `entity_sections`는 다형(polymorphic)이라 `entityId`가 세 테이블 중
 * 하나를 가리키고 **FK 제약이 없다**(한 컬럼이 여러 테이블을 가리킬 수 없어서). 참조 무결성이 DB가
 * 아니라 여기 애플리케이션 층에 있다 — kind를 빼면 method와 task의 절이 조용히 섞인다
 * (계약: tests/classify/entity-description.test.ts "kind가 다르면 섞이지 않는다").
 *
 * 배열을 받는 이유는 목록 소비처가 엔티티마다 한 번씩 조회(N+1)하지 않게 하기 위함이다.
 */
export async function loadEntitySections(db: Db, kind: EntityKind, ids: string[]): Promise<EntitySectionMap> {
  const out: EntitySectionMap = new Map();
  // ⚠ 지우지 말 것 — 그리고 **테스트로는 이 가드의 존재를 증명할 수 없다**.
  // drizzle 0.45.2의 inArray는 빈 배열에 `sql`false``를 돌려주므로, 가드를 지워도 결과는 똑같이
  // 0행이고 테스트는 초록으로 남는다. 가드가 아끼는 건 결과가 아니라 **DB 왕복 1회**다
  // (`... AND false`도 커넥션을 잡고 서버까지 갔다 온다).
  if (ids.length === 0) return out;
  const rows = await db
    .select()
    .from(entitySections)
    .where(and(eq(entitySections.entityKind, kind), inArray(entitySections.entityId, ids)));
  for (const r of rows) {
    const e = out.get(r.entityId) ?? {};
    e[r.sectionKey] = { text: r.text, actor: r.actor, lockedAt: r.lockedAt, updatedAt: r.updatedAt, passDVersion: r.passDVersion };
    out.set(r.entityId, e);
  }
  return out;
}

/**
 * CWC 원천 행 + 그 엔티티 몫의 절 → 화면용 본문·출처.
 *
 * **"우리 층 = `definition` 절의 text"를 아는 유일한 곳.** 소비처는 절 키를 모르고 이 함수만 부른다 —
 * 모듈 도크가 약속한 "저장소가 바뀌어도 소비처를 다시 안 고친다"가 렌즈 층에서도 지켜지는 지점이다.
 * 우리 층 해석이 바뀌어도(예: `definition`이 비면 `usage` 폴백, 잠긴 절 우선) 여기 한 곳만 고치면 된다.
 *
 * 왜 `definition`인가: 이 자리가 대체하는 것이 CWC의 `description`(= 이 개념/분야가 **무엇인가**)이고,
 * `definition` 절이 같은 질문에 답한다. `usage`(= 내 서재에서 **어떻게 쓰이는가**)는 CWC에 대응하는
 * 원천이 아예 없어 "폴백"이라는 개념이 성립하지 않는다 — 비면 그냥 없는 것이라 이 두 층 결합에
 * 낄 자리가 없고, 화면에서도 별도 자리를 갖는다.
 */
export function descriptionFromSections(
  row: { description: string | null },
  entry: EntitySectionEntry | undefined,
): ResolvedDescription {
  return entityDescription({ description: row.description, curated: entry?.definition?.text ?? null });
}

/**
 * CWC 원천 층의 원문 그 자체. 결합 결과(entityDescription)가 아니라 **가려진 층을 보여줄 때만** 쓴다 —
 * 화면의 접이식 "원문(CWC) 보기"(설계 §6 "우리 층은 원문을 지우는 게 아니라 가린다"). 소비처가
 * methods/tasks 컬럼을 직접 읽지 않게 하는 모듈 계약(파일 도크)의 연장이라 여기 산다.
 */
export async function loadCwcDescription(db: Db, kind: EntityKind, id: string): Promise<string | null> {
  const d = ENTITY_KIND_TABLES[kind];
  // CWC 원천 층이 없는 kind(벤치마크 — benchmarks에 description 컬럼 자체가 없다)는 조회 없이
  // null로 즉답한다: 가려진 원문이 존재하지 않는다는 사실의 답이고, 없는 컬럼을 물을 테이블이
  // 없다. 게이트(enrich-targets)의 cwcDescription null 고정과 같은 판단 — 그 사실 자체는 테이블의
  // cwcDescription: null 항목이 말한다(entity-kind-tables.ts).
  if (d.cwcDescription === null) return null;
  const rows = await db
    .select({ description: d.cwcDescription })
    .from(d.entity.table)
    .where(eq(d.entity.id, id));
  return rows[0]?.description ?? null;
}

/** 출처 배지 문구 단일 원천 — 개념·분야 페이지가 같은 말을 쓰게 한다. */
export function descriptionSourceLabel(source: DescriptionSource | null): string | null {
  if (source === "curated") return "정리됨";
  if (source === "cwc") return "CWC 원문";
  return null;
}
