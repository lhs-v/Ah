/**
 * 후보 풀 보충(2026-10-21 추천 스펙 §2 · 브리프 C) — recommend 잡이 주 1회 부른다. 쓰기는 recommendation_candidates 한 표.
 *
 * 순서:
 *   1. 원천 합집합 — ① 빈틈: 서재 참고문헌 중 서재 밖 논문(citationGaps 규칙 그대로·상한 없이 — cited_s2_id 있는 것만), citers = 인용한 서재 편수
 *      ② 피인용: paper_reception의 citing_s2_id로 묶어 citedBy = 서재 몇 편을 인용했나 ③ S2 추천: 관심 중심의 대표 논문마다 한 번
 *      (`/recommendations/v1/papers/forpaper` — 회차당 ≤ S2REC_MAX_CALLS) ④ 검색(2묶음 A — 스펙 §5b 사각지대): 과제 중심(앵커 태스크·포착 주제)
 *      마다 그 이름으로 최근 2년 S2 검색 한 번(`/paper/search` — 회차당 ≤ SEARCH_MAX_CALLS, 상위 20편). 그래프 밖 논문이 들어오는 유일한 길이다.
 *   2. 제외 — 서재에 있음(s2_id·arxiv_id) → in_library · 지난 [관심 없음] → dismissed · 제목에 "withdrawn" → withdrawn. 제외 행도 표에 남긴다.
 *      이번에 안 걸린 기존 행도 제외 사유를 다시 본다(그 사이 수집됐으면 in_library).
 *   3. 구조 점수 structural = log2(1 + citers) + log2(1 + citedBy) + 0.5·[s2rec] + 0.5·log2(1 + 인용 수)·[search] — 검색 후보는 그래프 밖이라
 *      citers·citedBy가 없어 인용 수 로그의 절반을 쓴다. 정규화는 순위(rank.ts)가 풀 안 백분위로.
 *   4. 상세 — 제외 아님 ∧ 상세 아직 ∧ 임베딩 없음 중 구조 점수 상위 DETAIL_PER_ROUND(80)편만 `/paper/{s2Id}`(초록) → 임베딩
 *      (`title + "\n\n" + abstract`, 초록이 없으면 제목만 + title_only 표지). 임베딩이 이미 있는 후보는 80에 세지 않는다.
 *      검색 후보는 초록이 응답에 와서 상세를 부르지 않고 바로 임베딩 대상이 되며, 그 수만큼 80에서 뺀다(회차당 임베딩 재료 ≤ 80).
 *   5. S2 호출은 회차당 RECOMMEND_S2_BUDGET(100) — 넘으면 멈추고 budgetHit. 429·5xx는 s2Get의 관문·재시도에 맡긴다.
 *   6. 인용 수 묶음(2묶음 D) — 순위 대상(제외 아님 ∧ 임베딩) 전부를 `POST /paper/batch` 500개씩(1~2회 — 상세가 COUNT_BATCH_RESERVE만큼 남겨 둔다)
 *      받아 prev_*를 민다. 두 번째 주부터 인용 속도가 실측이 된다. 같은 응답의 arXiv·공개 PDF도 적는다(상세를 다시 안 받는 후보의 수집 경로 갱신).
 *
 * 공개 PDF(open_access_pdf_url · 0071): 참고문헌 스텁·S2 추천·검색·상세·인용 수 묶음 응답의 openAccessPdf.url을 적는다(새 값이 있을 때만 — 지우지 않는다).
 * arXiv가 없는 후보의 수집 경로다(묶음 행에 복사 → 홈·/recommend [+ 수집]).
 *
 * 인용 수와 prev: S2를 **이번 회차에 읽은 값**(상세·S2 추천·검색·인용 수 묶음 응답)이 오면 기존 citation_count·counted_at을 prev_*로 밀고 새 값을 적는다(인용 속도 재료).
 * 참고문헌 스텁의 cited_citation_count는 S2 재수확이 참고문헌을 다시 받을 때만 바뀌는 낡은 값이라 비어 있을 때 첫 값으로만 쓴다(밀지 않는다 —
 * 같은 낡은 값을 밀면 속도가 0으로 잘못 잰다).
 * 실패: S2 호출이 던지면 그 건만 건너뛰고(연속 S2_MAX_STREAK이면 그 단계를 멈춘다) 임베딩도 같다(EMBED_MAX_STREAK) — 풀 보충은 던지지 않고
 * 보고서(PoolReport)로 말한다. 임베딩이 막혀도 이미 임베딩된 후보로 순위는 돈다.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperReception, papers, recommendationCandidates, recommendations } from "@/db/schema";
import { citationGaps } from "@/citations/gaps";
import { embedModelName } from "@/embeddings/model";
import { S2_BATCH_MAX, type S2BatchFacts, type S2CandidatePaper } from "@/ingest/semantic-scholar";
import type { CandidateSources, Centroid, InterestProfile } from "./types";
import { RECOMMEND_SOURCES, type RecommendExcluded, type RecommendSource } from "./vocab";

/** 회차당 S2 호출 상한(스펙 §5 "S2 호출 ≤ 100/회차"). */
export const RECOMMEND_S2_BUDGET = 100;
/** 회차당 상세(초록) 받는 후보 수(스펙 §2 "구조 점수 상위 80편"). */
export const DETAIL_PER_ROUND = 80;
/** S2 추천 호출 상한(스펙 §2 "주 ≤ 20회")·한 번에 받는 수. */
export const S2REC_MAX_CALLS = 20;
export const S2REC_LIMIT = 20;
/** 검색 원천 호출 상한(2묶음 A — 과제 중심마다 1회, ≤ 8) · 구조 점수의 인용 수 로그 배수(그래프 밖이라 서재 근거 대신 인용 수의 절반). */
export const SEARCH_MAX_CALLS = 8;
export const SEARCH_STRUCTURAL_FACTOR = 0.5;
/** 인용 수 묶음 갱신(2묶음 D)에 남겨 두는 S2 호출 — 상세가 예산을 다 쓰지 않게(임베딩된 후보 ≤ 1,000편이면 두 번이면 된다). */
export const COUNT_BATCH_RESERVE = 2;
/** 임베딩 재시도 대상 상한 — 상세는 받았는데 임베딩이 실패해 남은 후보까지 한 회차에 이만큼만(로컬 호출이라 상세의 두 배). */
export const EMBED_PER_ROUND = DETAIL_PER_ROUND * 2;
const S2_MAX_STREAK = 3;
const EMBED_MAX_STREAK = 3;
/** 이 크기씩 나눠 쓴다(insert·update in) — 매개변수 상한 안. */
const CHUNK = 500;

