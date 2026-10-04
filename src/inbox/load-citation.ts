/**
 * 인용 확인 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 citation 행) — 인박스 로더(구 GET /api/reconcile
 * 본문을 옮겼다 — 그 GET은 소비처가 없어 지웠다).
 *
 * 두 질문, 한 덱(신원 먼저 · 중요도 뒤). 술어는 src/citations/awaiting.ts 한 벌:
 *   identity    citationAwaitingUser(잡 켜짐) — 3층 퍼지·짧은 제목 probable 매칭 중 **사람 차례**(verify.citation이 켜져 있으면 LLM이
 *               못 정함·시도 소진·사람이 LLM을 뒤집은 쌍만, 꺼져 있으면 pending 전부 — 스펙 §7). "이 참고문헌이 서재의 이 논문인가?" —
 *               대기 수(counts.ts citation)와 같은 술어. LLM이 남긴 사유(signals.identityLlm)를 카드가 보인다.
 *   importance  CITATION_IMPORTANCE_OPTIONAL(auto ∧ needsLlm ∧ 구 judge 판정 없음) — 연결은 확실하나 규칙이 성격을 못 정한 쌍.
 *               "하중인가 명목인가?" — 선택(대기 수 밖). /status "규칙 미판정 인용" 수(status-data needsLlm)와 같은 상수.
 * 따로 한 덱(`?scope=llm` — loadCitationLlmDeck): LLM이 최근 CITATION_LLM_RECENT_DAYS일에 판정한 쌍(CITATION_LLM_DECIDED) — 대기 수 밖의
 * 선택 목록이고 행동은 [되돌리기] 하나(기존 undo — 되돌리면 사람 대기로). 인용 흐름 아래 링크 줄(citationLlmLabel)의 수와 같은 술어.
 * 순서: 질문별로 묶고, 그 안은 인용하는 논문 제목 → 인용된 논문 제목(같은 논문의 참고문헌이 이어 나온다 — 맥락 전환을 줄인다).
 * 피인용 서지(1저자·저자 수·연도·arXiv)를 동봉한다(07-18 대조 UI — 발췌와 나란히). 중요도 판단 재료로 본문 멘션 문장 최대 3.
 */
import { and, asc, count, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, citationMentions, citations, paperAuthors, papers } from "@/db/schema";
import {
  CITATION_IMPORTANCE_OPTIONAL, CITATION_LLM_DECIDED, citationAwaitingLlm, citationAwaitingUser, loadCitationJobOn,
} from "@/citations/awaiting";
import { LLM_TURN_HREF, inboxHref, llmTurnLabel } from "@/inbox/streams";
import { yearStr } from "@/lib/year";
import { cmpStr } from "@/lib/cmp";

/** LLM 인용 확인의 판정 기록(verify.citation 인입 — src/verify/citation/apply.ts · 되돌리기의 overruled — src/citations/decide.ts). */
export type CitationLlmRecord = {
  verdict?: "same" | "different" | "unsure"; reason?: string; at?: string; excerptHash?: string;
  attempts?: number; overruled?: boolean;
};

export type CitationSignals = {
  matchKey?: string; excerpt?: string;
  influential?: boolean; intents?: string[]; mentionCount?: number; sections?: string[];
  triangleImplied?: boolean;
  llmJudged?: boolean; llmTier?: "load" | "nominal"; llmConfidence?: number;
  /** 3층 퍼지 매칭 근거(07-18 대조 UI) — 매처가 "왜 같은 논문이라 봤는지". */
  matchEvidence?: { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };
  identityLlm?: CitationLlmRecord;
  /** 판정 주체 — LLM 판정이면 "llm"(사람 판정은 없음). */
  decidedBy?: "llm";
};

/** `?scope=llm` 선택 목록이 보는 기간(스펙 §7 "최근 30일"). */
export const CITATION_LLM_RECENT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CitationScope = "pending" | "llm";

