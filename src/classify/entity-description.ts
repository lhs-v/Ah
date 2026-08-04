/**
 * 개념(`methods`)·분야(`tasks`) 설명의 두 층을 읽는 단일 접근점.
 *
 * - `description` = **CWC 원천의 정직한 사본**. 주간 재수확(`harvest-cwc.ts`)이 자유롭게 덮어쓴다.
 *   우리가 여기에 쓰면 다음 일요일에 사라진다(`Ah-WeeklyRunner` 03:00).
 * - `curated` = **우리 층**. 재수확이 닿지 않는 `entity_sections`의 `definition` 절에서 온다.
 *   (2026-08-05 이전에는 `methods/tasks.curatedDescription` 컬럼이었다. 컬럼은 Task 3에서 제거되고
 *   그때까지 아무도 읽지 않는다 — 키 이름을 `curated`로 바꾼 것이 "출처가 컬럼이 아니다"의 표시다.)
 *
 * 소비처는 저장소를 직접 읽지 않고 이 함수만 거친다. 이유 ① 저장소가 컬럼→절로 바뀌어도 소비처를
 * 다시 안 고친다(실제로 이 교체에서 화면 코드는 한 줄도 바뀌지 않았다) ② 화면이 출처를 표시할 수
 * 있다("CWC 원문" vs "정리됨").
 */

import { and, eq, inArray } from "drizzle-orm";
import { entitySections } from "@/db/schema";
import type { Db } from "@/db/client";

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

/** 공백만 있는 값은 내용이 아니다 — 빈 문자열이 CWC 폴백을 가리는 것을 막는다. */
function hasContent(value: string | null): value is string {
  return value != null && value.trim() !== "";
}

/** 우리 층 우선, 없으면 CWC 원천, 둘 다 없으면 null. 본문은 원형 그대로(마크다운 보존). */
export function entityDescription(row: DescriptionLayers): ResolvedDescription {
  if (hasContent(row.curated)) return { text: row.curated, source: "curated" };
  if (hasContent(row.description)) return { text: row.description, source: "cwc" };
  return { text: null, source: null };
}

// ── 절 저장소 읽기 ─────────────────────────────────────────────────────────

export type EntityKind = "method" | "task";
export type SectionKey = "definition" | "usage";
export type SectionRow = { text: string; actor: "llm" | "user"; lockedAt: Date | null; updatedAt: Date };
export type EntitySectionMap = Map<string, Partial<Record<SectionKey, SectionRow>>>;

/**
 * 엔티티 id 목록 → 절 맵. 소비처가 절 테이블을 직접 조회하지 않게 하는 단일 진입점.
 *
 * ⚠ `kind`를 반드시 건다. `entity_sections`는 다형(polymorphic)이라 `entityId`가 두 테이블 중
 * 하나를 가리키고 **FK 제약이 없다**(한 컬럼이 두 테이블을 가리킬 수 없어서). 참조 무결성이 DB가
 * 아니라 여기 애플리케이션 층에 있다 — kind를 빼면 method와 task의 절이 조용히 섞인다
 * (계약: tests/classify/entity-description.test.ts "kind가 다르면 섞이지 않는다").
 *
 * 배열을 받는 이유는 목록 소비처가 엔티티마다 한 번씩 조회(N+1)하지 않게 하기 위함이다.
 */
export async function loadEntitySections(db: Db, kind: EntityKind, ids: string[]): Promise<EntitySectionMap> {
  const out: EntitySectionMap = new Map();
  if (ids.length === 0) return out; // inArray(빈 배열)로 DB를 왕복하지 않는다
  const rows = await db
    .select()
    .from(entitySections)
    .where(and(eq(entitySections.entityKind, kind), inArray(entitySections.entityId, ids)));
  for (const r of rows) {
    const e = out.get(r.entityId) ?? {};
    e[r.sectionKey] = { text: r.text, actor: r.actor, lockedAt: r.lockedAt, updatedAt: r.updatedAt };
    out.set(r.entityId, e);
  }
  return out;
}

/** 출처 배지 문구 단일 원천 — 개념·분야 페이지가 같은 말을 쓰게 한다. */
export function descriptionSourceLabel(source: DescriptionSource | null): string | null {
  if (source === "curated") return "정리됨";
  if (source === "cwc") return "CWC 원문";
  return null;
}
