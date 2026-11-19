/**
 * 출처 확정 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 venue 행 · §0 H6 · §7 verify.venue).
 *
 * 집합·제안은 출처 확정 덱 로더 한 벌(src/ops/venue-confirm.ts loadVenueConfirmDeck — 집합은 loadVenueGap, 대기 수
 * loadInboxCounts.venue와 같은 함수 · 누구 차례인지는 src/ops/venue-awaiting.ts)을 그대로 쓴다. 이 모듈은 고른 범위만 카드 배열로 편다.
 *   unlinked(기본)  원문 출처 문자열은 있는데 정본 미연결 중 **사람 차례**(verify.venue가 켜져 있으면 LLM이 끝내지 못한 것 — 답함·시도
 *                   소진·사람이 LLM 지정을 뒤집음, 꺼져 있으면 전부) — 대기 수에 든다. 제안(일치 종류)·LLM 기록 첨부.
 *                   + 출처는 있는데 실린 해가 없는 논문 중 LLM이 못 정한 것(잡이 켜져 있을 때만 — 2026-11-19, item.linked: 카드가 그 출처를
 *                   미리 고른 채 실린 해만 받는다 · 제안 없음). 같은 덱·같은 카드·같은 지정 API(user 원천).
 *   arxiv           출처가 없는 논문(덱의 unpublished — 정본 미연결이고 대기 후보도 아닌 것: arXiv 전용 + 출처 문자열이 없는 업로드)
 *                   — **대기 수에 넣지 않는 선택 목록**(H6). 제안 없음(원문이 출처 표기가 아니다). scope 값 "arxiv"는 주소 호환으로 둔다.
 *                   LLM이 게재처 없음으로 본 논문은 카드가 그 날짜를 적는다(venueLlmNote).
 *   llm             LLM이 최근 VENUE_LLM_RECENT_DAYS일에 지정한 출처(VENUE_LLM_ASSIGNED) — 대기 수 밖의 선택 목록(인용 scope=llm과 같은 모양).
 *                   카드 행동은 [되돌리기] 하나(기존 unassign — 되돌리면 overruled가 서 LLM이 다시 판정하지 않고 사람 대기로). 실린 해만
 *                   채운 지정(venue_check.yearOnly)은 llm.yearOnly — 카드가 "실린 해를 채움"으로 읽고, 취소는 해만 거둔다(출처는 지정 전 그대로).
 * 카드마다 정본 출처 전체 목록(allVenues — "목록에서 고르기" select)을 같은 배열로 싣는다: 무대 계약은 카드 데이터만 Evidence에
 * 넘기므로(stage-contract.ts) 카드가 들고 다닌다. 출처 수십 개 × 카드 수십 장이라 직렬화 비용은 작다(실측 §1: 미연결 2 · arXiv 35).
 */
import { and, asc, count, desc, eq, gte, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, venues } from "@/db/schema";
import { loadVenueConfirmDeck, type VenueConfirmItem, type VenueLlmRecord } from "@/ops/venue-confirm";
import { VENUE_LLM_ASSIGNED } from "@/ops/venue-awaiting";
import { inboxHref } from "@/inbox/streams";
import { cmpStr } from "@/lib/cmp";

export type VenueScope = "unlinked" | "arxiv" | "llm";
export type VenueOption = { venueId: string; shortName: string };
/** LLM이 지정한 출처(scope=llm 카드만 — 그 밖은 null). */
export type VenueAssigned = { venueId: string; shortName: string; year: number | null; note: string | null };
export type VenueItem = VenueConfirmItem & { scope: VenueScope; allVenues: VenueOption[]; assigned: VenueAssigned | null };

/** `?scope=llm` 선택 목록이 보는 기간(스펙 §7 "최근 30일" — 인용 CITATION_LLM_RECENT_DAYS와 같은 값). */
export const VENUE_LLM_RECENT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** ?scope= 해석 — "arxiv"·"llm"만 선택 목록, 그 밖(없음·오타)은 대기 목록. */
export function parseVenueScope(v: string | null | undefined): VenueScope {
  return v === "arxiv" ? "arxiv" : v === "llm" ? "llm" : "unlinked";
}

/** 선택 목록 주소(대기 목록은 inboxHref("venue")). */
export const VENUE_ARXIV_HREF = `${inboxHref("venue")}&scope=arxiv`;
export const VENUE_LLM_HREF = `${inboxHref("venue")}&scope=llm`;

/** 선택 목록 링크 문구(대기 목록 아래 줄) — 화면(page.tsx)과 테스트가 같은 말을 쓰게 한 벌. */
export function venueOptionalLabel(n: number): string {
  return `출처가 없는 논문 ${n}편 — 원하면 지정`;
}

