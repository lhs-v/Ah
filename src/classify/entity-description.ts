/**
 * 개념(`methods`)·분야(`tasks`) 설명의 두 층을 읽는 단일 접근점.
 *
 * - `description` = **CWC 원천의 정직한 사본**. 주간 재수확(`harvest-cwc.ts`)이 자유롭게 덮어쓴다.
 *   우리가 여기에 쓰면 다음 일요일에 사라진다(`Ah-WeeklyRunner` 03:00).
 * - `curatedDescription` = **우리 층**. 재수확이 건드리지 않는다(계약: `tests/ingest/harvest-cwc.test.ts`).
 *
 * 소비처는 두 컬럼을 직접 읽지 않고 이 함수만 거친다. 이유 ① 후속 보강 패스가 붙어도 소비처를
 * 다시 안 고친다 ② 화면이 출처를 표시할 수 있다("CWC 원문" vs "정리됨").
 */

export type DescriptionSource = "curated" | "cwc";

/** 두 층 컬럼을 가진 행(methods·tasks 공통 형태). 필요한 두 필드만 요구한다. */
export type DescriptionLayers = {
  description: string | null;
  curatedDescription: string | null;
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
  if (hasContent(row.curatedDescription)) return { text: row.curatedDescription, source: "curated" };
  if (hasContent(row.description)) return { text: row.description, source: "cwc" };
  return { text: null, source: null };
}

/** 출처 배지 문구 단일 원천 — 개념·분야 페이지가 같은 말을 쓰게 한다. */
export function descriptionSourceLabel(source: DescriptionSource | null): string | null {
  if (source === "curated") return "정리됨";
  if (source === "cwc") return "CWC 원문";
  return null;
}
