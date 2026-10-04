/**
 * 인용 검증 프롬프트(2026-10-04 인박스 스펙 §7 verify.citation 열) — **호출 직전 재독·네트워크 0·도구 없음**(verifier.ts buildPrompt 계약 —
 * 재료가 다 서재에 있다). 두 조각:
 *   loadCitationPromptRows(db, target)  묶음의 쌍마다 재료를 읽는다 — 참고문헌 발췌(signals.excerpt)·매칭 근거(signals.matchEvidence)·
 *                                       인용하는 논문 제목 ↔ 서재 논문의 제목·저자(1저자 + 수)·연도(arXiv 기준)·arXiv id·출처(정본 약칭·연도,
 *                                       없으면 원문 출처 문자열). 선별 뒤 이미 판정된(pending이 아닌)·사라진 쌍은 싣지 않는다(답할 필요가 없다).
 *   assembleCitationPrompt(target, rows) 순수 조립 — 쌍 번호는 묶음 안 자리(1부터, target.pairs 순서)라 빠진 쌍이 있어도 번호가 밀리지 않는다
 *                                       (파서·인입이 같은 번호로 쌍을 찾는다).
 */
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { authors, citations, paperAuthors, papers, venues } from "@/db/schema";
import type { Db } from "@/db/client";
import { yearStr } from "@/lib/year";
import { pairKeyOf, type CitationTarget } from "./select";

export type MatchEvidence = { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };

export type CitationPromptRow = {
  /** 묶음 안 자리(1부터 — target.pairs 순서). */
  index: number;
  citingTitle: string;
  excerpt: string | null;
  matchEvidence: MatchEvidence | null;
  citedTitle: string;
  citedFirstAuthor: string | null;
  citedAuthorCount: number;
  citedYear: string | null;
  citedArxivId: string | null;
  citedVenue: string | null;
};

const VERDICT_SCHEMA = `{"pairs": [{"id": 1, "verdict": "same|different|unsure", "reason": "판정 근거 한 문장"}]}`;

function evidenceOf(v: unknown): MatchEvidence | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Record<string, unknown>;
  return typeof e.surname === "string" && typeof e.year === "number" && typeof e.titleTokensHit === "number" && typeof e.titleTokensTotal === "number"
    ? { surname: e.surname, year: e.year, titleTokensHit: e.titleTokensHit, titleTokensTotal: e.titleTokensTotal }
    : null;
}

export async function loadCitationPromptRows(db: Db, target: CitationTarget): Promise<CitationPromptRow[]> {
  if (target.pairs.length === 0) return [];
  const inPairs = sql`(${citations.citingId}, ${citations.citedId}) in (${sql.join(
    target.pairs.map((p) => sql`(${p.citingId}::uuid, ${p.citedId}::uuid)`),
    sql`, `,
  )})`;
  const rows = await db.select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals })
    .from(citations).where(and(inPairs, eq(citations.status, "pending")));
  const sigOf = new Map(rows.map((r) => [pairKeyOf(r), (r.signals ?? {}) as Record<string, unknown>]));
  const ids = [...new Set(rows.flatMap((r) => [r.citingId, r.citedId]))];
  const citedIds = [...new Set(rows.map((r) => r.citedId))];
  const meta = ids.length === 0 ? [] : await db
    .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, pub: papers.publicationDate, venue: papers.venue, venueYear: papers.venueYear, venueShort: venues.shortName })
    .from(papers).leftJoin(venues, eq(venues.id, papers.venueId)).where(inArray(papers.id, ids));
  const metaOf = new Map(meta.map((m) => [m.id, m]));
  const firsts = citedIds.length === 0 ? [] : await db.select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors).innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(and(inArray(paperAuthors.paperId, citedIds), eq(paperAuthors.position, 0)));
  const firstOf = new Map(firsts.map((a) => [a.paperId, a.name]));
  const counts = citedIds.length === 0 ? [] : await db.select({ paperId: paperAuthors.paperId, n: count() })
    .from(paperAuthors).where(inArray(paperAuthors.paperId, citedIds)).groupBy(paperAuthors.paperId);
  const countOf = new Map(counts.map((c) => [c.paperId, Number(c.n)]));

  const out: CitationPromptRow[] = [];
  target.pairs.forEach((p, i) => {
    const sig = sigOf.get(pairKeyOf(p));
    if (!sig) return; // 선별 뒤 판정됨·사라짐 — 싣지 않는다
    const citing = metaOf.get(p.citingId);
    const cited = metaOf.get(p.citedId);
    const venue = cited?.venueShort
      ? `${cited.venueShort}${cited.venueYear != null ? ` ${cited.venueYear}` : ""}`
      : (cited?.venue?.trim() || null);
    out.push({
      index: i + 1,
      citingTitle: citing?.title ?? "(제목 미상)",
      excerpt: typeof sig.excerpt === "string" && sig.excerpt.trim() !== "" ? sig.excerpt : null,
      matchEvidence: evidenceOf(sig.matchEvidence),
      citedTitle: cited?.title ?? "(제목 미상)",
      citedFirstAuthor: firstOf.get(p.citedId) ?? null,
      citedAuthorCount: countOf.get(p.citedId) ?? 0,
      citedYear: yearStr(cited?.pub),
      citedArxivId: cited?.arxivId ?? null,
      citedVenue: venue,
    });
  });
  return out;
}