/** ?scope= 해석 — "llm"만 LLM 판정 선택 목록, 그 밖(없음·오타)은 대기 목록(출처의 parseVenueScope와 같은 규칙). */
export function parseCitationScope(v: string | null | undefined): CitationScope {
  return v === "llm" ? "llm" : "pending";
}

/** LLM 판정 선택 목록 주소(대기 목록은 inboxHref("citation")). */
export const CITATION_LLM_HREF = `${inboxHref("citation")}&scope=llm`;

/** 선택 목록의 이름(목록 위 줄) — 화면(page.tsx)과 테스트가 같은 말을 쓰게 한 벌. */
export function citationLlmCountLabel(n: number): string {
  return `LLM이 확인한 인용 ${n}건(최근 ${CITATION_LLM_RECENT_DAYS}일)`;
}

/** 선택 목록 링크 문구(인용 흐름 아래 줄). */
export function citationLlmLabel(n: number): string {
  return `${citationLlmCountLabel(n)} — 살펴보기`;
}

/** 기계 차례 줄의 목적지 — 인용 검증 잡의 켜기·상한·[지금 실행]이 있는 곳(출처 흐름 줄과 한 벌 — streams.ts LLM_TURN_HREF). */
export const CITATION_LLM_TURN_HREF = LLM_TURN_HREF;

/** 기계 차례 줄 문구(인용 흐름 아래) — 데몬이 멈춰 있어도 LLM이 안 본 대기 쌍이 화면 어디엔가 보이게(리뷰 4). 문구 틀은 출처 흐름과
 *  한 벌(streams.ts llmTurnLabel). */
export function citationLlmTurnLabel(n: number): string {
  return llmTurnLabel(n, "쌍", "인용 검증");
}

/** 기계 차례인 쌍 수 — /status "인용 검증 대기"와 같은 술어(citationAwaitingLlm — 잡이 꺼져 있으면 0: 그 쌍들은 사람 차례로 덱에 있다). */
export async function countCitationAwaitingLlm(db: Db): Promise<number> {
  const on = await loadCitationJobOn(db);
  const [row] = await db.select({ n: count() }).from(citations).where(citationAwaitingLlm(on));
  return Number(row?.n ?? 0);
}

const llmRecent = (now: Date): SQL =>
  and(CITATION_LLM_DECIDED, gte(citations.decidedAt, new Date(now.getTime() - CITATION_LLM_RECENT_DAYS * DAY_MS)))!;

/** 최근 LLM 판정 수 — 인용 흐름 아래 링크 줄(0이면 줄이 없다). */
export async function countCitationLlmRecent(db: Db, now: Date = new Date()): Promise<number> {
  const [row] = await db.select({ n: count() }).from(citations).where(llmRecent(now));
  return Number(row?.n ?? 0);
}

export type CitationItem = {
  /** identity·importance = 인용 확인 덱 · llm = `?scope=llm` 선택 목록(LLM이 판정한 쌍). */
  kind: "identity" | "importance" | "llm";
  citingId: string; citedId: string; citingTitle: string; citedTitle: string;
  citedArxivId: string | null; citedYear: string | null;
  citedFirstAuthor: string | null; citedAuthorCount: number;
  /** 본문 멘션 문장(최대 3) — 중요도 판단 재료(07-18). */
  mentions: string[];
  signals: CitationSignals;
};

const MENTIONS_PER_PAIR = 3;
const pairKey = (it: { citingId: string; citedId: string }) => `${it.citingId}|${it.citedId}`;

type CitationRow = typeof citations.$inferSelect;

export async function loadCitationDeck(db: Db): Promise<CitationItem[]> {
  const on = await loadCitationJobOn(db);
  const rows = await db
    .select()
    .from(citations)
    .where(or(citationAwaitingUser(on), CITATION_IMPORTANCE_OPTIONAL));
  const items = await itemsOf(db, rows, (r) => (r.status === "pending" ? "identity" : "importance"));
  const rank = (it: CitationItem) => (it.kind === "identity" ? 0 : 1);
  return items.sort((a, b) =>
    rank(a) - rank(b)
    || cmpStr(a.citingTitle, b.citingTitle)
    || cmpStr(a.citedTitle, b.citedTitle)
    || cmpStr(pairKey(a), pairKey(b)));
}

