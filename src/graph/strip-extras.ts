/**
 * 별빛 띠의 덧붙임(지도 UX 스펙 §10 — 시안) — 서버 전용. 띠를 열 때 한 번 부른다(/api/papers/[id]/strip-extras). S2를 새로 부르지 않는다 —
 * 예전에 받아 둔 참고문헌(paper_references)만 센다.
 *
 * ① 서재 밖 토대 — 이 논문이 인용했고, 서재 논문 STRIP_SHARED_MIN편 이상이 같이 인용하는데, 서재에는 없는 논문
 *   (Connected Papers "Prior works"·Litmaps 제안 점의 우리 판 — 서재가 계속 기대는데 아직 없는 것). 실측 2026-11-10: 논문당 중앙 13편.
 * ② 같은 빛 — 서로 인용하지 않지만 같은 참고문헌 위에 선 서재 논문(서지 결합). 흔한 참고문헌(서재 STRIP_GENERIC_MAX편 넘게 인용 — GPT-2·AdamW 같은)은
 *   세지 않고, 흔하지 않은 공유 참고문헌이 STRIP_PEER_MIN개 이상일 때만. 순서는 Adamic–Adar(드물게 공유할수록 무겁다).
 *   서재 안 후속이 없는 2026년 논문(96편 중 74편)의 띠 오른쪽이 비는 자리를 채운다 — 인용한 논문인 척하지 않게 띠 아래 따로 둔다.
 */
import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";

/** 서재 밖 토대 문턱(서재 논문 몇 편 이상이 같이 인용) · 같은 빛 문턱(흔하지 않은 공유 참고문헌 수) · 흔한 참고문헌 경계(서재 몇 편 넘게 인용하면 흔하다). */
export const STRIP_SHARED_MIN = 3;
export const STRIP_PEER_MIN = 3;
export const STRIP_GENERIC_MAX = 15;
/** 응답 상한(띠는 그중 일부만 그린다). */
export const STRIP_EXTRAS_LIMIT = 30;

export type StripFoundation = {
  s2Id: string; title: string | null; year: number | null; citationCount: number | null; sharedBy: number;
  arxivId: string | null; openAccessPdfUrl: string | null; doi: string | null;
};
export type StripPeer = { id: string; shared: number; weight: number };
/** foundationTotal·peerTotal = 상한(STRIP_EXTRAS_LIMIT)으로 자르기 전 전체 수. */
export type StripExtras = { foundations: StripFoundation[]; peers: StripPeer[]; foundationTotal: number; peerTotal: number };

function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  return (res as { rows?: T[] } | null)?.rows ?? [];
}

export async function loadStripExtras(db: Db, paperId: string): Promise<StripExtras> {
  const foundRes = await db.execute(sql`
    with lib as (select id, s2_id, arxiv_id from papers where map_status = 'active'),
    mine as (
      select distinct on (cited_s2_id) cited_s2_id, cited_title, cited_year, cited_citation_count, cited_arxiv_id, cited_open_access_pdf_url, cited_doi
      from paper_references where paper_id = ${paperId} and cited_s2_id is not null
      order by cited_s2_id, cited_citation_count desc nulls last
    ),
    ext as (
      select m.* from mine m
      where not exists (select 1 from lib l where l.s2_id = m.cited_s2_id or (m.cited_arxiv_id is not null and l.arxiv_id = m.cited_arxiv_id))
    ),
    shared as (
      select pr.cited_s2_id, count(distinct pr.paper_id)::int as k, max(pr.cited_citation_count)::int as c
      from paper_references pr join lib on lib.id = pr.paper_id
      where pr.cited_s2_id in (select cited_s2_id from ext)
      group by pr.cited_s2_id
    )
    select e.cited_s2_id as s2_id, e.cited_title as title, e.cited_year as year, s.c as citation_count, s.k as shared_by,
           e.cited_arxiv_id as arxiv_id, e.cited_open_access_pdf_url as oa_pdf, e.cited_doi as doi, count(*) over ()::int as total
    from ext e join shared s using (cited_s2_id)
    where s.k >= ${STRIP_SHARED_MIN}
    order by s.k desc, s.c desc nulls last, e.cited_s2_id
    limit ${STRIP_EXTRAS_LIMIT}
  `);
  const peerRes = await db.execute(sql`
    with lib as (select id from papers where map_status = 'active'),
    libref as (
      select distinct pr.paper_id, pr.cited_s2_id from paper_references pr join lib on lib.id = pr.paper_id where pr.cited_s2_id is not null
    ),
    gen as (select cited_s2_id, count(*)::int as k from libref group by cited_s2_id),
    mine as (select cited_s2_id from libref where paper_id = ${paperId}),
    pairs as (
      select b.paper_id as q, count(*) filter (where g.k <= ${STRIP_GENERIC_MAX})::int as ng, sum(1.0 / ln(1 + g.k))::float8 as aa
      from mine m join libref b on b.cited_s2_id = m.cited_s2_id and b.paper_id <> ${paperId}
      join gen g on g.cited_s2_id = m.cited_s2_id
      group by b.paper_id
    )
    select p.q as id, p.ng as shared, p.aa as weight, count(*) over ()::int as total from pairs p
    where p.ng >= ${STRIP_PEER_MIN}
      and not exists (
        select 1 from citations c where c.status in ('auto', 'approved')
          and ((c.citing_id = ${paperId} and c.cited_id = p.q) or (c.citing_id = p.q and c.cited_id = ${paperId}))
      )
    order by p.aa desc, p.q
    limit ${STRIP_EXTRAS_LIMIT}
  `);
  type FRow = { s2_id: string; title: string | null; year: number | null; citation_count: number | null; shared_by: number; arxiv_id: string | null; oa_pdf: string | null; doi: string | null; total: number };
  type PRow = { id: string; shared: number; weight: number; total: number };
  const fRows = rowsOf<FRow>(foundRes), pRows = rowsOf<PRow>(peerRes);
  return {
    foundations: fRows.map((r) => ({
      s2Id: r.s2_id, title: r.title, year: r.year == null ? null : Number(r.year), citationCount: r.citation_count == null ? null : Number(r.citation_count),
      sharedBy: Number(r.shared_by), arxivId: r.arxiv_id, openAccessPdfUrl: r.oa_pdf, doi: r.doi,
    })),
    peers: pRows.map((r) => ({ id: r.id, shared: Number(r.shared), weight: Number(r.weight) })),
    foundationTotal: fRows.length ? Number(fRows[0].total) : 0,
    peerTotal: pRows.length ? Number(pRows[0].total) : 0,
  };
}
