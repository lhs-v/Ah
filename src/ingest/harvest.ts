import { and, count, eq, inArray, isNotNull, isNull, lt, max, or, sql as dsql, type SQL } from "drizzle-orm";
import { papers, paperReferences, paperReception, paperAuthors, authors, AUTHOR_ENTITY_MIN_PAPERS } from "@/db/schema";
import type { Db } from "@/db/client";
import { writeS2Authors } from "./paper-authors";
import { applyS2Venue } from "./venues";
import {
  emitPaperEvent, crossedMilestone, citationMilestoneHighWater,
} from "@/events/paper-events";
import type { PaperMeta, ReferenceItem, ReceptionItem, AuthorHarvest } from "./semantic-scholar";
import { chunkAuthorsForBatch, S2_BATCH_MAX } from "./semantic-scholar";
import { pickAuthorSnapshot } from "./author-snapshot";
import { topAuthors } from "@/graph/top-authors";
import { arxivMonthDate } from "./arxiv-date";
import { lastObservedWithCount, recordCitationCount } from "./citation-history";
import { isTransientHarvestError } from "./transient-error";
import { parseBibliography } from "@/citations/parse-references";

export type HarvestDeps = {
  paper: (s2Id: string) => Promise<PaperMeta | null>; // /paper/{s2Id}?fields=FIELDS
  /** 계량 묶음 선조회(2026-11-25 S2 429 — s2PaperMetaBatch, 같은 칸·같은 해석). 있으면 harvestBatch가 고른 논문을 S2_BATCH_MAX편씩 먼저 받고, 받은
   *  논문은 paper를 부르지 않는다. 묶음이 답하지 않은 논문(null — 합쳐진 옛 id일 수 있다)·던진 묶음의 논문은 한 편씩(paper)으로 간다. */
  batch?: (s2Ids: readonly string[]) => Promise<Map<string, PaperMeta | null>>;
  references: (s2Id: string) => Promise<ReferenceItem[]>;
  reception: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  paceMs: number; // 1100 운영 / 0 테스트
};
export type HarvestReport = {
  done: number;
  skipped: number;
  /** S2가 모른다고 확정한 논문(404·본문 불량) — 시도 시각만 찍고 건너뛴 수(10-04). */
  missing: number;
  failed: { id: string; error: string }[];
  remaining: number;
  /** 수확을 마친 논문 중 참고문헌 요청을 건너뛴 수(referencesWanted가 아니라고 한 논문 — S2가 0편 · 수가 지난번과 같고 S2분 행이 있음 ·
   *  S2가 목록을 비워 준 논문의 30일 안). */
  refsSkipped: number;
  /** 수확을 마친 논문 중 인용 맥락 요청을 건너뛴 수(receptionWanted가 아니라고 한 논문 — 피인용 0편·새 인용 없음·꽉 찬 논문의 30일 안). */
  receptionSkipped: number;
};
/** 한 논문 수확의 결과 — outcome "done" = 완주 · "missing" = S2가 이 논문을 모른다고 확정(시도 시각만 찍고 건너뜀).
 *  refsSkipped·receptionSkipped = 그 요청을 보내지 않았다 — 답이 바뀔 수 없거나, 인용 맥락은 꽉 찬 논문의 간격 안(missing이면 둘 다 false). */
export type HarvestPaperResult = { outcome: "done" | "missing"; refsSkipped: boolean; receptionSkipped: boolean };

/** 한 논문에 두는 인용 맥락 문장 수(영향력 인용 우선) — 인입(steps.ts reception)과 재수확이 같은 값을 쓴다. */
export const RECEPTION_LIMIT = 30;
/** 꽉 찬(RECEPTION_LIMIT) 논문의 인용 맥락을 다시 받는 간격(2026-11-25 사용자 — S2 429). 꽉 찬 논문은 다시 받아도 30문장 중 몇 개가
 *  바뀌는 정도라(실측 6편 중 5편이 4~20문장 · 새로 인용한 논문 1~3편) 피인용 수가 바뀌어도 이만큼 지난 뒤에 받는다. 재수확 간격(목표
 *  나이 10일 — coverage.ts)이 10일보다 길어서 세 번째 수확이 늘 30일을 넘긴다 — 꽉 찬 논문은 수확 세 번에 한 번 받는다. */
export const RECEPTION_FULL_REFRESH_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * 인용 맥락을 S2에 물을 때인가 — 인입(steps.ts reception)과 재수확(harvestPaper)의 한 규칙.
 *  ① 피인용 0편이면 묻지 않는다(인용 문장이 있을 수 없다 — 11-25 실측: 맥락 없는 논문 46편 중 37편이 0편인데 수확마다 물었다).
 *  ② 꽉 찬 논문은 마지막으로 받은 지 RECEPTION_FULL_REFRESH_DAYS가 지났을 때만 — 피인용 수와 무관하게 간격이 기준이다(피인용 수는
 *     수확마다 갱신되므로 "지난번과 같다"로는 그 사이 새 인용을 못 가린다).
 *  ③ 그 밖에는 행이 없거나 피인용 수가 지난번과 다르면 묻는다(10-04 — 새 인용이 없으면 맥락도 그대로다).
 * citations = 이번에 읽은 피인용 수 · prevCitations = 지난번 저장값(인입은 null) · stored = 저장된 맥락 행 수 · storedAt = 그 행을 받은
 * 시각(paper_reception.created_at — 받을 때마다 전량 교체라 받은 시각이다).
 */