export type PoolDeps = {
  /** 후보 상세(`/paper/{s2Id}` — 초록 포함). 404면 null. 실전 = s2PaperForRecommend. */
  s2Get: (s2Id: string) => Promise<S2CandidatePaper | null>;
  /** S2 추천(`/recommendations/v1/papers/forpaper/{s2Id}`). 실전 = s2RecommendForPaper. */
  s2Recommend: (s2Id: string, limit: number) => Promise<S2CandidatePaper[]>;
  /** S2 검색(`/paper/search` — 최근 2년). 실전 = s2SearchRecent. 없으면 검색 원천을 건너뛴다(1묶음 테스트의 deps). */
  s2Search?: (label: string, yearFrom: number) => Promise<S2CandidatePaper[]>;
  /** S2 인용 수 묶음(`POST /paper/batch` — ≤ S2_BATCH_MAX id, 인용 수 + arXiv·공개 PDF). 실전 = s2CitationCountsBatch. 없으면 그 갱신을 건너뛴다(2묶음 D). */
  s2Batch?: (ids: readonly string[]) => Promise<Map<string, S2BatchFacts>>;
  embed: (text: string) => Promise<number[]>;
  now: Date;
  /** S2 호출 상한 — 기본 RECOMMEND_S2_BUDGET(테스트가 줄인다). */
  budget?: number;
  /**
   * 검색만 하는 보충(2묶음 B — 주제 트리거 회차, 스펙 §0 "검색 원천만 그 주제 1회 허용"): 빈틈·피인용·S2 추천·상세를 건너뛰고 이 중심들만 검색한다.
   * 걸린 기존 행은 원천을 **합친다**(이번 관측이 검색뿐이라 빈틈·피인용 재료를 지우면 안 된다). 임베딩은 평소대로(로컬).
   */
  searchOnly?: readonly Centroid[];
  log?: (msg: string) => void;
};

