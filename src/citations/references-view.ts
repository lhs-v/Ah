import { eq } from "drizzle-orm";
import { papers, paperReferences, citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { yearOf } from "@/lib/year";
import { canCollect } from "@/ingest/collect-rule";

// local_only(§1.9): citingId=이 논문인 citations 중 paperReferences에 대응이 없는 행 — 본문에서
// 발견됐으나 S2 참고문헌 목록 밖. 목록 말미 "본문 발견(S2 목록 밖)" 그룹으로 표시.
export type RefState = "in_corpus" | "collectable" | "info_only" | "local_only";
// 참고문헌 출처 표기(Task 4, PDF 서지 파싱 플랜 §탭 소스 표기): paper_references.source를 그대로 통과.
// local_only 행(citations 유래, paper_references 대응 없음)은 "local" 고정 — 탭 안내 문구가 s2/pdf
// 혼재 여부만 보므로 local_only는 pdf 카운트에서 자연히 제외된다.
export type ReferenceRow = {
  citedS2Id: string | null; citedArxivId: string | null;
  citedTitle: string | null; citedYear: number | null; citedAuthors: string[];
  citedCitationCount: number | null; citedOpenAccessPdfUrl: string | null;
  state: RefState;
  corpusPaperId: string | null;                       // in_corpus·local_only일 때
  tier: "load" | "nominal" | null; grade: number; mentionCount: number; // citations 동반(§3.4 팝오버 뱃지)
  influential: boolean; sections: string[];           // §1.9 — signals에서 실값 통과(TierBadge 하드코딩 제거)
  source: "s2" | "pdf" | "local";
};

function readCiteSignals(c: { tier: "load" | "nominal" | null; grade: number; signals: unknown } | undefined) {
  const sig = (c?.signals ?? {}) as Record<string, unknown>;
  return {
    tier: c?.tier ?? null,
    grade: c?.grade ?? 0,
    mentionCount: typeof sig.mentionCount === "number" ? sig.mentionCount : 0,
    influential: Boolean(sig.influential),
    sections: Array.isArray(sig.sections) ? (sig.sections as string[]) : [],
  };
}

/** 논문의 참고문헌을 4상태로 (§3.1·§1.9). 정렬: in_corpus → collectable → info_only → local_only.
 *  같은 상태끼리는 인용수 내림차순(local_only는 grade 내림). */
export async function paperReferencesView(db: Db, paperId: string): Promise<ReferenceRow[]> {
  const refs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, paperId));
  const corpus = await db.select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId, title: papers.title, year: papers.publicationDate }).from(papers);
  const byS2 = new Map(corpus.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id]));
  const byArxiv = new Map(corpus.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id]));
  const infoOf = new Map(corpus.map((p) => [p.id, p] as const));
  const cites = await db.select().from(citations).where(eq(citations.citingId, paperId));
  const citeOf = new Map(cites.map((c) => [c.citedId, c]));

  // paperReferences가 코퍼스로 매칭한 corpusPaperId 집합 — local_only 판정(이 집합 밖 citation)용.
  const refMatchedCorpusIds = new Set<string>();

  const rows: ReferenceRow[] = refs.map((r) => {
    const matched = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    if (matched) refMatchedCorpusIds.add(matched);
    const c = matched ? citeOf.get(matched) : undefined;
    // 수집 가능 = 수집 입구와 같은 규칙(collect-rule canCollect — 2026-11-25: arXiv·공개 PDF가 없어도 S2 신원이 있으면 서지만 있는 논문으로 들인다 ·
    // 버튼 글자가 "+ 수집"·"+ 서지만 수집"으로 갈래를 말한다). 표시만 = 신원이 하나도 없는 줄(PDF 서지 파싱 참고문헌 등).
    const state: RefState = matched ? "in_corpus"
      : canCollect({ arxivId: r.citedArxivId, openAccessPdfUrl: r.citedOpenAccessPdfUrl, s2Id: r.citedS2Id, doi: r.citedDoi }) ? "collectable" : "info_only";
    return {
      citedS2Id: r.citedS2Id, citedArxivId: r.citedArxivId, citedTitle: r.citedTitle, citedYear: r.citedYear,
      citedAuthors: r.citedAuthors ?? [], citedCitationCount: r.citedCitationCount,
      citedOpenAccessPdfUrl: r.citedOpenAccessPdfUrl, state,
      corpusPaperId: matched,
      source: r.source,
      ...readCiteSignals(c),
    };
  });

  // ── 로컬 전용 병합(§1.9): refs에 대응 없는 citation(citingId=이 논문) → local_only 행 ──
  for (const c of cites) {
    if (refMatchedCorpusIds.has(c.citedId)) continue; // 이미 참고문헌 목록에 잡힘
    const info = infoOf.get(c.citedId);
    if (!info) continue; // 코퍼스에 없는 대상은 표현 불가(방어)
    rows.push({
      citedS2Id: info.s2Id, citedArxivId: info.arxivId, citedTitle: info.title,
      citedYear: yearOf(info.year),
      citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null,
      state: "local_only", corpusPaperId: c.citedId,
      source: "local",
      ...readCiteSignals(c),
    });
  }

  const rank = { in_corpus: 0, collectable: 1, info_only: 2, local_only: 3 } as const;
  return rows.sort((a, b) => {
    if (rank[a.state] !== rank[b.state]) return rank[a.state] - rank[b.state];
    // local_only는 인용수가 없으니 grade 내림, 그 외는 인용수 내림.
    if (a.state === "local_only") return b.grade - a.grade;
    return (b.citedCitationCount ?? -1) - (a.citedCitationCount ?? -1);
  });
}