function pairBlock(r: CitationPromptRow): string {
  const ev = r.matchEvidence;
  const authorsLine = r.citedFirstAuthor
    ? `${r.citedFirstAuthor}${r.citedAuthorCount > 1 ? ` 외 ${r.citedAuthorCount - 1}명` : ""}`
    : "(저자 미상)";
  const cited = [
    `"${r.citedTitle}"`,
    authorsLine,
    r.citedYear ? `${r.citedYear}년(arXiv 게시 기준)` : "연도 미상",
    r.citedArxivId ? `arXiv ${r.citedArxivId}` : null,
    r.citedVenue ? `출처 ${r.citedVenue}` : null,
  ].filter((s): s is string => s != null).join(" · ");
  return [
    `[${r.index}]`,
    `- 인용하는 논문: "${r.citingTitle}"`,
    `- 그 논문의 참고문헌 항목(PDF 발췌): ${r.excerpt ? `"…${r.excerpt}…"` : "(발췌 없음)"}`,
    `- 매칭 근거: ${ev ? `1저자 성 ${ev.surname} · 연도 ${ev.year} · 제목 단어 ${ev.titleTokensHit}/${ev.titleTokensTotal} 일치` : "(기록 없음)"}`,
    `- 서재의 논문: ${cited}`,
  ].join("\n");
}

export function assembleCitationPrompt(target: CitationTarget, rows: readonly CitationPromptRow[]): string {
  return [
    "너는 개인 논문 서재의 인용 연결을 확인한다. 아래 쌍마다, 인용하는 논문의 참고문헌 항목(PDF 발췌)이 서재의 그 논문을 가리키는지 판정하라. 주어진 재료만으로 판단하고 JSON으로만 출력(설명·서문 금지).",
    [
      "## 규율",
      "- same: 같은 논문이다(제목·1저자·연도가 맞는다). 같은 논문의 다른 판(arXiv 판·학회판·저널판)도 same — 서재 연도는 arXiv 게시 기준이라 참고문헌의 게재 연도와 1년 다를 수 있다.",
      "- different: 다른 논문이다(같은 저자의 다른 논문·후속작·제목 낱말만 겹치는 다른 논문 포함).",
      "- unsure: 발췌가 잘렸거나 재료가 모자라 정할 수 없다. 추측해서 same·different를 고르지 마라.",
      "- 모든 쌍에 답하라(빠진 쌍은 재시도 횟수가 오른다). id는 목록의 번호 그대로.",
      "- reason은 한국어 한 문장 — 무엇이 맞고 무엇이 다른지(제목·저자·연도). 근거 없는 판정은 쓰지 마라.",
    ].join("\n"),
    `출력 형식(JSON): ${VERDICT_SCHEMA}`,
    `# 인용 쌍 ${rows.length}건(묶음 ${target.batchId})\n\n${rows.map(pairBlock).join("\n\n")}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

export async function buildCitationPrompt(db: Db, target: CitationTarget): Promise<string> {
  const rows = await loadCitationPromptRows(db, target);
  // 선별~호출 창에 묶음 전부가 판정됐다(사람이 먼저) — 빈 프롬프트를 보내지 않는다(러너 종 단위 try가 failedV로 착지).
  if (rows.length === 0) throw new Error(`묶음의 쌍이 모두 대기에서 빠졌다: ${target.batchId}`);
  return assembleCitationPrompt(target, rows);
}
