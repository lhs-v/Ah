// 정리(제안) 카드의 상태 → POST /api/classify/batch 본문(스펙 §4.D·§10). **순수 모듈**이다:
// node 환경 테스트에서 클릭을 재현할 수 없으므로, 카드가 보내는 것의 계약을 여기서 지킨다.
// 규칙(§4.D):
//   · 체크 해제 = 아무것도 하지 않는다(pending 유지 — 거절이 아니다)
//   · 명시 거절만 reject(사유 선택)  · 자동 연결 해제만 unlink
//   · slug·표시명은 **기본값과 다를 때만** 실어 보낸다(구 NoteSuggestionCard의 "그대로 승인한 카드는
//     기존 요청과 바이트 단위로 동일" 관례 계승 — 서버 override 경로를 괜히 깨우지 않는다)
import type { JourneyCardData } from "@/journey/card-data";
// 본문 형상의 단일 원천은 서버(T3 src/notes/suggestion-batch.ts)다 — 여기서 같은 이름으로 다시
// 선언하면 한쪽이 바뀔 때 조용히 갈린다. **타입 전용 import**라 컴파일에서 지워져 drizzle이 클라
// 번들에 따라 들어가지 않는다(entity-kind-tables.ts와 같은 규율).
import type { SuggestionBatchBody } from "@/notes/suggestion-batch";

export type SuggestCardState = {
  /** 체크된 항목 id(기본: 전부 켬). */
  checked: string[];
  /** 항목별 교정 slug(유사 칩 클릭 = 그 slug로 접기). */
  slugs: Record<string, string>;
  /** 항목별 표시명 입력값. */
  names: Record<string, string>;
  /** 명시 거절한 항목 id → 사유. */
  rejected: Record<string, string>;
  /** 해제할 자동 링크의 entityId. */
  unlink: string[];
  /** "같은 제안을 낸 다른 논문도 함께"(기본 켬 — §4.D withSiblings). */
  withSiblings: boolean;
};

type SuggestData = Extract<JourneyCardData, { stage: "suggest" }>;

const itemsOf = (data: SuggestData) => data.groups.flatMap((g) => g.items);

export function initialSuggestState(data: SuggestData): SuggestCardState {
  return { checked: itemsOf(data).map((i) => i.id), slugs: {}, names: {}, rejected: {}, unlink: [], withSiblings: true };
}

export function toggleItem(s: SuggestCardState, id: string): SuggestCardState {
  return s.checked.includes(id)
    ? { ...s, checked: s.checked.filter((x) => x !== id) }
    : { ...s, checked: [...s.checked, id] };
}
export function setOverrideSlug(s: SuggestCardState, id: string, slug: string): SuggestCardState {
  return { ...s, slugs: { ...s.slugs, [id]: slug } };
}
export function setDisplayName(s: SuggestCardState, id: string, name: string): SuggestCardState {
  return { ...s, names: { ...s.names, [id]: name } };
}
export function rejectItem(s: SuggestCardState, id: string, reason: string): SuggestCardState {
  return { ...s, rejected: { ...s.rejected, [id]: reason }, checked: s.checked.filter((x) => x !== id) };
}
export function toggleUnlink(s: SuggestCardState, entityId: string): SuggestCardState {
  return s.unlink.includes(entityId)
    ? { ...s, unlink: s.unlink.filter((x) => x !== entityId) }
    : { ...s, unlink: [...s.unlink, entityId] };
}
/** 버튼 라벨 "[정리 완료(체크 N)]"의 N — 거절한 항목은 빠진다. */
export function checkedCount(s: SuggestCardState): number {
  return s.checked.filter((id) => s.rejected[id] === undefined).length;
}

export function buildSuggestionBatchBody(data: SuggestData, s: SuggestCardState): SuggestionBatchBody {
  const approve: SuggestionBatchBody["approve"] = [];
  for (const item of itemsOf(data)) {
    if (s.rejected[item.id] !== undefined) continue;
    if (!s.checked.includes(item.id)) continue;
    const slug = (s.slugs[item.id] ?? "").trim();
    const name = (s.names[item.id] ?? "").trim();
    const entry: { id: string; slug?: string; name?: string } = { id: item.id };
    if (slug !== "" && slug !== item.slug) entry.slug = slug;
    if (name !== "" && name !== item.defaultName) entry.name = name;
    approve.push(entry);
  }
  const kindOf = new Map(data.autoLinked.map((a) => [a.entityId, a.kind] as const));
  return {
    paperId: data.paper.id,
    approve,
    reject: Object.entries(s.rejected).map(([id, reason]) => (reason ? { id, reason } : { id })),
    unlink: s.unlink.flatMap((entityId) => {
      const kind = kindOf.get(entityId);
      return kind ? [{ kind, entityId }] : [];
    }),
    withSiblings: s.withSiblings,
  };
}
