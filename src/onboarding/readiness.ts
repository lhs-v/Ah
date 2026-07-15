/**
 * 지도 멤버십 준비 판정(F-1 §6.6) — 도착 라운지 체크리스트의 순수 조인 계산.
 *
 * paperReadiness(db, paperId): 6항 각 판정 + ready(전 항목 ok). 저장 없음(가드레일 §6.5 ④ 재계산 가능한 건 저장 금지).
 * pendingEntryList(db): mapStatus='pending_entry' 전부 + 각 readiness(홈 도착 카드 데이터 원천).
 *
 * 두 "정상 통과" 예외:
 *   • CWC: cwcFetchedAt는 있는데 cwcId가 null → CWC에 미등록된 논문(정상). 통과.
 *   • 인용: citations 쌍이 0이어도 이 논문의 참조(paper_references)가 코퍼스와 하나도 안 겹치면
 *     연결할 상대가 애초에 없는 "인용 섬"(정상). 통과.
 */
import { eq, or, inArray, and, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, citations, paperReferences } from "@/db/schema";

export type ReadinessItem = {
  key: "pdf" | "fulltext" | "s2" | "cwc" | "date" | "citations";
  label: string;
  ok: boolean;
  /** 부족·정상통과 원인 한 줄(있으면 카드가 표시). ok=true여도 "미등록(정상)"처럼 통과 사유가 있을 수 있다. */
  cause: string | null;
  /** 행동 힌트: 'retry'(S2 재시도)·'inbox'(분류 인박스)·null(행동 없음). 카드가 버튼으로 렌더. */
  action: "retry" | "inbox" | null;
};

export type Readiness = { items: ReadinessItem[]; ready: boolean };

type PaperRow = {
  id: string;
  status: string;
  pdfPath: string | null;
  fullText: string | null;
  s2FetchedAt: Date | null;
  cwcFetchedAt: Date | null;
  cwcId: string | null;
  publicationDate: string | null;
  arxivId: string | null;
  s2Id: string | null;
};

/**
 * 한 논문의 준비 항목을 계산(조회는 호출부가 이미 했거나, 아래 paperReadiness가 조회).
 *   citedPair: 이 논문이 citing/cited 어느 방향으로든 참여하는 citations 쌍 수(코퍼스 내 연결).
 *   refsIntersectCorpus: 이 논문의 참조 중 코퍼스 논문(s2Id·arxivId)과 매칭되는 수(0이면 인용 섬).
 */
export function computeReadinessItems(
  p: PaperRow,
  citedPair: number,
  refsIntersectCorpus: number,
): Readiness {
  const items: ReadinessItem[] = [];

  // 1) PDF
  items.push({
    key: "pdf",
    label: "PDF",
    ok: !!p.pdfPath,
    cause: p.pdfPath ? null : "원문 PDF가 아직 없습니다.",
    action: null,
  });

  // 2) 본문 추출
  items.push({
    key: "fulltext",
    label: "본문 추출",
    ok: !!p.fullText,
    cause: p.fullText ? null : "본문 텍스트 추출이 아직 안 됐습니다.",
    action: null,
  });

  // 3) S2 메타 — s2FetchedAt 완주 기준. 미완이면 status로 원인 구분.
  const s2Ok = p.s2FetchedAt != null;
  let s2Cause: string | null = null;
  if (!s2Ok) {
    if (p.status === "needs_review") s2Cause = "메타데이터 확인 필요 — arXiv ID 재해소로 재시도하세요.";
    else if (p.status === "failed") s2Cause = "메타 수집 실패 — 재시도가 필요합니다.";
    else s2Cause = "S2 메타 수집이 아직 진행 중입니다.";
  }
  items.push({ key: "s2", label: "S2 메타", ok: s2Ok, cause: s2Cause, action: s2Ok ? null : "retry" });

  // 4) CWC 분류 — cwcFetchedAt 완주 기준. 완료인데 cwcId null이면 "CWC 미등록(정상)" 통과.
  const cwcFetched = p.cwcFetchedAt != null;
  const cwcOk = cwcFetched; // 수확만 끝났으면 통과(등록 여부는 무관)
  const cwcCause = !cwcFetched
    ? "CWC 분류 수확이 아직 안 됐습니다."
    : p.cwcId == null
      ? "CWC 미등록(정상) — paperswithcode.co에 없는 논문입니다."
      : null;
  items.push({ key: "cwc", label: "CWC 분류", ok: cwcOk, cause: cwcCause, action: cwcOk ? null : null });

  // 5) 발행월 — publicationDate 있으면 통과. null이면 arXiv 폴백 가능 여부 표시.
  const dateOk = !!p.publicationDate;
  const dateCause = dateOk
    ? null
    : p.arxivId
      ? "발행월 미상 — arXiv ID(YYMM)로 폴백 가능합니다."
      : "발행월 미상 — arXiv ID가 없어 폴백 불가.";
  items.push({ key: "date", label: "발행월", ok: dateOk, cause: dateCause, action: null });

  // 6) 인용 연결 — citations 쌍이 있으면 통과. 0이어도 refs∩코퍼스 0이면 "인용 섬(정상)" 통과.
  const island = citedPair === 0 && refsIntersectCorpus === 0;
  const citeOk = citedPair > 0 || island;
  const citeCause =
    citedPair > 0
      ? null
      : island
        ? "인용 섬(정상) — 코퍼스와 겹치는 인용이 없습니다."
        : "인용 연결 대기 — 코퍼스와 겹치는 참조가 있으나 아직 미연결입니다.";
  items.push({ key: "citations", label: "인용 연결", ok: citeOk, cause: citeCause, action: null });

  return { items, ready: items.every((i) => i.ok) };
}

