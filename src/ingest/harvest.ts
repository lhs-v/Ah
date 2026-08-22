import { and, eq, isNotNull, isNull, sql as dsql } from "drizzle-orm";
import { papers, paperReferences, paperReception, paperAuthors, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveAuthor } from "./authors";
import { applyS2Venue } from "./venues";
import { emitPaperEvent, isCitationSurge, paperOlderThan, citationSurgeHighWater, NEWS_MIN_PAPER_AGE_DAYS } from "@/events/paper-events";
import type { PaperMeta, ReferenceItem, ReceptionItem, AuthorDetails } from "./semantic-scholar";
import { topAuthors } from "@/graph/top-authors";
import { arxivMonthDate } from "./arxiv-date";

export type HarvestDeps = {
  paper: (s2Id: string) => Promise<PaperMeta | null>; // /paper/{s2Id}?fields=FIELDS
  references: (s2Id: string) => Promise<ReferenceItem[]>;
  reception: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  paceMs: number; // 1100 운영 / 0 테스트
};
export type HarvestReport = {
  done: number;
  skipped: number;
  failed: { id: string; error: string }[];
  remaining: number;
};
const RECEPTION_LIMIT = 30;

/** 한 논문의 S2 전량 재수확(§2.5) — 멱등(전량 교체·덮어쓰기).
 * 피인용 연도 히스토그램은 07-14 제외(사용자) — 대형 논문에서 요청의 3/4를 차지하던
 * 페이지네이션 제거로 편당 3요청 고정. (citationYears 컬럼·스파크라인은 07-17 완전 철거.) */
export async function harvestPaper(db: Db, deps: HarvestDeps, paperId: string): Promise<void> {
  // S2 1rps — 논문 사이(paceMs)만으로는 내부 3연쇄가 순간 3rps(리뷰 Important)
  const pace = () => deps.paceMs ? new Promise<void>((r) => setTimeout(r, deps.paceMs)) : Promise.resolve();
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.s2Id) throw new Error("no s2Id");
  const meta = await deps.paper(p.s2Id);
  if (!meta) throw new Error("S2 paper miss");
  await db
    .update(papers)
    .set({
      citationCount: meta.citationCount,
      influentialCitationCount: meta.influentialCitationCount,
      referenceCount: meta.referenceCount,
      fieldsOfStudy: meta.fieldsOfStudy,
      tldr: meta.tldr,
      doi: meta.doi,
      openAccessPdfUrl: meta.openAccessPdfUrl,
      venue: meta.venue ?? p.venue,
      publicationDate: meta.publicationDate ?? p.publicationDate ?? arxivMonthDate(p.arxivId ?? null),
    })
    .where(eq(papers.id, paperId));
  // §9 venue 정본 — publicationVenue(약칭·유형)를 단일 관문으로 적용(arXiv.org 가드 내장).
  // 게재 전환(arXiv→학회/저널)이 주간 재수확에서 자동 반영되는 경로(R1 Nature 실증과 동일 문법).
  await applyS2Venue(db, paperId, meta.publicationVenue);
  // 피인용 급증 소식(§9 소비자, 07-18): 주간 재수확 시점 비교 — 임계는 events 모듈 단일 원천.
  // 고수위 게이트: 과거 급증 도달값 이하로는 재방출 금지(하락 후 복원의 거짓 급증·동일 수위 스팸 방지).
  const highWater = isCitationSurge(p.citationCount, meta.citationCount) ? await citationSurgeHighWater(db, paperId) : null;
  if (
    isCitationSurge(p.citationCount, meta.citationCount) &&
    paperOlderThan(p.createdAt, NEWS_MIN_PAPER_AGE_DAYS) &&
    (highWater == null || meta.citationCount! > highWater)
  ) {
    await emitPaperEvent(db, {
      paperId,
      kind: "citation_surge",
      title: `${p.title ?? "논문"} — 피인용 ${p.citationCount!.toLocaleString()}→${meta.citationCount!.toLocaleString()} (+${(meta.citationCount! - p.citationCount!).toLocaleString()})`,
      detail: { from: p.citationCount, to: meta.citationCount },
    });
  }
  // 저자 재구축(정체성 해소 — 레거시 병합은 resolveAuthor가 수행, DB만이라 페이싱 불요)
  const ids: string[] = [];
  for (const a of meta.authors) ids.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
  await db.delete(paperAuthors).where(eq(paperAuthors.paperId, paperId));
  for (const [i, a] of meta.authors.entries()) {
    await db
      .insert(paperAuthors)
      .values({ paperId, authorId: ids[i], position: i, affiliation: a.affiliation })
      .onConflictDoNothing();
  }
  await pace();
  const refs = await deps.references(p.s2Id);
  await db.transaction(async (tx) => {
    await tx.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
    if (refs.length) await tx.insert(paperReferences).values(refs.map((r) => ({ ...r, paperId })));
  });
  await pace();
  const rec = await deps.reception(p.s2Id, RECEPTION_LIMIT);
  await db.transaction(async (tx) => {
    await tx.delete(paperReception).where(eq(paperReception.paperId, paperId));
    if (rec.length) await tx.insert(paperReception).values(rec.map((r) => ({ ...r, paperId })));
  });
  // s2FetchedAt은 3연쇄(계량·저자·refs·reception) 전부 성공한 뒤에만 —
  // 중간 실패가 '완료'로 위장돼 재수확 순번에서 빠지는 결함 방지(리뷰 Critical).
  // remaining(IS NULL)·재호출 수렴의 전제.
  await db.update(papers).set({ s2FetchedAt: new Date() }).where(eq(papers.id, paperId));
}

