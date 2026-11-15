// 기관 화면 라벨·옵션(기관 스펙 §8) — author-labels.ts 동형의 순수 모듈(클라 안전 — schema **값** import 0).
// 상한 숫자(INSTITUTION_VERIFY_MAX_ATTEMPTS)는 여기서 다시 적지 않는다(D21 리터럴 두 벌 금지): 서버가
// lens-queries에서 schema 상수로 판정한 attemptsExhausted를 읽는다 — 클라 번들에 drizzle을 끌고 오지 않으면서
// 숫자 3은 schema 한 곳에만 산다.
import { cmpStr } from "@/lib/cmp";
import type { InstitutionLinkKind, InstitutionAliasSource, InstitutionAliasLayer, PaperInstitutionVia } from "@/db/schema";
import type { InstitutionAliasRow } from "@/classify/lens-queries";

export const INSTITUTION_LINK_KIND_LABEL: Record<InstitutionLinkKind, string> = {
  homepage: "홈페이지", research: "연구", github: "GitHub",
};
export const ALIAS_SOURCE_LABEL: Record<InstitutionAliasSource, string> = {
  pending: "자동 처리 대기", rule: "규칙", llm: "자동 판정", manual: "사용자",
};
export const ALIAS_LAYER_LABEL: Record<InstitutionAliasLayer, string> = {
  author_affiliation: "논문 소속", paper_org: "논문 기관", current_affiliation: "현재 소속", paper_byline: "첫 쪽 바이라인",
};
/** 기관 링크 근거(paper_institutions.via — 기관 스펙 §15.2) — 기관 페이지 배지·논문 허브 칩이 같은 말을 쓴다(기관 프로필 프롬프트는 LLM에게 풀어 쓴 말을 따로 둔다). */
export const PAPER_INSTITUTION_VIA_LABEL: Record<PaperInstitutionVia, string> = {
  author_affiliation: "저자 소속", paper_byline: "첫 쪽 바이라인", paper_org: "논문 단위 기관",
};
/** select의 "새 기관…" 센티넬 — 기관 id(uuid)와 겹치지 않는 값이어야 한다. */
export const NEW_INSTITUTION_VALUE = "__new__";

/** 재지정 대상 목록 → select 옵션(이름 오름 + 맨 끝 센티넬). 대상 집합은 페이지가 고른다(흡수되지 않은 기관). */
export function aliasReassignOptions(list: readonly { institutionId: string; name: string }[]): { value: string; label: string }[] {
  return [
    ...[...list].sort((a, b) => cmpStr(a.name, b.name)).map((i) => ({ value: i.institutionId, label: i.name })),
    { value: NEW_INSTITUTION_VALUE, label: "새 기관…" },
  ];
}
/**
 * 재지정 폼(alias-reassign-form.tsx — 기관 표 ⑨·미귀속 표·인박스 alias 카드가 같이 쓴다)의 선택 → PATCH 본문 + 결정 요약 이름.
 * 고른 것이 없으면 null(제출하지 않는다), 새 기관인데 이름이 비면 오류 문구. 상위 slug는 비면 null(최상위).
 */
export type ReassignChoice =
  | { ok: true; body: { institutionId: string } | { newInstitution: { name: string; parentSlug: string | null } }; label: string }
  | { ok: false; error: string };
export function reassignChoice(
  target: string, newName: string, newParent: string, options: readonly { value: string; label: string }[],
): ReassignChoice | null {
  if (target === "") return null;
  if (target === NEW_INSTITUTION_VALUE) {
    const name = newName.trim();
    if (name === "") return { ok: false, error: "새 기관 이름을 입력하세요" };
    const parentSlug = newParent.trim();
    return { ok: true, body: { newInstitution: { name, parentSlug: parentSlug === "" ? null : parentSlug } }, label: name };
  }
  return { ok: true, body: { institutionId: target }, label: options.find((o) => o.value === target)?.label ?? target };
}

/** pending 배지(§8) — 나머지 source는 표의 '출처' 칸이 이미 말하므로 배지를 겹치지 않는다. */
export function aliasStatusBadge(row: InstitutionAliasRow): string | null {
  if (row.source !== "pending") return null;
  return row.attemptsExhausted ? "3회 실패 — 재시도" : "자동 처리 대기";
}
