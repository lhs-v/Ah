/**
 * 출처 확정 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 venue 행 · §0 H6).
 *
 * 집합·제안은 출처 확정 덱 로더 한 벌(src/ops/venue-confirm.ts loadVenueConfirmDeck — 집합은 loadVenueGap, 대기 수
 * loadInboxCounts.venue와 같은 함수)을 그대로 쓴다. 이 모듈은 고른 범위만 카드 배열로 편다.
 *   unlinked(기본)  원문 출처 문자열은 있는데 정본 미연결 — 대기 수에 든다. 제안(일치 종류) 첨부.
 *   arxiv           출처가 없는 논문(덱의 unpublished — 정본 미연결이고 대기 후보도 아닌 것: arXiv 전용 + 출처 문자열이 없는 업로드)
 *                   — **대기 수에 넣지 않는 선택 목록**(H6). 제안 없음(원문이 출처 표기가 아니다). scope 값 "arxiv"는 주소 호환으로 둔다.
 * 카드마다 정본 출처 전체 목록(allVenues — "목록에서 고르기" select)을 같은 배열로 싣는다: 무대 계약은 카드 데이터만 Evidence에
 * 넘기므로(stage-contract.ts) 카드가 들고 다닌다. 출처 수십 개 × 카드 수십 장이라 직렬화 비용은 작다(실측 §1: 미연결 2 · arXiv 35).
 */
import type { Db } from "@/db/client";
import { loadVenueConfirmDeck, type VenueConfirmItem } from "@/ops/venue-confirm";
import { inboxHref } from "@/inbox/streams";

export type VenueScope = "unlinked" | "arxiv";
export type VenueOption = { venueId: string; shortName: string };
export type VenueItem = VenueConfirmItem & { scope: VenueScope; allVenues: VenueOption[] };

/** ?scope= 해석 — "arxiv"만 선택 목록, 그 밖(없음·오타)은 대기 목록. */
export function parseVenueScope(v: string | null | undefined): VenueScope {
  return v === "arxiv" ? "arxiv" : "unlinked";
}

/** 선택 목록 주소(대기 목록은 inboxHref("venue")). */
export const VENUE_ARXIV_HREF = `${inboxHref("venue")}&scope=arxiv`;

/** 선택 목록 링크 문구(대기 목록 아래 줄) — 화면(page.tsx)과 테스트가 같은 말을 쓰게 한 벌. */
export function venueOptionalLabel(n: number): string {
  return `출처가 없는 논문 ${n}편 — 원하면 지정`;
}

/** 고른 범위의 카드(덱 정렬 그대로 — 제목 사전순) + 선택 목록의 수(대기 목록 아래 venueOptionalLabel 줄). */
export async function loadVenueDeck(db: Db, scope: VenueScope): Promise<{ items: VenueItem[]; arxivCount: number }> {
  const deck = await loadVenueConfirmDeck(db);
  const src = scope === "arxiv" ? deck.unpublished : deck.unlinked;
  return {
    items: src.map((it) => ({ ...it, scope, allVenues: deck.allVenues })),
    arxivCount: deck.unpublished.length,
  };
}