export type PoolReport = {
  /** 새 후보 행 · 이번에 다시 걸린 기존 행 · 이번에 임베딩한 행 · 이번에 걸린 후보 중 제외된 행. */
  added: number;
  refreshed: number;
  embedded: number;
  excluded: number;
  /** S2 호출 수(추천 + 검색 + 상세) · 그중 검색 호출 수 · 검색이 준 후보 수(중복 포함 안 함) · 상세 받은 수 · 실패 수(추천·검색·상세) ·
   *  임베딩 실패 수 · 예산에 걸려 멈췄나. */
  s2Calls: number;
  searchCalls: number;
  searched: number;
  /** 인용 수 묶음 호출 수 · 그 응답으로 인용 수를 새로 적은 후보 수(2묶음 D). */
  countCalls: number;
  recounted: number;
  fetched: number;
  s2Failed: number;
  embedFailed: number;
  budgetHit: boolean;
  /** 순위에 들 수 있는 후보 수(제외 아님 ∧ 현재 모델 임베딩). */
  poolSize: number;
  /** 마지막 실패 사유(S2·임베딩) — 러너가 lastError로 싣는다. */
  lastError: string | null;
};

/** 원천 하나의 관측(합집합 재료). freshCount = 이번 회차 S2가 준 인용 수(S2 추천 응답) · refCount = 참고문헌 스텁의 인용 수(낡을 수 있다). */
type Obs = {
  s2Id: string;
  arxivId: string | null;
  title: string | null;
  year: number | null;
  firstAuthor: string | null;
  citers: number;
  citedBy: number;
  s2rec: boolean;
  search: boolean;
  /** 검색 응답이 준 초록(상세를 부르지 않고 바로 임베딩 재료). */
  abstract: string | null;
  /** 공개 PDF(S2 openAccessPdf.url · 참고문헌 스텁의 cited_open_access_pdf_url) — arXiv 없는 후보의 수집 경로(0071). */
  openAccessPdfUrl: string | null;
  seedPaperId: string | null;
  freshCount: number | null;
  refCount: number | null;
};

/** 구조 점수 — citationCount는 검색 원천의 인용 수 로그 재료(그 밖 원천은 읽지 않는다 · 없으면 0). */
export function structuralScore(s: Pick<CandidateSources, "citers" | "citedBy" | "kinds">, citationCount: number | null = null): number {
  return Math.log2(1 + s.citers) + Math.log2(1 + s.citedBy) + (s.kinds.includes("s2rec") ? 0.5 : 0)
    + (s.kinds.includes("search") ? SEARCH_STRUCTURAL_FACTOR * Math.log2(1 + Math.max(0, citationCount ?? 0)) : 0);
}

/** 검색 원천이 이름을 쓰는 중심 — 과제 중심(앵커 태스크·포착 주제, 관심 모델 순서 = 앵커 position → 주제) 앞 SEARCH_MAX_CALLS개.
 *  개념 앵커·최근 서재·행동은 "과제"가 아니다(§5b — 같은 과제를 다른 방법으로 푸는 쪽을 찾는 길이다). */
export function searchCentroids(profile: InterestProfile): Centroid[] {
  return profile.centroids.filter((c) => c.kind === "anchor_task" || c.kind === "topic").slice(0, SEARCH_MAX_CALLS);
}

const WITHDRAWN = /\bwithdrawn\b/i;

function errText(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}