/** `?scope=llm` 선택 목록 — LLM이 최근 30일에 판정한 쌍(최근 판정 먼저). 카드 행동은 [되돌리기] 하나(citation-card.tsx). */
export async function loadCitationLlmDeck(db: Db, now: Date = new Date()): Promise<CitationItem[]> {
  const rows = await db.select().from(citations).where(llmRecent(now));
  const at = new Map(rows.map((r) => [pairKey(r), r.decidedAt?.getTime() ?? 0]));
  const items = await itemsOf(db, rows, () => "llm");
  return items.sort((a, b) => (at.get(pairKey(b)) ?? 0) - (at.get(pairKey(a)) ?? 0) || cmpStr(pairKey(a), pairKey(b)));
}

/** 행 → 카드(피인용 서지·멘션 동봉). 두 덱이 같은 모양을 쓴다. */
async function itemsOf(db: Db, rows: CitationRow[], kindOf: (r: CitationRow) => CitationItem["kind"]): Promise<CitationItem[]> {
  const ids = [...new Set(rows.flatMap((r) => [r.citingId, r.citedId]))];
  const metaRows = ids.length
    ? await db
        .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, pub: papers.publicationDate })
        .from(papers)
        .where(inArray(papers.id, ids))
    : [];
  const metaOf = new Map(metaRows.map((p) => [p.id, p]));
  const citedIds = [...new Set(rows.map((r) => r.citedId))];
  const firstRows = citedIds.length
    ? await db
        .select({ paperId: paperAuthors.paperId, name: authors.name })
        .from(paperAuthors)
        .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
        .where(and(inArray(paperAuthors.paperId, citedIds), eq(paperAuthors.position, 0)))
    : [];
  const firstOf = new Map(firstRows.map((a) => [a.paperId, a.name]));
  const countRows = citedIds.length
    ? await db
        .select({ paperId: paperAuthors.paperId, n: count() })
        .from(paperAuthors)
        .where(inArray(paperAuthors.paperId, citedIds))
        .groupBy(paperAuthors.paperId)
    : [];
  const countOf = new Map(countRows.map((c) => [c.paperId, Number(c.n)]));
  // 멘션은 덱의 쌍만 — 인용하는 논문 단위로 읽으면 그 논문의 다른 참고문헌 멘션까지 전부 온다(결정마다 refresh로 다시 읽는다).
  const mentionRows = rows.length
    ? await db
        .select({ citingId: citationMentions.citingId, citedId: citationMentions.citedId, sentence: citationMentions.sentence })
        .from(citationMentions)
        .where(sql`(${citationMentions.citingId}, ${citationMentions.citedId}) in (${sql.join(
          rows.map((r) => sql`(${r.citingId}::uuid, ${r.citedId}::uuid)`),
          sql`, `,
        )})`)
        .orderBy(asc(citationMentions.ord))
    : [];
  const mentionsOf = new Map<string, string[]>();
  for (const m of mentionRows) {
    const k = pairKey(m);
    const arr = mentionsOf.get(k) ?? [];
    if (arr.length < MENTIONS_PER_PAIR) arr.push(m.sentence);
    mentionsOf.set(k, arr);
  }
  return rows.map((r): CitationItem => {
    const cited = metaOf.get(r.citedId);
    return {
      kind: kindOf(r),
      citingId: r.citingId, citedId: r.citedId,
      citingTitle: metaOf.get(r.citingId)?.title ?? "(제목 미상)",
      citedTitle: cited?.title ?? "(제목 미상)",
      citedArxivId: cited?.arxivId ?? null,
      citedYear: yearStr(cited?.pub),
      citedFirstAuthor: firstOf.get(r.citedId) ?? null,
      citedAuthorCount: countOf.get(r.citedId) ?? 0,
      mentions: mentionsOf.get(pairKey(r)) ?? [],
      signals: (r.signals ?? {}) as CitationSignals,
    };
  });
}
