/**
 * 저자↔기관 이동(기관 스펙 §7 institutionMovements — D1 세 목적 중 "이동 네트워크"의 결정론 재료).
 * **첫 소속만 읽는 것은 의도다**(기관 후속 ⑤ 리뷰 m3): 이동은 저자의 주 소속 궤적이라 paper_authors.affiliation(= affiliations[0])만
 * 쓰고, 겸직의 둘째 소속은 이동으로 세지 않는다(링크·저자 수·스냅샷은 배열 전부 — 재구축 ①).
 * 저자별 (year, inst) 열 = paper_authors.affiliation(논문 연도 = yearStr(publicationDate)) + 꼬리로
 * authors.current_affiliation(year null = "현재"). 둘 다 aliases로 접고 흡수처를 해소(loadAliasMap) —
 * 합병(merged_into)은 이동으로 세지 않는다(D3). 연도 asc(동년은 논문 title asc — 코드유닛 비교,
 * author-snapshot.ts cmpTitle 관례) 정렬 뒤 **인접 서로 다른 기관 쌍**이 이동 1건. 연도 없는 논문·
 * 미접힘 소속은 열에서 빠진다(자리를 정할 수 없다). 저자 순서는 slug asc(결정론).
 * parent 접기는 소비처(E 소형 그래프 토글)가 collapseToParent로 매핑한다 — 여기서 미리 접지 않는다.
 */
import { eq, isNotNull } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadAliasMap, type InstitutionPreload } from "./rebuild";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";

export type InstitutionMove = {
  authorId: string; authorSlug: string; authorName: string;
  fromId: string; toId: string;
  year: string | null;            // 도착 논문의 연도 · current 꼬리는 null
  source: "paper" | "current";    // 도착 칸의 원천
};

/** pre: 같은 요청에서 이미 읽은 별칭 맵(또는 기관 전량)을 넘기면 다시 읽지 않는다(InstitutionPreload — 결과 동일). */
export async function institutionMovements(db: Db, pre?: InstitutionPreload): Promise<InstitutionMove[]> {
  const aliasMap = pre?.aliasMap ?? (await loadAliasMap(db, pre?.insts));
  const rows = await db
    .select({ authorId: paperAuthors.authorId, affiliation: paperAuthors.affiliation, publicationDate: papers.publicationDate, title: papers.title })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(isNotNull(paperAuthors.affiliation));
  const authorRows = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation })
    .from(authors)
    .orderBy(authors.slug);

  type Cell = { instId: string; year: string; title: string };
  const byAuthor = new Map<string, Cell[]>();
  for (const r of rows) {
    const instId = aliasMap.get(aliasKey(r.affiliation!));
    const year = yearStr(r.publicationDate);
    if (!instId || !year) continue;
    let arr = byAuthor.get(r.authorId);
    if (!arr) { arr = []; byAuthor.set(r.authorId, arr); }
    arr.push({ instId, year, title: r.title ?? "" });
  }

  const moves: InstitutionMove[] = [];
  for (const a of authorRows) {
    const column: { instId: string; year: string | null; source: "paper" | "current" }[] = (byAuthor.get(a.id) ?? [])
      .sort((x, y) => cmpStr(x.year, y.year) || cmpStr(x.title, y.title))
      .map((c) => ({ instId: c.instId, year: c.year, source: "paper" as const }));
    const cur = a.currentAffiliation ? aliasMap.get(aliasKey(a.currentAffiliation)) : undefined;
    if (cur) column.push({ instId: cur, year: null, source: "current" });
    for (let i = 1; i < column.length; i++) {
      const prev = column[i - 1];
      const next = column[i];
      if (prev.instId === next.instId) continue;
      moves.push({ authorId: a.id, authorSlug: a.slug, authorName: a.name, fromId: prev.instId, toId: next.instId, year: next.year, source: next.source });
    }
  }
  return moves;
}

/** 상위로 접기 — parentOf: institutionId → parentId|null(깊이 ≤ 2라 한 단계). 접은 뒤 같은 기관이면 이동이 아니다. */
export function collapseToParent(moves: InstitutionMove[], parentOf: Map<string, string | null>): InstitutionMove[] {
  const top = (id: string) => parentOf.get(id) ?? id;
  const out: InstitutionMove[] = [];
  for (const m of moves) {
    const fromId = top(m.fromId);
    const toId = top(m.toId);
    if (fromId === toId) continue;
    out.push({ ...m, fromId, toId });
  }
  return out;
}
