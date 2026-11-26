/**
 * 논문 페이지 탭 어휘 — 정본 한 벌(2026-11-26 · 인용 맥락 쓰임 점검 ③). 탭 바(app/papers/[id]/paper-tabs.tsx) · `?tab=` 바로 가기(page.tsx) ·
 * 탭 열람 계수(/api/visits → paper_tab_visits — 스키마 enum) · 홈 "남들은 어떻게 쓰나" 카드의 목적지(collectors/reading.ts — 피인용 탭)가 같이 쓴다.
 * 기본 탭(개요)은 주소에 적지 않는다 — `/papers/<id>`가 곧 개요다. 서버·클라 공용 순수 모듈(schema.ts가 읽으므로 상대 경로 import만).
 */
import { ENTITY_HREF } from "../lib/entity-href";

export const PAPER_TABS = ["overview", "relations", "references", "citedBy", "highlights"] as const;
export type PaperTab = (typeof PAPER_TABS)[number];
export const DEFAULT_PAPER_TAB: PaperTab = "overview";

export function isPaperTab(v: unknown): v is PaperTab {
  return typeof v === "string" && (PAPER_TABS as readonly string[]).includes(v);
}

/** `?tab=` 값(searchParams — 여러 개면 첫째) → 탭. 모르는 값·없음은 기본 탭(개요). */
export function parsePaperTab(v: string | string[] | undefined): PaperTab {
  const s = Array.isArray(v) ? v[0] : v;
  return isPaperTab(s) ? s : DEFAULT_PAPER_TAB;
}

/** 탭 바로 가기 주소 — 기본 탭은 `?tab=` 없이. */
export function paperTabHref(id: string, tab: PaperTab): string {
  return tab === DEFAULT_PAPER_TAB ? ENTITY_HREF.paper(id) : `${ENTITY_HREF.paper(id)}?tab=${tab}`;
}

/** 탭을 바꿀 때 주소의 검색 부분 — 다른 매개변수(from·resume 등)는 그대로 두고 tab만 바꾼다(기본 탭이면 지운다). 남는 게 없으면 "". */
export function withPaperTab(search: string, tab: PaperTab): string {
  const q = new URLSearchParams(search);
  if (tab === DEFAULT_PAPER_TAB) q.delete("tab");
  else q.set("tab", tab);
  const s = q.toString();
  return s === "" ? "" : `?${s}`;
}