export async function refreshCandidatePool(db: Db, profile: InterestProfile, deps: PoolDeps): Promise<PoolReport> {
  const now = deps.now;
  const budget = deps.budget ?? RECOMMEND_S2_BUDGET;
  const model = embedModelName();
  const report: PoolReport = {
    added: 0, refreshed: 0, embedded: 0, excluded: 0, s2Calls: 0, searchCalls: 0, searched: 0, countCalls: 0, recounted: 0, fetched: 0, s2Failed: 0,
    embedFailed: 0, budgetHit: false, poolSize: 0, lastError: null,
  };
  const fail = (what: string, e: unknown) => {
    report.lastError = `${what}: ${errText(e)}`;
    deps.log?.(`추천 풀 ${report.lastError}`);
  };

  // ── 서재·지난 무시 ──
  const lib = await db.select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers);
  const libS2 = new Set(lib.flatMap((p) => (p.s2Id ? [p.s2Id] : [])));
  const libArxiv = new Set(lib.flatMap((p) => (p.arxivId ? [p.arxivId] : [])));
  const s2OfPaper = new Map(lib.map((p) => [p.id, p.s2Id] as const));
  const dismissed = new Set(
    (await db.selectDistinct({ s2Id: recommendations.s2Id }).from(recommendations).where(eq(recommendations.action, "dismissed"))).map((r) => r.s2Id),
  );
  const excludedOf = (c: { s2Id: string; arxivId: string | null; title: string | null }): RecommendExcluded | null => {
    if (libS2.has(c.s2Id) || (c.arxivId != null && libArxiv.has(c.arxivId))) return "in_library";
    if (dismissed.has(c.s2Id)) return "dismissed";
    if (c.title != null && WITHDRAWN.test(c.title)) return "withdrawn";
    return null;
  };

  // ── 1. 원천 합집합 ──
  const obs = new Map<string, Obs>();
  const touch = (s2Id: string): Obs => {
    let o = obs.get(s2Id);
    if (!o) {
      o = {
        s2Id, arxivId: null, title: null, year: null, firstAuthor: null, citers: 0, citedBy: 0, s2rec: false, search: false, abstract: null,
        openAccessPdfUrl: null, seedPaperId: null, freshCount: null, refCount: null,
      };
      obs.set(s2Id, o);
    }
    return o;
  };
  const full = deps.searchOnly == null;
  // ① 빈틈 — citationGaps 규칙(서재 보유 제외·키별 서재 편수) 그대로, 상한 없이. 키가 arXiv뿐인 행은 S2 id가 없어 후보가 못 된다.
  for (const g of full ? await citationGaps(db, Number.POSITIVE_INFINITY) : []) {
    if (!g.citedS2Id) continue;
    const o = touch(g.citedS2Id);
    o.citers = g.citers;
    o.arxivId ??= g.citedArxivId;
    o.title ??= g.citedTitle;
    o.year ??= g.citedYear;
    o.openAccessPdfUrl ??= g.citedOpenAccessPdfUrl;
    o.refCount ??= g.citedCitationCount;
  }
  // ② 피인용 — 서재 논문을 인용한 밖 논문, 서재 몇 편을 인용했나(distinct paper_id).
  const rec = !full ? [] : await db.select({
    paperId: paperReception.paperId, s2Id: paperReception.citingS2Id, title: paperReception.citingTitle, arxivId: paperReception.citingArxivId,
  }).from(paperReception).where(isNotNull(paperReception.citingS2Id));
  const citedBy = new Map<string, Set<string>>();
  for (const r of rec) {
    const o = touch(r.s2Id!);
    o.title ??= r.title;
    o.arxivId ??= r.arxivId;
    const set = citedBy.get(r.s2Id!) ?? new Set<string>();
    set.add(r.paperId);
    citedBy.set(r.s2Id!, set);
  }
  for (const [s2Id, set] of citedBy) obs.get(s2Id)!.citedBy = set.size;
  // ③ S2 추천 — 중심마다 대표 논문 1편(같은 논문이 여러 중심의 대표면 한 번). 예산·상한 안에서.
  const seeds = [...new Set(profile.centroids.flatMap((c) => (c.seedPaperId ? [c.seedPaperId] : [])))]
    .flatMap((pid) => { const s2 = s2OfPaper.get(pid); return s2 ? [{ pid, s2 }] : []; });
  let streak = 0;
  for (const seed of full ? seeds.slice(0, S2REC_MAX_CALLS) : []) {
    if (report.s2Calls >= budget) { report.budgetHit = true; break; }
    report.s2Calls++;
    try {
      const list = await deps.s2Recommend(seed.s2, S2REC_LIMIT);
      streak = 0;
      for (const p of list) {
        const o = touch(p.s2Id);
        o.s2rec = true;
        o.seedPaperId ??= seed.pid;
        o.title = p.title ?? o.title;
        o.arxivId = p.arxivId ?? o.arxivId;
        o.year = p.year ?? o.year;
        o.firstAuthor = p.firstAuthor ?? o.firstAuthor;
        o.openAccessPdfUrl = p.openAccessPdfUrl ?? o.openAccessPdfUrl;
        if (p.citationCount != null) o.freshCount = p.citationCount;
      }
    } catch (e) {
      report.s2Failed++;
      fail("S2 추천", e);
      if (++streak >= S2_MAX_STREAK) break;
    }
  }
  // ④ 검색 — 과제 중심(앵커 태스크·포착 주제, 관심 모델 순서)마다 이름으로 최근 2년 한 번. 예산·상한 안에서.
  if (deps.s2Search) {
    const yearFrom = now.getUTCFullYear() - 1;
    const seen = new Set<string>();
    streak = 0;
    for (const c of deps.searchOnly ?? searchCentroids(profile)) {
      if (report.s2Calls >= budget) { report.budgetHit = true; break; }
      report.s2Calls++;
      report.searchCalls++;
      try {
        const list = await deps.s2Search(c.label, yearFrom);
        streak = 0;
        for (const p of list) {
          const o = touch(p.s2Id);
          o.search = true;
          o.title = p.title ?? o.title;
          o.arxivId = p.arxivId ?? o.arxivId;
          o.year = p.year ?? o.year;
          o.firstAuthor = p.firstAuthor ?? o.firstAuthor;
          o.abstract = p.abstract ?? o.abstract;
          o.openAccessPdfUrl = p.openAccessPdfUrl ?? o.openAccessPdfUrl;
          if (p.citationCount != null) o.freshCount = p.citationCount;
          seen.add(p.s2Id);
        }
      } catch (e) {
        report.s2Failed++;
        fail(`S2 검색 '${c.label}'`, e);
        if (++streak >= S2_MAX_STREAK) break;
      }
    }
    report.searched = seen.size;
  }

  // ── 2·3. 제외·구조 점수 → 행 쓰기 ──
  const existing = new Map(
    (await db.select({
      s2Id: recommendationCandidates.s2Id, arxivId: recommendationCandidates.arxivId, title: recommendationCandidates.title,
      year: recommendationCandidates.year, firstAuthor: recommendationCandidates.firstAuthor,
      citationCount: recommendationCandidates.citationCount, countedAt: recommendationCandidates.countedAt,
      excludedReason: recommendationCandidates.excludedReason, sources: recommendationCandidates.sources, structural: recommendationCandidates.structural,
      detailFetchedAt: recommendationCandidates.detailFetchedAt, openAccessPdfUrl: recommendationCandidates.openAccessPdfUrl,
    }).from(recommendationCandidates)).map((r) => [r.s2Id, r] as const),
  );
  const inserts: (typeof recommendationCandidates.$inferInsert)[] = [];
  const touchedIds: string[] = [];
  /** 검색 응답의 초록으로 이번에 상세를 대신한 후보 수 — 상세 80에서 뺀다(회차당 임베딩 재료 ≤ 80). */
  let searchPending = 0;
  for (const o of obs.values()) {
    const kinds: RecommendSource[] = [];
    if (o.citers > 0) kinds.push("gap");
    if (o.citedBy > 0) kinds.push("reception");
    if (o.s2rec) kinds.push("s2rec");
    if (o.search) kinds.push("search");
    const old = existing.get(o.s2Id);
    // 검색만 한 보충이면 기존 원천에 search를 더한다(빈틈·피인용 재료는 이번에 안 봤을 뿐 그대로다). 순서는 RECOMMEND_SOURCES 순.
    const sources: CandidateSources = !full && old
      ? {
        kinds: RECOMMEND_SOURCES.filter((k) => (old.sources.kinds ?? []).includes(k) || kinds.includes(k)),
        citers: old.sources.citers, citedBy: old.sources.citedBy, seedPaperId: old.sources.seedPaperId,
      }
      : { kinds, citers: o.citers, citedBy: o.citedBy, seedPaperId: o.seedPaperId };
    const structural = structuralScore(sources, o.freshCount ?? old?.citationCount ?? o.refCount);
    const title = o.title ?? old?.title ?? null;
    const arxivId = o.arxivId ?? old?.arxivId ?? null;
    const openAccessPdfUrl = o.openAccessPdfUrl ?? old?.openAccessPdfUrl ?? null; // 새 값이 있을 때만 바꾼다(지우지 않는다)
    const reason = excludedOf({ s2Id: o.s2Id, arxivId, title });
    if (reason) report.excluded++;
    // 검색이 초록을 줬고 아직 상세를 안 받았다 — 상세 호출 없이 그 초록으로 임베딩 재료가 된다.
    const searchDetail = o.search && o.abstract != null && old?.detailFetchedAt == null;
    if (searchDetail && reason == null) searchPending++;
    const detail = searchDetail ? { abstract: o.abstract, detailFetchedAt: now } : {};
    if (!old) {
      const count = o.freshCount ?? o.refCount;
      inserts.push({
        s2Id: o.s2Id, arxivId, openAccessPdfUrl, title, year: o.year, firstAuthor: o.firstAuthor,
        citationCount: count, countedAt: count != null ? now : null,
        sources, structural, firstSeenAt: now, lastSeenAt: now, excludedReason: reason, ...detail,
      });
      report.added++;
      continue;
    }
    report.refreshed++;
    touchedIds.push(o.s2Id); // last_seen_at은 아래에서 묶어서 — 바뀐 칸이 없으면 행 하나씩 쓰지 않는다(재회차마다 수천 행)
    const set: Partial<typeof recommendationCandidates.$inferInsert> = {
      arxivId, openAccessPdfUrl, title, year: o.year ?? old.year, firstAuthor: o.firstAuthor ?? old.firstAuthor, sources, structural, excludedReason: reason, ...detail,
    };
    const same = arxivId === old.arxivId && openAccessPdfUrl === old.openAccessPdfUrl && title === old.title && set.year === old.year && set.firstAuthor === old.firstAuthor
      && Math.fround(structural) === old.structural && reason === old.excludedReason && sameSources(sources, old.sources) // real = float4
      && !searchDetail;
    if (o.freshCount != null) Object.assign(set, pushCount(old, o.freshCount, now));
    else if (old.citationCount == null && o.refCount != null) Object.assign(set, { citationCount: o.refCount, countedAt: now });
    else if (same) continue;
    await db.update(recommendationCandidates).set(set).where(eq(recommendationCandidates.s2Id, o.s2Id));
  }
  for (let i = 0; i < inserts.length; i += CHUNK) await db.insert(recommendationCandidates).values(inserts.slice(i, i + CHUNK));
  for (let i = 0; i < touchedIds.length; i += CHUNK) {
    await db.update(recommendationCandidates).set({ lastSeenAt: now }).where(inArray(recommendationCandidates.s2Id, touchedIds.slice(i, i + CHUNK)));
  }
  // 이번에 안 걸린 기존 행 — 제외 사유만 다시 본다(그 사이 수집·무시됐을 수 있다).
  for (const old of existing.values()) {
    if (obs.has(old.s2Id)) continue;
    const reason = excludedOf(old);
    if (reason !== old.excludedReason) {
      await db.update(recommendationCandidates).set({ excludedReason: reason }).where(eq(recommendationCandidates.s2Id, old.s2Id));
    }
  }

  // ── 4. 상세(초록) — 구조 점수 상위, 임베딩 없는 것만 센다 ──
  const needEmbedding = or(isNull(recommendationCandidates.embedding), ne(recommendationCandidates.embeddingModel, model), isNull(recommendationCandidates.embeddingModel));
  const want = await db.select({
    s2Id: recommendationCandidates.s2Id, arxivId: recommendationCandidates.arxivId, title: recommendationCandidates.title,
    year: recommendationCandidates.year, firstAuthor: recommendationCandidates.firstAuthor,
    citationCount: recommendationCandidates.citationCount, countedAt: recommendationCandidates.countedAt,
    openAccessPdfUrl: recommendationCandidates.openAccessPdfUrl,
  }).from(recommendationCandidates)
    .where(and(isNull(recommendationCandidates.excludedReason), isNull(recommendationCandidates.detailFetchedAt), needEmbedding))
    .orderBy(desc(recommendationCandidates.structural), recommendationCandidates.s2Id)
    .limit(full ? Math.max(0, DETAIL_PER_ROUND - searchPending) : 0); // 검색만 한 보충은 상세를 부르지 않는다
  streak = 0;
  const detailBudget = budget - (deps.s2Batch ? COUNT_BATCH_RESERVE : 0); // 인용 수 묶음 몫을 남긴다
  for (const c of want) {
    if (report.s2Calls >= detailBudget) { report.budgetHit = true; break; }
    report.s2Calls++;
    try {
      const d = await deps.s2Get(c.s2Id);
      streak = 0;
      report.fetched++;
      const title = d?.title ?? c.title;
      const arxivId = d?.arxivId ?? c.arxivId;
      const set: Partial<typeof recommendationCandidates.$inferInsert> = {
        title, arxivId, openAccessPdfUrl: d?.openAccessPdfUrl ?? c.openAccessPdfUrl, abstract: d?.abstract ?? null, year: d?.year ?? c.year, firstAuthor: d?.firstAuthor ?? c.firstAuthor,
        detailFetchedAt: now, excludedReason: excludedOf({ s2Id: c.s2Id, arxivId, title }),
      };
      if (d?.citationCount != null) Object.assign(set, pushCount(c, d.citationCount, now));
      await db.update(recommendationCandidates).set(set).where(eq(recommendationCandidates.s2Id, c.s2Id));
    } catch (e) {
      report.s2Failed++;
      fail(`S2 상세 ${c.s2Id}`, e);
      if (++streak >= S2_MAX_STREAK) break;
    }
  }

  // ── 임베딩 — 상세를 받았고 제외 아니며 현재 모델 임베딩이 없는 후보(이번 상세분 + 지난 실패분) ──
  const toEmbed = await db.select({ s2Id: recommendationCandidates.s2Id, title: recommendationCandidates.title, abstract: recommendationCandidates.abstract })
    .from(recommendationCandidates)
    .where(and(isNull(recommendationCandidates.excludedReason), isNotNull(recommendationCandidates.detailFetchedAt), needEmbedding))
    .orderBy(desc(recommendationCandidates.structural), recommendationCandidates.s2Id)
    .limit(EMBED_PER_ROUND);
  streak = 0;
  for (const c of toEmbed) {
    if (!c.title && !c.abstract) continue; // 글이 없으면 임베딩할 것이 없다
    const titleOnly = !c.abstract;
    const text = titleOnly ? c.title! : `${c.title ?? ""}\n\n${c.abstract}`; // 512토큰 절단 — 중요한 것(제목)이 앞
    try {
      const v = await deps.embed(text);
      streak = 0;
      await db.update(recommendationCandidates).set({ embedding: v, embeddingModel: model, titleOnly }).where(eq(recommendationCandidates.s2Id, c.s2Id));
      report.embedded++;
    } catch (e) {
      report.embedFailed++;
      fail(`임베딩 ${c.s2Id}`, e);
      if (++streak >= EMBED_MAX_STREAK) break;
    }
  }

  // ── 5. 인용 수 묶음 갱신(2묶음 D) — 순위 대상(제외 아님 ∧ 현재 모델 임베딩) 전부의 인용 수를 `/paper/batch` 500개씩 받아 prev_*를 민다.
  // 두 번째 주부터 인용 속도가 두 관측의 차로 잰다(연평균 근사 탈출 — rank.ts velocityOf). 이번 회차에 이미 읽은 값(상세·추천·검색)은 같은 회차라
  // 덮어쓰기만 한다(pushCount). 검색만 한 보충(주제 회차)은 하지 않는다.
  // 같은 응답의 arXiv·공개 PDF(0071)도 적는다 — 상세를 이미 받은 후보(detail_fetched_at 있음)는 상세를 다시 부르지 않으므로 이 길이 아니면 수집 경로가
  // 영영 비어 있다. 새 값이 있고 다를 때만(지우지 않는다) · 새 arXiv가 서재에 있으면 in_library. 이미 만든 묶음 행은 건드리지 않는다(다음 묶음부터).
  if (full && deps.s2Batch) {
    const ranked = await db.select({
      s2Id: recommendationCandidates.s2Id, citationCount: recommendationCandidates.citationCount, countedAt: recommendationCandidates.countedAt,
      arxivId: recommendationCandidates.arxivId, title: recommendationCandidates.title, openAccessPdfUrl: recommendationCandidates.openAccessPdfUrl,
    }).from(recommendationCandidates)
      .where(and(isNull(recommendationCandidates.excludedReason), isNotNull(recommendationCandidates.embedding), eq(recommendationCandidates.embeddingModel, model)))
      .orderBy(recommendationCandidates.s2Id);
    const prior = new Map(ranked.map((r) => [r.s2Id, r] as const));
    streak = 0;
    for (let i = 0; i < ranked.length; i += S2_BATCH_MAX) {
      if (report.s2Calls >= budget) { report.budgetHit = true; break; }
      const ids = ranked.slice(i, i + S2_BATCH_MAX).map((r) => r.s2Id);
      report.s2Calls++;
      report.countCalls++;
      try {
        const facts = await deps.s2Batch(ids);
        streak = 0;
        for (const [s2Id, f] of facts) {
          const old = prior.get(s2Id);
          if (!old) continue;
          const set: Partial<typeof recommendationCandidates.$inferInsert> = {};
          if (f.citationCount != null) {
            Object.assign(set, pushCount(old, f.citationCount, now));
            report.recounted++;
          }
          if (f.arxivId != null && f.arxivId !== old.arxivId) {
            set.arxivId = f.arxivId;
            const reason = excludedOf({ s2Id, arxivId: f.arxivId, title: old.title });
            if (reason) set.excludedReason = reason;
          }
          if (f.openAccessPdfUrl != null && f.openAccessPdfUrl !== old.openAccessPdfUrl) set.openAccessPdfUrl = f.openAccessPdfUrl;
          if (Object.keys(set).length === 0) continue;
          await db.update(recommendationCandidates).set(set).where(eq(recommendationCandidates.s2Id, s2Id));
        }
      } catch (e) {
        report.s2Failed++;
        fail("S2 인용 수 묶음", e);
        if (++streak >= S2_MAX_STREAK) break;
      }
    }
  }

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(recommendationCandidates)
    .where(and(isNull(recommendationCandidates.excludedReason), isNotNull(recommendationCandidates.embedding), eq(recommendationCandidates.embeddingModel, model)));
  report.poolSize = Number(n);
  return report;
}

