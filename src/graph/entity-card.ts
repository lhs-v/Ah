/**
 * 지도 `기관·저자로 찾기` 카드의 정체 — 소개 · (저자) 지금 소속·소속 이력 · (기관) 사람(지도 UX 스펙 §15 · 2026-11-26 사용자 "기관 저자 탭도 —
 * 지금은 단순 기관과 저자의 이름만"). 고를 때 한 번 읽는다(GET /api/graph/entity/card — 엔티티 지도 응답은 늘리지 않는다).
 * 재료는 저자·기관 페이지와 같은 한 벌이다:
 *   소개 = 상세(authorDetail·institutionDetail)의 정의 절 첫 문단 평문(spotlight summaryLead — 홈 스포트라이트·지도 논문 카드와 같은 평문 규칙).
 *   저자 = loadAuthorPositions(authorPositionsArgs) — 페이지 머리의 `지금 소속`(확인이 있을 때만 기관을 말한다)과 소속 이력(자리 줄, 오래된 것부터).
 *          카드에는 최근 CARD_HISTORY_SHOWN줄(넘는 수는 historyMore — 저자 페이지 링크가 전부를 보인다).
 *   기관 = loadInstitutionPositions(ownPaperInputs) — 페이지 사람 표가 처음 여는 보기(firstPeopleView — 대개 `논문에 X 소속으로 적힌 사람`)의 같은 사람·
 *          같은 순서(그 기관 소속으로 적힌 논문 수 → 마지막 해 → 이름) 앞 CARD_PEOPLE_SHOWN명 · 그 보기의 머리 글(peopleViewText)과 수.
 *          범위는 계열 전체(지도 기관 노드가 산하를 접은 것과 같다).
 */
import type { Db } from "@/db/client";
import { authorDetail, institutionDetail } from "@/classify/lens-queries";
import { loadPaperAnchors } from "@/anchors/load";
import { loadInstitutionContext } from "@/institutions/rebuild";
import {
  authorPositionsArgs, loadAuthorPositions, loadInstitutionPositions, ownPaperInputs, type PositionLineView, type Seg,
} from "@/institutions/position-view";
import { summaryLead } from "@/spotlight/collectors/reading";
import type { EntitySectionEntry } from "@/classify/entity-description";
import { firstPeopleView, peopleViewText } from "@/institutions/position-words";

/** 저자 카드에 싣는 소속 이력 줄 수(최근 것부터 셈). */
export const CARD_HISTORY_SHOWN = 3;
/** 기관 카드에 싣는 사람 수(페이지 사람 표의 앞). */
export const CARD_PEOPLE_SHOWN = 5;

/** 카드 한 줄 — 자리 줄의 칸들(출처 판·사람 카드는 싣지 않는다 — 누르면 그 페이지가 보인다). */
export type CardLine = { key: string; role?: PositionLineView["role"]; cells: Seg[][] };
export type EntityCardIdentity =
  | { kind: "author"; intro: string | null; now: { segs: Seg[]; checked: boolean }; history: CardLine[]; historyMore: number }
  | { kind: "institution"; intro: string | null; peopleHead: string; people: CardLine[]; peopleTotal: number };

const lineOf = (l: PositionLineView): CardLine => ({ key: l.key, ...(l.role ? { role: l.role } : {}), cells: l.cells });

/** 최근 n줄 — 회사 토막의 들여 쓴 줄(sub)이 머리 없이 맨 앞에 서지 않게 앞쪽 sub는 떨군다. */
function lastLines(lines: readonly PositionLineView[], n: number): { shown: CardLine[]; more: number } {
  let start = Math.max(0, lines.length - n);
  while (start < lines.length && lines[start].role === "sub") start++;
  return { shown: lines.slice(start).map(lineOf), more: start };
}

/**
 * 소개 글의 한 자리 — 정의(definition) 절 첫 문단 평문(spotlight summaryLead — 홈 스포트라이트·논문 카드와 같은 평문 규칙). 지도 저자·기관 카드가 이것만 부른다
 * (사용자 2026-11-27 "파편화하지는 않게" — 저자·기관 페이지 머리는 평문이 아니라 원문을 그대로 싣는다: app/entity-leads.tsx). 절이 없거나 비면 null.
 * '내 서재에서'(usage) 글은 읽지 않는다 — 2026-12-06 멈춤, 지도 카드는 이 글을 싣지 않는다(호출 종류 설계 §4.3).
 */
export function introLeadOf(sections: EntitySectionEntry): string | null {
  return summaryLead(sections.definition?.text ?? "");
}

export async function loadEntityCardIdentity(db: Db, kind: "author" | "institution", slug: string): Promise<EntityCardIdentity | null> {
  if (kind === "author") {
    const d = await authorDetail(db, slug);
    if (!d) return null;
    const view = await loadAuthorPositions(db, authorPositionsArgs(d));
    const { shown, more } = lastLines(view.history, CARD_HISTORY_SHOWN);
    return { kind, intro: introLeadOf(d.sections), now: { segs: view.now.segs, checked: view.now.checked }, history: shown, historyMore: more };
  }
  const ctx = await loadInstitutionContext(db);
  const d = await institutionDetail(db, slug, await loadPaperAnchors(db), ctx);
  if (!d || d.mergedInto != null) return null;
  const view = await loadInstitutionPositions(db, {
    institutionId: d.institutionId, name: d.name, scope: "family", ownPapers: ownPaperInputs(d.family ? d.family.papers : d.libraryPapers),
  }, ctx);
  const first = firstPeopleView(view.people);
  const rows = view.people.filter((r) => r.views.includes(first));
  return {
    kind, intro: introLeadOf(d.sections),
    peopleHead: peopleViewText(first, d.name, view.counts[first]), people: rows.slice(0, CARD_PEOPLE_SHOWN).map(lineOf), peopleTotal: view.counts[first],
  };
}