export function receptionWanted(
  o: { citations: number | null; prevCitations: number | null; stored: number; storedAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (o.citations === 0) return false;
  if (o.stored >= RECEPTION_LIMIT && o.storedAt != null) {
    return now.getTime() - o.storedAt.getTime() >= RECEPTION_FULL_REFRESH_DAYS * DAY_MS;
  }
  if (o.stored === 0) return true;
  return !(o.prevCitations != null && o.citations === o.prevCitations);
}

/** S2가 목록을 비워 준 논문의 참고문헌을 다시 묻는 간격(2026-12-02 사용자 "같은 규칙 적용해도 될 거 같고") — 꽉 찬 인용 맥락의 30일과 같은 값·같은 자리. */
export const REFERENCES_EMPTY_REFRESH_DAYS = RECEPTION_FULL_REFRESH_DAYS;

/**
 * 참고문헌을 S2에 물을 때인가 — 재수확(harvestPaper)의 한 규칙(2026-12-02 — 인용 맥락 receptionWanted와 같은 꼴).
 *  ① S2가 참고문헌 0편이라 하면 묻지 않는다(줄 것이 없다 — 피인용 0편과 같은 자리). 수가 생기면 그때 묻는다.
 *  ② S2분 목록이 있으면 수가 지난번과 같을 때 묻지 않는다(10-04 — 새 참고문헌이 없으면 목록도 그대로다).
 *  ③ S2분 목록이 없으면(S2가 수는 알리면서 목록은 비워 준다 — 출판사가 막은 학회·저널 논문: 12-02 비arXiv 208편 중 168편, 그중 149편은 본문도 없어
 *     PDF 서지 파싱으로도 못 채운다) 수가 지난번과 달라졌을 때(0편이던 논문에 수가 생긴 때 포함 — 12-02 사용자 "관련해서 개선해주고": 수는 계량 묶음에
 *     딸려 와 회차마다 보이므로 그 변화를 바로 쓴다) 또는 마지막으로 물은 지 REFERENCES_EMPTY_REFRESH_DAYS가 지났을 때 — 꽉 찬 인용 맥락의 30일과
 *     같은 꼴(목록을 풀어 줘도 수는 그대로일 수 있어 간격으로도 본다). 물은 적이 없으면 묻는다. 종전에는 수확마다(10일) 물었다 — 11-25에 넣은
 *     비arXiv 162편이 12-05부터 한꺼번에 돌아온다.
 * count = 이번에 읽은 S2 참고문헌 수 · prevCount = 지난번 저장값 · hasS2List = S2분 행이 있나 · askedAt = papers.s2_references_asked_at.
 */
export function referencesWanted(
  o: { count: number | null; prevCount: number | null; hasS2List: boolean; askedAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (o.count === 0) return false;
  const changed = o.prevCount != null && o.count !== o.prevCount;
  if (o.hasS2List) return o.prevCount == null || changed;
  if (changed || o.askedAt == null) return true;
  return now.getTime() - o.askedAt.getTime() >= REFERENCES_EMPTY_REFRESH_DAYS * DAY_MS;
}

/**
 * 참고문헌 저장 한 벌(2026-12-02 사용자 "s2와 파싱 파편화 없이 구성 되어 있지") — S2 참고문헌 목록과 PDF 서지 파싱분을 같은 표(paper_references ·
 * source s2|pdf)에 쓰는 규약. 쓰는 곳 셋(인입 steps.ts references 단계 · 부팅 백필 backfill-references.ts · 재수확 harvestPaper)이 이것만 부른다 —
 * 종전에는 셋이 같은 규약을 따로 적었고 재수확은 PDF 폴백이 빠진 변형이었다(핀 tests/ingest/references-store.test.ts). 읽는 쪽(참고문헌 탭·인용
 * 재구축)은 처음부터 이 표 하나를 출처 칸과 함께 읽는다(PDF 서지 파싱 플랜 Task 3·4).
 *  ① s2Id가 있으면 S2에 묻고 물은 시각을 찍는다(0건이어도 — referencesWanted의 30일 기준). 던지면(429 등) 아무것도 쓰지 않고 그대로 던진다.
 *  ② S2가 1건 이상 주면 전량 교체(source s2) — PDF 파싱분도 갈아 끼운다: S2분에는 S2 id·인용 의도·영향력이 붙어 서재 논문과 정확히 잇는다.
 *  ③ 아니면(0건 · s2Id 없음) 이 논문에 참고문헌 행이 하나도 없을 때만 PDF 서지 파싱(source pdf). 행이 있으면 그대로 — 0건 응답에 지우면 PDF 파싱분과
 *     서재 내 인용이 통째로 사라진다(10-04 실측: 그런 논문 10편 · 1편은 재수확에 지워졌다가 부팅 백필이 되살렸다).
 * 반환 = 무엇으로 채웠나("none" = 그대로).
 */
export async function storeReferences(
  db: Db, paper: { id: string; s2Id: string | null; fullText: string | null },
  fetchRefs: (s2Id: string) => Promise<ReferenceItem[]>,
): Promise<"s2" | "pdf" | "none"> {
  if (paper.s2Id) {
    const items = await fetchRefs(paper.s2Id);
    await db.update(papers).set({ s2ReferencesAskedAt: new Date() }).where(eq(papers.id, paper.id));
    if (items.length > 0) {
      await db.transaction(async (tx) => {
        await tx.delete(paperReferences).where(eq(paperReferences.paperId, paper.id));
        await tx.insert(paperReferences).values(items.map((i) => ({ ...i, paperId: paper.id, source: "s2" as const })));
      });
      return "s2";
    }
  }
  const [kept] = await db.select({ id: paperReferences.id }).from(paperReferences)
    .where(eq(paperReferences.paperId, paper.id)).limit(1);
  if (kept) return "none";
  const parsed = parseBibliography(paper.fullText ?? "");
  if (parsed.length === 0) return "none";
  await db.insert(paperReferences).values(parsed.map((i) => ({ ...i, paperId: paper.id, source: "pdf" as const })));
  return "pdf";
}

/**
 * 수확 회차의 선택 손잡이(2026-10-25 후속 5) — 세 수확 함수(harvestBatch·harvestAuthorProfiles·fillS2ForFallbackPapers) 공통.
 *   staleBefore = 이 시각보다 먼저 수확한(또는 한 번도 안 한) 대상만 집는다. null·생략 = 신선도 무관(종전 동작 — 수동 force).
 *                 잡 회차는 now − 목표 최대 나이(coverage.ts dueCutoff)를 넘긴다. 종전에는 신선도와 무관하게 오래된 순 머리 N편을
 *                 집어, 하루 주기 잡이 매시간 돌던 동안 같은 논문을 하루 24번 다시 받았다(10-22~ 429 되먹임).
 *   shouldStop  = 대상 사이마다 묻는다 — true면 남은 대상은 다음 회차(러너의 S2 429 회로·데몬 종료 신호).
 */
export type HarvestPickOpts = { staleBefore?: Date | null; shouldStop?: () => boolean };

/** s2 재수확 대상 술어 한 벌 — harvestBatch 선택과 커버리지·hasWork 셈(coverage.ts countDueTargets)이 같은 SQL을 쓴다.
 *  s2Id 있음 ∧ (staleBefore가 있으면) s2_fetched_at null ∨ < staleBefore. */
export function s2DueWhere(staleBefore: Date | null): SQL {
  const base = isNotNull(papers.s2Id);
  return staleBefore == null ? base : and(base, or(isNull(papers.s2FetchedAt), lt(papers.s2FetchedAt, staleBefore)))!;
}

/** 저자 수확 대상의 신선도 술어(JS 쪽 한 벌 — 저자 대상은 SQL 술어 하나가 아니라 Top ∪ 3편+라 시각을 따로 읽는다).
 *  coverage.ts countDueTargets(authors)의 SQL(author_fetched_at null ∨ < cutoff)과 같은 뜻이다. at = epoch ms(null = 미수확). */
export function authorDue(at: number | null, staleBefore: Date | null): boolean {
  return staleBefore == null || at == null || at < staleBefore.getTime();
}

/** 한 논문의 S2 재수확(§2.5) — 멱등(전량 교체·덮어쓰기).
 * 피인용 연도 히스토그램은 07-14 제외(사용자) — 대형 논문에서 요청의 3/4를 차지하던
 * 페이지네이션 제거로 편당 최대 3요청(계량 → 참고문헌 전량 → 인용 맥락 30건). (citationYears 컬럼·스파크라인은 07-17 완전 철거.)
 * 11-25부터 harvestBatch(s2 잡·수동 수확)는 계량을 묶음으로 먼저 받아 넘긴다(prefetched — 편당 계량 요청 0, deps.batch).
 * 10-04부터 뒤 두 요청은 **답이 바뀔 수 있을 때만** 보낸다 — 첫 응답(계량)이 변경 감지의 재료다:
 *  · 참고문헌: S2의 referenceCount가 지난번 값과 같고 이 논문에 S2분(source "s2") 참고문헌 행이 이미 있으면 건너뛴다(게재된 논문의
 *    참고문헌 목록은 사실상 안 바뀐다). 12-02부터 S2가 0편이라 하면 묻지 않고, S2분 행이 없는(S2가 목록을 비워 준) 논문은 마지막으로 물은 지
 *    30일이 지났을 때만 묻는다 — S2가 나중에 색인했을 수 있어서다(referencesWanted — 인용 맥락과 같은 꼴).
 *  · 인용 맥락: citationCount가 지난번 값과 같고 맥락 행이 이미 있으면 건너뛴다(새 인용이 없으면 맥락도 그대로다). 11-25부터
 *    피인용 0편은 묻지 않고, 꽉 찬 논문은 30일에 한 번만 받는다(receptionWanted — 인입과 한 규칙).
 * 두 수(referenceCount·citationCount)는 변경 감지의 표지라 **그 데이터를 실제로 받은(또는 건너뛴) 뒤에만** 쓴다 — 앞에서 쓰면
 * 뒤 요청이 실패한 회차 다음에 "지난번과 같다"로 읽혀 낡은 목록이 그대로 남는다. */
export async function harvestPaper(
  db: Db, deps: HarvestDeps, paperId: string, prefetched?: { s2Id: string; meta: PaperMeta },
): Promise<HarvestPaperResult> {
  // S2 1rps — 논문 사이(paceMs)만으로는 내부 연쇄가 순간 3rps(리뷰 Important)
  const pace = () => deps.paceMs ? new Promise<void>((r) => setTimeout(r, deps.paceMs)) : Promise.resolve();
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.s2Id) throw new Error("no s2Id");
  // 묶음 선조회(harvestBatch)가 이 논문의 계량을 이미 받았으면 그것을 쓴다 — 같은 칸·같은 해석. 그 사이 s2Id가 바뀌었으면 한 편 조회로.
  const meta = prefetched && prefetched.s2Id === p.s2Id ? prefetched.meta : await deps.paper(p.s2Id);
  if (!meta) {
    // 결정적 실패 — s2ById의 null은 404(S2에서 사라진 논문)이거나 본문 형식 불량(paperId·title 없음)이라 다시 두드려도
    // 같다. 시도 시각만 찍어 `nulls first` 머리에서 뺀다(cwc 미발견 분기와 같은 모양) — 안 찍으면 매 회차 머리 자리를 먹고
    // 커버리지의 "가장 오래된 수확"을 붙잡는다. 다른 칸(계량·저자·refs)은 지난 값 그대로 둔다. 일시적 실패(429·5xx·네트워크)는
    // s2Get이 던지므로 여기 오지 않고 시각도 안 찍힌다.
    await db.update(papers).set({ s2FetchedAt: new Date() }).where(eq(papers.id, paperId));
    return { outcome: "missing", refsSkipped: false, receptionSkipped: false };
  }
  // citationCount·referenceCount는 여기서 쓰지 않는다(변경 감지 표지 — 머리 주석). 아래 각 단계가 끝난 자리에서 쓴다.
  await db
    .update(papers)
    .set({
      influentialCitationCount: meta.influentialCitationCount,
      fieldsOfStudy: meta.fieldsOfStudy,
      tldr: meta.tldr,
      doi: meta.doi,
      openAccessPdfUrl: meta.openAccessPdfUrl,
      venue: meta.venue ?? p.venue,
      publicationDate: meta.publicationDate ?? p.publicationDate ?? arxivMonthDate(p.arxivId ?? null),
    })
    .where(eq(papers.id, paperId));
  // §9 venue 정본 — publicationVenue(약칭·유형)를 단일 관문으로 적용(arXiv.org 가드 내장 · 실린 해는 DBLP 키에서 — venues.ts dblpVenueYear).
  // 게재 전환(arXiv→학회/저널)이 s2 잡 재수확에서 자동 반영되는 경로(R1 Nature 실증과 동일 문법). 기준 날짜는 이 논문의 arXiv id(S2가 안 주면 서재 값).
  await applyS2Venue(db, paperId, { ...meta, arxivId: meta.arxivId ?? p.arxivId });
  // 인용 급증 소식은 여기서 내지 않는다(2026-11-25 — 지도 혜성과 한 규칙: 인용 수 스냅숏 회차 끝의 events emitCitationRiseNews). 재수확 때 비교하던
  // 옛 규칙(Δ≥100 ∨ (Δ≥30 ∧ 10%))은 큰 논문의 평소 누적을 급증이라 했고, 뒤 단계가 실패한 회차 뒤 같은 논문을 되풀이했다.
  // 이전 값(p.citationCount)을 읽은 시각(기록 갱신 소식의 기간) — 직전 수확(s2FetchedAt), 수확 이력이 없으면 적재 때 처음 읽은 시각(createdAt).
  // 새 값의 시각은 이벤트 createdAt이다. 두 시각이 홈 카드의 "N일 사이(MM-DD~MM-DD)"가 된다(스포트라이트 스펙 §5 요소 8).
  // 뒤 단계에서 실패한 회차는 피인용 수도 s2FetchedAt도 안 쓴다(둘 다 완주 뒤에만) — 다음 회차가 같은 이전 값·같은 시각에서 다시
  // 비교하고, 이미 낸 문턱은 고수위 게이트가 다시 내지 않는다. 알려진 한계: missing으로 찍힌 뒤(위 분기 — 시도 시각만) S2에 다시 나타나면
  // fromAt이 값을 읽은 시각이 아니라 마지막 시도 시각이라 기간이 짧게 말해진다. s2FetchedAt이 비었으면(첫 수확 · 소속 읽기 잡이 저자 목록
  // 불일치로 비운 재수확 요청 — 기관 스펙 §15.3) 이전 값을 마지막으로 본 관측 점을 쓴다 — 인용 수 스냅숏 잡(citations.snapshot)이
  // papers.citation_count는 두고 점만 찍어서(사흘마다) "마지막 점"이 아니라 "그 수였던 마지막 점"이다(lastObservedWithCount). 그것도
  // 없으면 적재 시각 — 안 그러면 비운 수확 시각 때문에 기간이 서재 입장부터로 길게 말해진다.
  const fromAt = (p.s2FetchedAt
    ?? (p.citationCount != null ? await lastObservedWithCount(db, paperId, p.citationCount) : null)
    ?? p.createdAt).toISOString();
  // 기록 갱신 소식(홈 스포트라이트 §3 citation_milestone): 이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나.
  // 나이 게이트를 걸지 않는다 — 첫 관측(prev null)·이전 값 0 이하(S2의 일시적 0)는 crossedMilestone이 이미 빼고,
  // 그 밖의 문턱 통과는 서재에 들어온 날과 무관한 바깥 사실이다. 고수위: 이 코드가 이미 낸 문턱 이하는 다시 내지 않는다
  // (방출 도입 전에 넘은 문턱의 하락 후 복원은 못 막는다 — citationMilestoneHighWater 도크의 알려진 한계).
  // 방출은 부가물이라 고수위 질의까지 감싼다: 여기서 던지면 저자·refs·reception·s2FetchedAt이 통째로 밀린다.
  try {
    const milestone = crossedMilestone(p.citationCount, meta.citationCount);
    if (milestone != null) {
      const reached = await citationMilestoneHighWater(db, paperId);
      if (reached == null || milestone > reached) {
        await emitPaperEvent(db, {
          paperId,
          kind: "citation_milestone",
          title: `${p.title ?? "논문"} — 피인용 ${milestone.toLocaleString()} 돌파 (${p.citationCount!.toLocaleString()}→${meta.citationCount!.toLocaleString()})`,
          detail: { threshold: milestone, from: p.citationCount, to: meta.citationCount, fromAt },
        });
      }
    }
  } catch (e) {
    console.warn(`[paper-events] 기록 갱신 판정 실패: ${String(e).slice(0, 120)}`);
  }
  // 저자 재구축(정체성 해소 — 레거시 병합은 resolveAuthor가 수행, DB만이라 페이싱 불요). 행 교체는 writeS2Authors 한 벌 —
  // 팀·기관 이름 자리는 사람이 아니라 빼고, 팀 이름이 붙어 온 사람은 뒤 부분 이름으로 푼다(저자 스펙 §17.7). S2 소속 문자열은 paper_authors에
  // 쓰지 않고 같은 저자의 첫 쪽 소속을 옮긴다(기관 스펙 §15.1). s2AuthorId = 이 항목의 S2 저자 id — 교정된 저자(옛 id로 와서 s2_id_aliases로
  // 이어진 행)에 남의 프로필 문자열을 채우지 않는 대조 키(paper-authors.ts ③).
  await writeS2Authors(db, paperId, meta.authors);
  // 참고문헌 — 물을 때인지는 referencesWanted 한 규칙(머리 주석).
  const hasS2List = (await db.select({ id: paperReferences.id }).from(paperReferences)
    .where(and(eq(paperReferences.paperId, paperId), eq(paperReferences.source, "s2"))).limit(1)).length > 0;
  const refsSkipped = !referencesWanted({
    count: meta.referenceCount, prevCount: p.referenceCount, hasS2List, askedAt: p.s2ReferencesAskedAt,
  });
  if (!refsSkipped) {
    await pace();
    await storeReferences(db, p, deps.references); // 저장 규약 한 벌 — 인입·부팅 백필과 같다(S2 1건 이상 → 교체 · 아니면 행이 없을 때만 PDF 서지)
  }
  await db.update(papers).set({ referenceCount: meta.referenceCount }).where(eq(papers.id, paperId));
  // 인용 맥락 — 물을 때인지는 receptionWanted 한 규칙(머리 주석).
  const [ctx] = await db.select({ n: count(), at: max(paperReception.createdAt) }).from(paperReception)
    .where(eq(paperReception.paperId, paperId));
  const receptionSkipped = !receptionWanted({
    citations: meta.citationCount, prevCitations: p.citationCount, stored: ctx?.n ?? 0, storedAt: ctx?.at ?? null,
  });
  if (!receptionSkipped) {
    await pace();
    const rec = await deps.reception(p.s2Id, RECEPTION_LIMIT);
    // S2가 1건 이상 줄 때만 갈아 끼운다(참고문헌과 같은 규약 · 2026-11-25). S2 인용 목록은 최신순이라 피인용이 아주 많은 논문은 첫 쪽
    // 100건이 막 나온 논문뿐이고 S2가 아직 문장을 못 뽑아 빈 답이 온다(실측: Attention 0/100 · ResNet 8/100) — 빈 답에 지우면 있던 문장이 사라진다.
    if (rec.length > 0) {
      await db.transaction(async (tx) => {
        await tx.delete(paperReception).where(eq(paperReception.paperId, paperId));
        await tx.insert(paperReception).values(rec.map((r) => ({ ...r, paperId })));
      });
    }
  }
  // s2FetchedAt은 연쇄(계량·저자·refs·reception) 전부 성공한 뒤에만 —
  // 중간 실패가 '완료'로 위장돼 재수확 순번에서 빠지는 결함 방지(리뷰 Critical).
  // remaining(IS NULL)·재호출 수렴의 전제. citationCount도 여기서(인용 맥락을 받았거나 건너뛴 뒤 — 변경 감지 표지).
  const fetchedAt = new Date();
  await db.update(papers).set({ citationCount: meta.citationCount, s2FetchedAt: fetchedAt }).where(eq(papers.id, paperId));
  await recordCitationCount(db, paperId, meta.citationCount, fetchedAt); // 인용 속도 재료(0072 — 같은 날이면 덮어씀)
  return { outcome: "done", refsSkipped, receptionSkipped };
}

/** 저자 프로필 수확 deps — 두 진입점(수확 잡 authors·/api/harvest {authors:true})이 같은 조립
 * (src/jobs/runners/harvest.ts authorHarvestDeps)을 넘긴다(동일성 핀: tests/api/harvest-route.test.ts). */
export type AuthorHarvestDeps = {
  /** POST /author/batch — 프로필 칸 + 논문 목록을 묶음 한 번에(s2AuthorsBatch, 2026-11-25). 답이 없는 id는 지도에 없다. 429·5xx·망은 던진다. */
  batch: (s2AuthorIds: readonly string[]) => Promise<Map<string, AuthorHarvest>>;
  /** 묶음이 답하지 못한 id만 한 명씩(s2AuthorHarvest — 합쳐진 옛 id는 한 명 조회만 따라간다). null = S2가 모른다(404). 429·5xx·망은 던진다. */
  one: (s2AuthorId: string) => Promise<AuthorHarvest | null>;
};

/** 저자 프로필 수확 대상 — Top(전역+앵커별) ∪ 서재 3편+(s2 보유), authors.id → s2AuthorId(삽입 순서 = Top 먼저).
 *  harvestAuthorProfiles와 수확 잡 hasWork(실행 구조 리뉴얼 Task 5)가 **같은 술어**를 쓰도록 분리했다 —
 *  두 벌이면 "할 일 0"인데 수확은 도는(또는 그 반대) 표류가 난다. */
export async function authorProfileTargets(db: Db): Promise<Map<string, string>> {
  const targets = new Map<string, string>(); // authors.id → s2AuthorId (합집합·중복 제거)
  const top = await topAuthors(db);
  for (const row of [top.global, ...Object.values(top.byAnchor)].flat()) {
    if (row.s2AuthorId) targets.set(row.authorId, row.s2AuthorId);
  }
  const shelf = await db
    .select({ id: authors.id, s2AuthorId: authors.s2AuthorId })
    .from(authors)
    .innerJoin(paperAuthors, eq(paperAuthors.authorId, authors.id))
    .where(isNotNull(authors.s2AuthorId))
    .groupBy(authors.id, authors.s2AuthorId, authors.slug)
    .having(dsql`count(*) >= ${AUTHOR_ENTITY_MIN_PAPERS}`)
    .orderBy(authors.slug);
  for (const r of shelf) targets.set(r.id, r.s2AuthorId!);
  return targets;
}

/** 저자 상세·프로필 스냅샷 수확(저자 스펙 §8.2) — 대상은 **Top(전역+앵커별 합집합) ∪ 서재 3편+
 * (s2 보유)** 한정(전 저자 4,050 크롤은 여전히 금지). 순서는 **author_fetched_at 오래된 순(null 먼저), 동률은 id** —
 * `limit`이 있으면 그 머리 limit명만 돈다(수확 잡 authors의 회차 크기 — src/jobs/coverage.ts roundSizeFor. 없으면 전부:
 * 수동 수확 /api/harvest). 일시 실패한 저자는 시각을 안 찍으므로 다음 회차 머리에 다시 온다 — 10-04까지는 7일마다 대상
 * 전원(123명 × 2호출 ≈ 20~25분)을 한 회차에 돌아 그동안 데몬을 독점했고, 1건만 실패해도 전원을 처음부터 다시 받았다. 스펙의 셋째 버킷
 * "author_fetched_at IS NULL ∧ s2 ∧ 3편+"(교정 직후 재수확)는 둘째의 부분집합이라 — 교정은 s2 id를
 * 바꿀 뿐 편수는 불변 — 별도 술어 없이 자동 포함된다(테스트가 그 사실을 핀). **묶음 수확**(2026-11-25 — S2 429: 저자마다 프로필·논문 목록
 * 2호출이던 것을 `/author/batch` 한 번에 — chunkAuthorsForBatch가 id 100명·아는 논문 수 합 15,000편으로 나눈다. S2 관문(간격·프로세스 사이 잠금)은
 * 자동 상속 · 묶음 사이 paceMs). 받은 저자마다 한 UPDATE로 지표 3·s2 소속·홈페이지·author_fetched_at·profile_snapshot을 쓴다(부분 기록 없음).
 * 묶음이 답하지 못한 id(합쳐진 옛 id — S2가 묶음에서는 null, 한 명 조회에서는 합친 저자로 답한다)만 deps.one으로 한 명씩 다시 묻고, 거기서도 404면
 * 시도 시각만 찍는다. 묶음 요청이 던지면(일시 — 429·5xx·망) 그 묶음은 뒤 묶음을 다 보낸 뒤 회차 끝에 한 번 더 보낸다(2026-12-02 —
 * 계량 회차와 한 규칙 s2RoundRetry). 그래도 던지면 그 묶음의 저자는 시각을 안 찍어 다음 회차 머리에 다시 온다(한 명씩으로 돌리지
 * 않는다 — S2가 조이는 중이다). 3편 도달 자동 편입 = 매 실행의
 * count 계산(플래그 없음). **반환은 number(갱신 저자 수)** — 수확 잡 authors 회차(src/jobs/runners/harvest.ts)의 단위 수·
 * job-runs toSummary `{value}`·summarizeRun pick('value')가 이 형상에 묶여 있다.
 * opts(2026-10-25 후속 5 — HarvestPickOpts): staleBefore가 있으면 그보다 먼저 수확한(또는 미수확) 저자만 줄에 세운다(신선한 저자는
 * 회차 크기가 남아도 다시 받지 않는다) · shouldStop이 true면 남은 저자는 다음 회차. */
export async function harvestAuthorProfiles(
  db: Db, deps: AuthorHarvestDeps, paceMs: number, limit?: number, opts: HarvestPickOpts = {},
): Promise<number> {
  const targets = await authorProfileTargets(db);
  if (targets.size === 0) return 0;
  // 오래된 순(null 먼저) → id. 대상 집합이 SQL 술어 하나가 아니라(Top ∪ 3편+) 시각만 따로 읽어 여기서 정렬한다.
  const stamps = await db
    .select({ id: authors.id, at: authors.authorFetchedAt, paperCount: authors.paperCount })
    .from(authors)
    .where(inArray(authors.id, [...targets.keys()]));
  const atOf = new Map(stamps.map((r) => [r.id, r.at?.getTime() ?? null]));
  const paperCountOf = new Map(stamps.map((r) => [r.id, r.paperCount]));
  const staleBefore = opts.staleBefore ?? null;
  const queue = [...targets]
    .map(([id, s2AuthorId]) => ({ id, s2AuthorId, at: atOf.get(id) ?? null, paperCount: paperCountOf.get(id) ?? null }))
    .filter((t) => authorDue(t.at, staleBefore))
    .sort((a, b) =>
      a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        : a.at == null ? -1 : b.at == null ? 1 : a.at - b.at)
    .slice(0, limit ?? targets.size);

  const pace = () => (paceMs ? new Promise<void>((r) => setTimeout(r, paceMs)) : Promise.resolve());
  const write = async (id: string, h: AuthorHarvest) => {
    const now = new Date();
    const d = h.details;
    await db
      .update(authors)
      .set({
        hIndex: d.hIndex,
        paperCount: d.paperCount,
        citationCount: d.citationCount,
        s2Affiliations: d.affiliations,
        s2Homepage: d.homepage,
        authorFetchedAt: now,
        profileSnapshot: pickAuthorSnapshot(h.items, h.truncated, d, now),
      })
      .where(eq(authors.id, id));
  };
  let updated = 0;
  // 회차 끝 다시 보내기 — 계량 회차와 한 규칙(s2RoundRetry). 거절된 묶음(늘 한 번도 못 받은 저자 — 줄 맨 앞)이 다음 회차에도 첫 요청이 되어
  // 같은 거절을 되풀이하며 회차 자리를 차지했다(11-30·12-01 회차 — 38명 회차면 15자리).
  const retry = s2RoundRetry();
  const batch = retry.track(deps.batch);
  const one = retry.track(deps.one);
  /** 한 묶음 — 받은 저자를 쓰고, 묶음이 답하지 못한 id만 한 명씩. 묶음 요청이 던지면(일시 — 429·5xx·망) 아무것도 안 찍고 false. */
  const harvestChunk = async (chunk: typeof queue): Promise<boolean> => {
    let got: Map<string, AuthorHarvest>;
    try {
      got = await batch(chunk.map((t) => t.s2AuthorId));
    } catch {
      await pace();
      return false;
    }
    const unanswered: typeof chunk = [];
    for (const t of chunk) {
      const h = got.get(t.s2AuthorId);
      if (h) {
        await write(t.id, h);
        updated++;
      } else unanswered.push(t);
    }
    // 묶음이 답하지 못한 id만 한 명씩 — 받은 저자는 위에서 이미 썼다(여기서 멈춰도 잃지 않는다).
    for (const t of unanswered) {
      if (opts.shouldStop?.()) break;
      await pace();
      let h: AuthorHarvest | null;
      try {
        h = await one(t.s2AuthorId);
      } catch {
        continue; // 일시 실패 — 시각을 안 찍는다(다음 회차 머리)
      }
      if (h) {
        await write(t.id, h);
        updated++;
      } else {
        // 결정적 — S2가 이 id를 모른다(한 명 조회도 404 — S2에서 사라진 저자). 시도 시각만 찍는다(지표·스냅숏은 지난 값 그대로) — 안 찍으면
        // 커버리지의 "가장 오래된 수확"을 영영 붙잡는다. 갱신 수에는 넣지 않는다.
        await db.update(authors).set({ authorFetchedAt: new Date() }).where(eq(authors.id, t.id));
      }
    }
    await pace();
    return true;
  };
  for (const chunk of chunkAuthorsForBatch(queue)) {
    if (opts.shouldStop?.()) break; // 남은 저자는 다음 회차(러너의 S2 429 회로·종료 신호)
    if (!(await harvestChunk(chunk))) retry.defer(() => harvestChunk(chunk));
  }
  await retry.flush(opts.shouldStop);
  return updated;
}

/** 폴백 논문 S2 채움의 deps — S2 호출 1종(arXiv ID 조회)뿐이라 HarvestDeps와 따로 둔다.
 *  조립은 src/jobs/runners/harvest.ts s2FillDeps 한 곳(진입점에서 다시 조립하지 말 것 — S-Task B1 규율). */
export type S2FillDeps = {
  byArxivId: (arxivId: string) => Promise<PaperMeta | null>; // /paper/arXiv:{id}?fields=FIELDS
  paceMs: number; // 1100 운영 / 0 테스트 (s2Gate 전역 1rps는 자동 상속)
};

/**
 * **폴백 논문(s2Id null ∧ arxivId 있음)에 S2를 1회 시도**한다 — 메타 폴백 사슬(2026-09-20)의 뒤처리.
 *
 * arxiv_api·pdf_only로 들어온 논문은 s2Id가 없어 harvestBatch 대상 선정(isNotNull s2Id)에 영영
 * 안 잡힌다 — S2가 나중에 그 논문을 색인해도 계량·venue·tldr이 영원히 빈 채로 남는다는 뜻이다.
 * s2 잡 회차 **앞**에서 arXiv ID로 한 번 두드린다.
 *
 * **회전**(리뷰 라운드 1 Important): 폴백 논문에게 `s2_fetched_at`은 "마지막 S2 **시도** 시각"이다
 * (수확 완료 시각이 아니다 — 애초에 s2Id가 없어 harvestBatch 대상이 아니었다). 성공·실패 모두 찍고
 * `s2FetchedAt asc nulls first`로 뽑는다. 종전 createdAt 순서는 S2가 영영 모르는 오래된 10편이 매주
 * 예산을 통째로 먹고 11편째는 영원히 시도되지 않는 굶김이었다.
 *
 * **성공 시 경로 정정**: S2를 **arXiv ID로** 얻었으므로 그것이 곧 `arxiv_id` 경로다 — meta_source를
 * 'arxiv_id'로 갱신해 배지를 걷는다(도착 확인 카드는 title_match만이라 카드는 안 뜬다).
 *  · 원래 pdf_only였다면 제목·초록·출판일·저자까지 S2 값으로 **덮는다** — 첫 페이지 추정 제목이
 *    S2 정본이 온 뒤에도 영구 잔류하던 자리(리뷰 라운드 1 Important). 저자는 metadata 스텝과 같은
 *    경로(resolveAuthor + paper_authors 전량 교체).
 *  · 원래 arxiv_api였다면 제목·초록·저자는 **무접촉**(arXiv 정본이 이미 정확하다).
 */
export async function fillS2ForFallbackPapers(
  db: Db, deps: S2FillDeps, limit: number, opts: Pick<HarvestPickOpts, "shouldStop"> = {},
): Promise<number> {
  const targets = await db
    .select({
      id: papers.id, arxivId: papers.arxivId, venue: papers.venue,
      metaSource: papers.metaSource, publicationDate: papers.publicationDate,
    })
    .from(papers)
    .where(and(isNull(papers.s2Id), isNotNull(papers.arxivId)))
    .orderBy(dsql`${papers.s2FetchedAt} asc nulls first`)
    .limit(limit);
  let filled = 0;
  for (const t of targets) {
    if (opts.shouldStop?.()) break; // 남은 논문은 다음 회차(러너의 S2 429 회로·종료 신호) — 시도 시각도 안 찍는다
    if (!t.arxivId) continue; // where가 걸러 평시 0(회귀 대비 이중 방어)
    // 시도 시각은 성공·실패(미색인·예외) 공통 — 실패한 논문이 회전 뒤로 가야 다음 논문이 예산을 받는다.
    const attemptedAt = new Date();
    let meta: PaperMeta | null = null;
    try {
      meta = await deps.byArxivId(t.arxivId);
    } catch {
      meta = null; // 개별 실패 무시(미색인과 같은 취급 — 시도했다는 사실만 남긴다)
    }
    try {
      if (meta?.s2Id) {
        // pdf_only = 첫 페이지 추정 제목뿐인 논문 — S2 정본이 왔으니 서지 본체도 갈아끼운다.
        const wasPdfOnly = t.metaSource === "pdf_only";
        await db
          .update(papers)
          .set({
            s2Id: meta.s2Id,
            citationCount: meta.citationCount,
            influentialCitationCount: meta.influentialCitationCount,
            referenceCount: meta.referenceCount,
            fieldsOfStudy: meta.fieldsOfStudy,
            tldr: meta.tldr,
            doi: meta.doi,
            openAccessPdfUrl: meta.openAccessPdfUrl,
            venue: meta.venue ?? t.venue,
            // 경로 정정 — arXiv ID로 S2를 얻었으니 arxiv_id 경로다(배지 소멸·카드 없음).
            metaSource: "arxiv_id",
            ...(wasPdfOnly
              ? {
                  title: meta.title,
                  abstract: meta.abstract,
                  publicationDate: meta.publicationDate ?? t.publicationDate ?? arxivMonthDate(t.arxivId),
                }
              : {}),
            s2FetchedAt: attemptedAt,
          })
          .where(eq(papers.id, t.id));
        await recordCitationCount(db, t.id, meta.citationCount, attemptedAt); // 인용 속도 재료(0072)
        if (wasPdfOnly) {
          // 저자 전량 교체(metadata 스텝과 같은 writeS2Authors) — pdf_only는 저자가 0명이었다. 저자 없이 읽힌 첫 쪽 원본이
          // 있으면 거기서 비워진다(소속 읽기 잡이 이 저자 목록으로 다시 읽는다).
          await writeS2Authors(db, t.id, meta.authors);
        }
        filled++;
      } else {
        await db.update(papers).set({ s2FetchedAt: attemptedAt }).where(eq(papers.id, t.id));
      }
    } catch {
      // 쓰기 실패도 개별 무시 — 다음 논문으로(다음 회차가 다시 집는다)
    }
    if (deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
  }
  return filled;
}

/** s2FetchedAt 오래된(null 우선) 순 limit개 — 커서 없이 재호출만으로 전량 순회(§2.5).
 * S-Task B3(위험 R4): 대상 선정·remaining 양쪽에 s2Id IS NOT NULL을 대칭으로 건다 —
 * harvestPaper가 s2Id를 요구하므로("no s2Id" throw) 식별자 없는 논문은 애초에 대상이 아닌데,
 * 종전엔 s2FetchedAt null(=nulls first 머리)로 매 호출 limit을 스킵으로 소모하고 remaining에도
 * 영구 잔류해 "remaining 0까지 반복 호출" 운영 지침(route.ts)이 거짓이 됐다.
 * opts(2026-10-25 후속 5 — HarvestPickOpts): staleBefore가 있으면 대상 = s2DueWhere(목표 나이를 넘긴 논문·미수확)만, 오래된 순 limit편 —
 * 신선한 논문은 회차 크기가 남아도 집지 않는다 · shouldStop이 true면 남은 대상은 다음 회차. remaining(미수확 수)은 그대로. */
/**
 * 회차 끝 다시 보내기(2026-12-02 사용자 "1회차에 fall back 일 때 한번 더 실행해서 최대한 주기를 맞추겠다는 거지" · "동일한 것은 같은 구조를") —
 * S2 수확 두 벌(논문 계량 harvestBatch · 저자 harvestAuthorProfiles)의 한 규칙. S2가 거절한 단위(논문·저자 묶음)는 뒤 단위를 다 본 뒤 회차 끝에
 * 한 번 더 보낸다. 회차의 마지막 S2 요청이 통과했을 때만(S2가 지금 받아 주고 있을 때) · 단위마다 한 번 · 또 거절되면 거기서 그친다(남은 것은 다음
 * 회차 머리) · shouldStop(429 회로·종료 신호)이면 안 보낸다. 몇십 초짜리 거절의 몫이다 — 몇 분~몇 시간짜리(회로로 끊긴 회차)는 잡 상태가 부분 회차를
 * "그날 돈 것"으로 치지 않고 다시 돌린다(src/jobs/state.ts runFactsOf · JOB_META.retryPartial).
 *   track(f) — S2 요청 함수를 감싸 마지막 요청의 성패를 본다 · defer(again) — 거절된 단위를 끝으로 미룬다(again: 다시 보내고 S2가 받아 줬으면 true)
 *   · flush(shouldStop) — 회차 끝.
 */
export function s2RoundRetry() {
  let lastOk = false;
  const deferred: (() => Promise<boolean>)[] = [];
  return {
    track: <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
      try {
        const out = await f(...a);
        lastOk = true;
        return out;
      } catch (e) {
        lastOk = false;
        throw e;
      }
    },
    defer: (again: () => Promise<boolean>) => { deferred.push(again); },
    flush: async (shouldStop?: () => boolean) => {
      if (!lastOk) return;
      for (const again of deferred) {
        if (shouldStop?.()) break;
        if (!(await again())) break;
      }
    },
  };
}

export async function harvestBatch(db: Db, deps: HarvestDeps, limit: number, opts: HarvestPickOpts = {}): Promise<HarvestReport> {
  const targets = await db
    .select({ id: papers.id, s2Id: papers.s2Id })
    .from(papers)
    .where(s2DueWhere(opts.staleBefore ?? null))
    .orderBy(dsql`${papers.s2FetchedAt} asc nulls first`)
    .limit(limit);
  const report: HarvestReport = { done: 0, skipped: 0, missing: 0, failed: [], remaining: 0, refsSkipped: 0, receptionSkipped: 0 };
  const retry = s2RoundRetry();
  const d: HarvestDeps = {
    ...deps, paper: retry.track(deps.paper), references: retry.track(deps.references), reception: retry.track(deps.reception),
    batch: deps.batch && retry.track(deps.batch),
  };
  // 계량 묶음 선조회(2026-11-25 S2 429 — 편마다 계량 1요청이던 것을 S2_BATCH_MAX편에 1요청). 받은 논문만 담는다 — 답이 없는 논문(null)·던진 묶음의
  // 논문은 아래에서 한 편씩(deps.paper — 404면 missing, 합쳐진 옛 id는 한 편 조회만 따라간다). venue-year-fill·s2-backfill과 같은 관례.
  const prefetched = new Map<string, PaperMeta>();
  if (d.batch) {
    const ids = targets.map((t) => t.s2Id).filter((id): id is string => !!id);
    for (let i = 0; i < ids.length && !opts.shouldStop?.(); i += S2_BATCH_MAX) {
      try {
        for (const [id, meta] of await d.batch(ids.slice(i, i + S2_BATCH_MAX))) if (meta) prefetched.set(id, meta);
      } catch {
        // 이 묶음의 논문은 아래에서 한 편씩(같은 칸·같은 해석).
      }
    }
  }
  for (const t of targets) {
    if (opts.shouldStop?.()) break; // 남은 대상은 다음 회차(러너의 S2 429 회로·종료 신호)
    // where가 걸러 평시 0 — where 회귀(무력화) 대비 이중 방어 + 빈 문자열 등 falsy 식별자
    // 방어(리포트 skipped 계약 유지). select 후 경합 소실은 여기 아닌 harvestPaper throw→failed로 간다.
    if (!t.s2Id) {
      report.skipped++;
      continue;
    }
    const meta = prefetched.get(t.s2Id);
    const s2Id = t.s2Id;
    /** 한 편 — 실패면 report.failed에 싣고, S2가 거절한 실패(일시 — 429·5xx·망)면 "rejected". */
    const harvestOne = async (): Promise<"ok" | "failed" | "rejected"> => {
      try {
        // S2가 모른다고 확정한 논문은 건너뜀(missing)으로 센다 — 수확한 것도, 다시 할 실패도 아니다.
        const r = await harvestPaper(db, d, t.id, meta ? { s2Id, meta } : undefined);
        if (r.outcome === "missing") report.missing++;
        else report.done++;
        if (r.refsSkipped) report.refsSkipped++;
        if (r.receptionSkipped) report.receptionSkipped++;
        return "ok";
      } catch (e) {
        const error = String(e).slice(0, 200);
        report.failed.push({ id: t.id, error });
        return isTransientHarvestError(error) ? "rejected" : "failed";
      }
    };
    if ((await harvestOne()) === "rejected") {
      // 회차 끝에 한 번 더(s2RoundRetry) — 다시 보내기 전에 이 논문의 실패 줄을 내리고, 또 실패하면 harvestOne이 다시 싣는다.
      retry.defer(async () => {
        report.failed = report.failed.filter((f) => f.id !== t.id);
        return (await harvestOne()) !== "rejected";
      });
    }
    // 논문 사이 간격은 계량을 한 편씩 부른 논문만 — 묶음으로 받은 논문의 뒤 요청(참고문헌·인용 맥락)은 harvestPaper 안에서 제 간격을 둔다.
    if (deps.paceMs && !meta) await new Promise((r) => setTimeout(r, deps.paceMs));
  }
  await retry.flush(opts.shouldStop);
  const [{ n }] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(papers)
    .where(and(isNull(papers.s2FetchedAt), isNotNull(papers.s2Id)));
  report.remaining = n;
  return report;
}