/** 한 논문의 준비 판정 — 조인 3콜(논문 1행·인용 쌍 수·참조∩코퍼스 수). 저장 없음. */
export async function paperReadiness(db: Db, paperId: string): Promise<Readiness> {
  const [p] = await db
    .select({
      id: papers.id,
      status: papers.status,
      pdfPath: papers.pdfPath,
      fullText: papers.fullText,
      s2FetchedAt: papers.s2FetchedAt,
      cwcFetchedAt: papers.cwcFetchedAt,
      cwcId: papers.cwcId,
      publicationDate: papers.publicationDate,
      arxivId: papers.arxivId,
      s2Id: papers.s2Id,
    })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!p) {
    // 없는 논문: 전 항목 실패로(카드가 렌더하는 상황은 아님 — 방어적).
    return computeReadinessItems(
      { id: paperId, status: "failed", pdfPath: null, fullText: null, s2FetchedAt: null, cwcFetchedAt: null, cwcId: null, publicationDate: null, arxivId: null, s2Id: null },
      0,
      0,
    );
  }

  // 인용 쌍(양방향): citing_id=p 또는 cited_id=p. auto·approved만(실연결 — pending·rejected 제외).
  const pairRows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId })
    .from(citations)
    .where(and(or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)), inArray(citations.status, ["auto", "approved"])));
  const citedPair = pairRows.length;

  const refsIntersectCorpus = await countRefsIntersectingCorpus(db, paperId);

  return computeReadinessItems(p, citedPair, refsIntersectCorpus);
}

/**
 * 이 논문의 참조(paper_references) 중 코퍼스 논문과 매칭되는 수.
 *   매칭 키: citedS2Id ∈ papers.s2Id, 또는 citedArxivId ∈ papers.arxivId. 자기 자신 제외.
 * 0이면 "인용 섬"(연결 가능한 코퍼스 상대가 없음).
 */
async function countRefsIntersectingCorpus(db: Db, paperId: string): Promise<number> {
  const refs = await db
    .select({ citedS2Id: paperReferences.citedS2Id, citedArxivId: paperReferences.citedArxivId })
    .from(paperReferences)
    .where(eq(paperReferences.paperId, paperId));
  if (refs.length === 0) return 0;

  const s2Ids = refs.map((r) => r.citedS2Id).filter((v): v is string => !!v);
  const arxivIds = refs.map((r) => r.citedArxivId).filter((v): v is string => !!v);
  if (s2Ids.length === 0 && arxivIds.length === 0) return 0;

  // 코퍼스에서 이 참조 키들에 매칭되는 논문(자기 자신 제외)의 s2Id·arxivId 수집 → 교집합 개수.
  const corpus = await db
    .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
    .from(papers)
    .where(or(isNotNull(papers.s2Id), isNotNull(papers.arxivId)));
  const corpusS2 = new Set(corpus.filter((c) => c.id !== paperId && c.s2Id).map((c) => c.s2Id as string));
  const corpusArxiv = new Set(corpus.filter((c) => c.id !== paperId && c.arxivId).map((c) => c.arxivId as string));

  let n = 0;
  for (const r of refs) {
    if ((r.citedS2Id && corpusS2.has(r.citedS2Id)) || (r.citedArxivId && corpusArxiv.has(r.citedArxivId))) n++;
  }
  return n;
}

export type PendingEntryItem = { id: string; title: string; createdAtMs: number; readiness: Readiness };

/** 도착 라운지 데이터: pending_entry 논문 전부 + 각 readiness. 신규순(createdAt desc). */
export async function pendingEntryList(db: Db): Promise<PendingEntryItem[]> {
  const rows = await db
    .select({ id: papers.id, title: papers.title, createdAt: papers.createdAt })
    .from(papers)
    .where(eq(papers.mapStatus, "pending_entry"));
  const items: PendingEntryItem[] = [];
  for (const r of rows) {
    const readiness = await paperReadiness(db, r.id);
    items.push({ id: r.id, title: r.title ?? "(제목 인식 중)", createdAtMs: r.createdAt.getTime(), readiness });
  }
  // 신규순(최근 추가 위) — 도착 이벤트 성격.
  items.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return items;
}
