/** 출처(venue) 확정 덱 — 운영 상태 탭에서 "카드 하나씩" 애매한 venue를 확정(07-20, 인용 확인 패턴 차용).
 *
 * 배경: 정본 미연결(venueId=null)이나 원문 venue 문자열이 유의미한 논문이 "확정 후보"다(isVenueCandidate).
 *  지금까지는 논문 상세(허브)의 "정본 연결" 버튼으로 하나씩 들어가야 했다 → 인용 확인(reconcile)처럼
 *  운영 탭에서 카드 덱으로 소진한다. 확정 액션은 기존 /api/venues/assign(assignVenueByUser) 재사용.
 *
 * 파편화 없음: 지도(query2)는 papers.venueId를 매 렌더 직독 → 확정 즉시 자동 반영. 이 모듈은 후보를
 *  뽑고 자동 매칭을 제안할 뿐, 파생 사본을 만들지 않는다. 순수부(제안 매칭)는 테스트 가능.
 */
import { isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, venues } from "@/db/schema";
import { venueSlug } from "@/ingest/venues";
import { isVenueCandidate } from "./status-data";

/** 확정 카드 1건 — 논문 + 원문 venue 문자열 + 자동 매칭 제안(기존 venue 후보). */
export type VenueConfirmItem = {
  paperId: string;
  title: string | null;
  venueText: string; // 원문 채널이 준 게재처 문자열(정본 미연결)
  year: number | null; // venueYear ?? floor(t) — 확정 시 year 프리필
  suggestions: VenueSuggestion[]; // 기존 venue 중 원문과 근접한 후보(신뢰 내림)
};
/** 기존 venue 후보 제안(자동 매칭) — 사용자가 원클릭 확정하도록. */
export type VenueSuggestion = {
  venueId: string;
  shortName: string;
  slug: string;
  match: "exact" | "prefix" | "token"; // slug 완전일치 / 접두 / 토큰 포함(신뢰 순)
};

/** 원문 venue 문자열 정규화 토큰 집합 — 자동 매칭용. venueSlug와 같은 정규화(단일 원천)로 만든 뒤
 *  공백/구두점 기준으로도 토큰을 낸다("Proc. of NeurIPS 2020" → {procofneurips2020, proc, neurips, 2020}). */
export function venueMatchTokens(raw: string): { norm: string; tokens: Set<string> } {
  const norm = venueSlug(raw); // 소문자·영숫자만(연결). "NeurIPS" → "neurips"
  const tokens = new Set<string>();
  for (const t of raw.toLowerCase().split(/[^a-z0-9]+/)) {
    const tk = t.trim();
    if (tk.length >= 3 && !/^(the|of|on|in|and|for|proc|proceedings|conference|conf|journal|annual|international|intl)$/.test(tk)) {
      tokens.add(tk);
    }
  }
  return { norm, tokens };
}

/** 원문 문자열 → 기존 venue 후보 제안(신뢰 순, 최대 maxN). 순수·결정적.
 *  exact: 정규화 slug 완전 일치. prefix: 한쪽이 다른 쪽 접두(NeurIPS ↔ NeurIPSWorkshop류).
 *  token: 유의미 토큰 공유(원문 약칭↔slug, 또는 원문 정식명↔기존 fullName 토큰 과반 공유 — 정식명 게재처 대응). */
export function suggestVenues(
  raw: string,
  existing: { venueId: string; shortName: string; slug: string; fullName?: string | null }[],
  maxN = 4,
): VenueSuggestion[] {
  const { norm, tokens } = venueMatchTokens(raw);
  if (!norm) return [];
  const out: VenueSuggestion[] = [];
  for (const v of existing) {
    const s = v.slug;
    if (!s) continue;
    let match: VenueSuggestion["match"] | null = null;
    if (s === norm) match = "exact";
    else if (s.length >= 3 && norm.length >= 3 && (s.startsWith(norm) || norm.startsWith(s))) match = "prefix";
    else if (tokens.has(s) || [...tokens].some((t) => t.length >= 4 && s.includes(t))) match = "token";
    else {
      // 정식명 대응(예: 원문 "Advances in Neural Information Processing Systems 35" ↔ 기존 fullName
      //   "Neural Information Processing Systems"): 기존 fullName 유의미 토큰이 원문 토큰에 과반+(≥2) 들면 token.
      const fnToks = v.fullName ? [...venueMatchTokens(v.fullName).tokens] : [];
      if (fnToks.length >= 2) {
        const hit = fnToks.filter((t) => tokens.has(t)).length;
        if (hit >= 2 && hit / fnToks.length >= 0.5) match = "token";
      }
    }
    if (match) out.push({ venueId: v.venueId, shortName: v.shortName, slug: s, match });
  }
  // 신뢰 순(exact>prefix>token), 동률은 slug 사전순(결정적).
  const rank = { exact: 0, prefix: 1, token: 2 } as const;
  out.sort((a, b) => rank[a.match] - rank[b.match] || a.slug.localeCompare(b.slug));
  return out.slice(0, maxN);
}

/** venue 확정 후보 덱 로드(§9 운영탭, 07-20) — 정본 미연결 + 유의미 원문 문자열 논문을 카드로.
 *  isVenueCandidate(status-data 단일 술어) 재사용 → 상태 탭 카운트(venueCandidates)와 정확히 같은 집합.
 *  각 후보에 기존 venue 자동 매칭 제안(suggestVenues) 첨부 → 원클릭 확정. 연도는 venueYear ?? publicationDate 연.
 *  파생 사본 0 — 매 호출 직독. */
export async function loadVenueConfirmDeck(db: Db): Promise<VenueConfirmItem[]> {
  const rows = await db
    .select({
      id: papers.id,
      title: papers.title,
      venue: papers.venue,
      venueYear: papers.venueYear,
      publicationDate: papers.publicationDate,
    })
    .from(papers)
    .where(isNull(papers.venueId));
  const candidates = rows.filter((r) => isVenueCandidate(null, r.venue));
  if (candidates.length === 0) return [];
  const existing = (await db.select({ venueId: venues.id, shortName: venues.shortName, slug: venues.slug, fullName: venues.fullName }).from(venues))
    .map((v) => ({ venueId: v.venueId, shortName: v.shortName, slug: v.slug, fullName: v.fullName }));
  const yearOf = (venueYear: number | null, pubDate: string | null): number | null => {
    if (venueYear != null) return venueYear;
    const m = (pubDate ?? "").match(/\b(19|20)\d{2}\b/);
    return m ? Number(m[0]) : null;
  };
  return candidates.map((r) => ({
    paperId: r.id,
    title: r.title,
    venueText: (r.venue ?? "").trim(),
    year: yearOf(r.venueYear, r.publicationDate),
    suggestions: suggestVenues(r.venue ?? "", existing),
  }));
}