/**
 * 제외 사유만 다시 맞춘다(2묶음 B — 풀을 다시 채우지 않는 소비 트리거 회차, S2 0회). 그 사이 서재에 들어온 후보(s2_id·arxiv_id) → in_library,
 * [관심 없음]을 받은 후보 → dismissed(제외 아님일 때만). 철회·제외 해제는 전체 회차(refreshCandidatePool)의 몫이다. 반환 = 바뀐 행 수.
 */
export async function syncExclusions(db: Db): Promise<number> {
  const c = recommendationCandidates;
  const libS2 = db.select({ v: papers.s2Id }).from(papers).where(isNotNull(papers.s2Id));
  const libArxiv = db.select({ v: papers.arxivId }).from(papers).where(isNotNull(papers.arxivId));
  const inLib = await db.update(c).set({ excludedReason: "in_library" })
    .where(and(or(isNull(c.excludedReason), ne(c.excludedReason, "in_library")), or(inArray(c.s2Id, libS2), inArray(c.arxivId, libArxiv))))
    .returning({ s2Id: c.s2Id });
  const dismissedIds = db.selectDistinct({ v: recommendations.s2Id }).from(recommendations).where(eq(recommendations.action, "dismissed"));
  const dis = await db.update(c).set({ excludedReason: "dismissed" })
    .where(and(isNull(c.excludedReason), inArray(c.s2Id, dismissedIds)))
    .returning({ s2Id: c.s2Id });
  return inLib.length + dis.length;
}

/** jsonb는 키 순서를 바꿔 저장한다 — 문자열 비교 대신 칸별로. */
function sameSources(a: CandidateSources, b: CandidateSources): boolean {
  return a.kinds.join(",") === (b.kinds ?? []).join(",") && a.citers === b.citers && a.citedBy === b.citedBy && a.seedPaperId === b.seedPaperId;
}

/** 이번 관측으로 인용 수를 민다 — 앞 관측(citation_count·counted_at)이 **앞 회차**의 것이면 prev_*로. 같은 회차 안의 두 관측(S2 추천 응답 →
 *  상세)은 덮어쓰기만 한다(간격 0의 두 점으로 속도를 재지 않는다). */
function pushCount(old: { citationCount: number | null; countedAt: Date | null }, fresh: number, now: Date) {
  return old.citationCount != null && old.countedAt != null && old.countedAt.getTime() < now.getTime()
    ? { prevCitationCount: old.citationCount, prevCountedAt: old.countedAt, citationCount: fresh, countedAt: now }
    : { citationCount: fresh, countedAt: now };
}