/** Top 저자(전역+내 Area별 합집합)만 저자 상세 수확 — 전 저자 크롤 금지(§2.2). 반환=갱신 수.
 *  E-3 §1.10: 레인별 합집합 → 내 Area별 합집합(byMyArea). 합집합 소비 계약 불변(전역+각 축 union). */
export async function harvestTopAuthors(
  db: Db,
  details: (authorId: string) => Promise<AuthorDetails | null>,
  paceMs: number,
): Promise<number> {
  const top = await topAuthors(db);
  // 전역 + 내 Area별 전 목록의 s2AuthorId 보유자 중복 제거
  const seen = new Set<string>();
  const allRows = [top.global, ...Object.values(top.byMyArea)].flat();
  for (const row of allRows) {
    if (row.s2AuthorId) seen.add(row.s2AuthorId);
  }
  let updated = 0;
  for (const s2AuthorId of seen) {
    try {
      const d = await details(s2AuthorId);
      if (d) {
        await db
          .update(authors)
          .set({
            hIndex: d.hIndex,
            paperCount: d.paperCount,
            citationCount: d.citationCount,
            authorFetchedAt: new Date(),
          })
          .where(eq(authors.s2AuthorId, s2AuthorId));
        updated++;
      }
    } catch {
      // 실패 개별 무시 — 다음 진행
    }
    if (paceMs) await new Promise<void>((r) => setTimeout(r, paceMs));
  }
  return updated;
}

/** s2FetchedAt 오래된(null 우선) 순 limit개 — 커서 없이 재호출만으로 전량 순회(§2.5).
 * S-Task B3(위험 R4): 대상 선정·remaining 양쪽에 s2Id IS NOT NULL을 대칭으로 건다 —
 * harvestPaper가 s2Id를 요구하므로("no s2Id" throw) 식별자 없는 논문은 애초에 대상이 아닌데,
 * 종전엔 s2FetchedAt null(=nulls first 머리)로 매 호출 limit을 스킵으로 소모하고 remaining에도
 * 영구 잔류해 "remaining 0까지 반복 호출" 운영 지침(route.ts)이 거짓이 됐다. */
export async function harvestBatch(db: Db, deps: HarvestDeps, limit: number): Promise<HarvestReport> {
  const targets = await db
    .select({ id: papers.id, s2Id: papers.s2Id })
    .from(papers)
    .where(isNotNull(papers.s2Id))
    .orderBy(dsql`${papers.s2FetchedAt} asc nulls first`)
    .limit(limit);
  const report: HarvestReport = { done: 0, skipped: 0, failed: [], remaining: 0 };
  for (const t of targets) {
    // where가 걸러 평시 0 — where 회귀(무력화) 대비 이중 방어 + 빈 문자열 등 falsy 식별자
    // 방어(리포트 skipped 계약 유지). select 후 경합 소실은 여기 아닌 harvestPaper throw→failed로 간다.
    if (!t.s2Id) {
      report.skipped++;
      continue;
    }
    try {
      await harvestPaper(db, deps, t.id);
      report.done++;
    } catch (e) {
      report.failed.push({ id: t.id, error: String(e).slice(0, 200) });
    }
    if (deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
  }
  const [{ n }] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(papers)
    .where(and(isNull(papers.s2FetchedAt), isNotNull(papers.s2Id)));
  report.remaining = n;
  return report;
}