/** LLM 지정 선택 목록의 이름(목록 위 줄). */
export function venueLlmCountLabel(n: number): string {
  return `LLM이 확정한 출처 ${n}건(최근 ${VENUE_LLM_RECENT_DAYS}일)`;
}

/** LLM 지정 선택 목록 링크 문구(출처 흐름 아래 줄). */
export function venueLlmLabel(n: number): string {
  return `${venueLlmCountLabel(n)} — 살펴보기`;
}

const llmRecent = (now: Date) =>
  and(VENUE_LLM_ASSIGNED, gte(papers.venueCheckedAt, new Date(now.getTime() - VENUE_LLM_RECENT_DAYS * DAY_MS)))!;

/** 최근 LLM 지정 수 — 출처 흐름 아래 링크 줄(0이면 줄이 없다). */
export async function countVenueLlmRecent(db: Db, now: Date = new Date()): Promise<number> {
  const [row] = await db.select({ n: count() }).from(papers).where(llmRecent(now));
  return Number(row?.n ?? 0);
}

async function allVenueOptions(db: Db): Promise<VenueOption[]> {
  const rows = await db.select({ venueId: venues.id, shortName: venues.shortName }).from(venues);
  return rows.sort((a, b) => cmpStr(a.shortName, b.shortName));
}

/** `?scope=llm` 선택 목록 — LLM이 최근 30일에 지정한 출처(최근 확인 먼저). */
async function loadVenueLlmItems(db: Db, now: Date): Promise<VenueItem[]> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, venue: papers.venue, pub: papers.publicationDate,
      venueId: papers.venueId, venueYear: papers.venueYear, venueNote: papers.venueNote,
      checkedAt: papers.venueCheckedAt, check: papers.venueCheck, attempts: papers.venueVerifyAttempts,
    })
    .from(papers).where(llmRecent(now))
    .orderBy(desc(papers.venueCheckedAt), asc(papers.id));
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((r) => r.venueId).filter((x): x is string => x != null))];
  const names = ids.length ? await db.select({ id: venues.id, shortName: venues.shortName }).from(venues).where(inArray(venues.id, ids)) : [];
  const nameOf = new Map(names.map((v) => [v.id, v.shortName]));
  const allVenues = await allVenueOptions(db);
  return rows.map((r): VenueItem => {
    const m = (r.pub ?? "").match(/\b(19|20)\d{2}\b/);
    const llm: VenueLlmRecord = {
      verdict: r.check?.verdict ?? null, reason: r.check?.reason ?? null, url: r.check?.url ?? null,
      at: r.checkedAt ? r.checkedAt.toISOString() : null, overruled: r.check?.overruled === true, attempts: r.attempts,
      recheckNote: null, // 출처가 붙은 논문 — 재확인 대상이 아니다
      yearOnly: r.check?.yearOnly === true,
    };
    return {
      paperId: r.id, title: r.title, venueText: (r.venue ?? "").trim(), pubYear: m ? Number(m[0]) : null, suggestions: [], llm,
      scope: "llm", allVenues,
      assigned: r.venueId ? { venueId: r.venueId, shortName: nameOf.get(r.venueId) ?? "(출처)", year: r.venueYear, note: r.venueNote } : null,
    };
  });
}

/** 고른 범위의 카드(대기·arXiv는 덱 정렬 그대로 — 제목 사전순, llm은 최근 확인 먼저) + 대기 목록 아래 줄의 수 셋
 *  (llmTurn = 기계 차례인 미연결 후보 — 잡이 꺼져 있으면 0 · llmCount = 최근 LLM 지정 · arxivCount = 출처가 없는 논문). scope=llm은 줄이
 *  없어 llmTurn·arxivCount를 읽지 않는다(0). */
export async function loadVenueDeck(
  db: Db, scope: VenueScope, now: Date = new Date(),
): Promise<{ items: VenueItem[]; arxivCount: number; llmCount: number }> {
  if (scope === "llm") {
    const items = await loadVenueLlmItems(db, now);
    return { items, arxivCount: 0, llmCount: items.length };
  }
  const [deck, llmCount] = await Promise.all([loadVenueConfirmDeck(db, now), countVenueLlmRecent(db, now)]);
  const src = scope === "arxiv" ? deck.unpublished : deck.unlinked;
  return {
    items: src.map((it) => ({ ...it, scope, allVenues: deck.allVenues, assigned: null })),
    arxivCount: deck.unpublished.length,
    llmCount,
  };
}
