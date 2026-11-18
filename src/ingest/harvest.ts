import { and, eq, inArray, isNotNull, isNull, lt, or, sql as dsql, type SQL } from "drizzle-orm";
import { papers, paperReferences, paperReception, paperAuthors, authors, AUTHOR_ENTITY_MIN_PAPERS } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveAuthor } from "./authors";
import { replacePaperAuthors } from "./paper-authors";
import { applyS2Venue } from "./venues";
import {
  emitPaperEvent, isCitationSurge, paperOlderThan, citationSurgeHighWater, NEWS_MIN_PAPER_AGE_DAYS,
  crossedMilestone, citationMilestoneHighWater,
} from "@/events/paper-events";
import type { PaperMeta, ReferenceItem, ReceptionItem, AuthorDetails } from "./semantic-scholar";
import type { AuthorPaperSnap } from "@/db/schema";
import { pickAuthorSnapshot } from "./author-snapshot";
import { topAuthors } from "@/graph/top-authors";
import { arxivMonthDate } from "./arxiv-date";
import { lastObservedWithCount, recordCitationCount } from "./citation-history";

export type HarvestDeps = {
  paper: (s2Id: string) => Promise<PaperMeta | null>; // /paper/{s2Id}?fields=FIELDS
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
  /** 수확을 마친 논문 중 참고문헌 요청을 건너뛴 수(10-04 — S2의 참고문헌 수가 지난번과 같고 S2분 행이 이미 있다). */
  refsSkipped: number;
  /** 수확을 마친 논문 중 인용 맥락 요청을 건너뛴 수(10-04 — 피인용 수가 지난번과 같고 맥락 행이 이미 있다). */
  receptionSkipped: number;
};
/** 한 논문 수확의 결과 — outcome "done" = 완주 · "missing" = S2가 이 논문을 모른다고 확정(시도 시각만 찍고 건너뜀).
 *  refsSkipped·receptionSkipped = 답이 바뀔 수 없어 그 요청을 보내지 않았다(missing이면 둘 다 false). */
export type HarvestPaperResult = { outcome: "done" | "missing"; refsSkipped: boolean; receptionSkipped: boolean };
const RECEPTION_LIMIT = 30;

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
 * 10-04부터 뒤 두 요청은 **답이 바뀔 수 있을 때만** 보낸다 — 첫 응답(계량)이 변경 감지의 재료다:
 *  · 참고문헌: S2의 referenceCount가 지난번 값과 같고 이 논문에 S2분(source "s2") 참고문헌 행이 이미 있으면 건너뛴다(게재된 논문의
 *    참고문헌 목록은 사실상 안 바뀐다). 지난 값이 없거나 S2분 행이 없으면(PDF 폴백분만 있는 논문 포함) 요청한다 — S2가 나중에 색인했을 수 있다.
 *  · 인용 맥락: citationCount가 지난번 값과 같고 맥락 행이 이미 있으면 건너뛴다(새 인용이 없으면 맥락도 그대로다).
 * 두 수(referenceCount·citationCount)는 변경 감지의 표지라 **그 데이터를 실제로 받은(또는 건너뛴) 뒤에만** 쓴다 — 앞에서 쓰면
 * 뒤 요청이 실패한 회차 다음에 "지난번과 같다"로 읽혀 낡은 목록이 그대로 남는다. */
export async function harvestPaper(db: Db, deps: HarvestDeps, paperId: string): Promise<HarvestPaperResult> {
  // S2 1rps — 논문 사이(paceMs)만으로는 내부 연쇄가 순간 3rps(리뷰 Important)
  const pace = () => deps.paceMs ? new Promise<void>((r) => setTimeout(r, deps.paceMs)) : Promise.resolve();
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.s2Id) throw new Error("no s2Id");
  const meta = await deps.paper(p.s2Id);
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
  // §9 venue 정본 — publicationVenue(약칭·유형)를 단일 관문으로 적용(arXiv.org 가드 내장).
  // 게재 전환(arXiv→학회/저널)이 s2 잡 재수확에서 자동 반영되는 경로(R1 Nature 실증과 동일 문법).
  await applyS2Venue(db, paperId, meta.publicationVenue);
  // 피인용 급증 소식(§9 소비자, 07-18): s2 잡 재수확 시점 비교 — 임계는 events 모듈 단일 원천.
  // 고수위 게이트: 과거 급증 도달값 이하로는 재방출 금지(하락 후 복원의 거짓 급증·동일 수위 스팸 방지).
  const highWater = isCitationSurge(p.citationCount, meta.citationCount) ? await citationSurgeHighWater(db, paperId) : null;
  // 이전 값(p.citationCount)을 읽은 시각 — 직전 수확(s2FetchedAt), 수확 이력이 없으면 적재 때 처음 읽은 시각(createdAt).
  // 새 값의 시각은 이벤트 createdAt이다. 두 시각이 홈 카드의 "N일 사이(MM-DD~MM-DD)"가 된다(스포트라이트 스펙 §5 요소 8).
  // 뒤 단계에서 실패한 회차는 피인용 수도 s2FetchedAt도 안 쓴다(둘 다 완주 뒤에만) — 다음 회차가 같은 이전 값·같은 시각에서 다시
  // 비교하고, 이미 낸 소식은 고수위 게이트가 다시 내지 않는다. 알려진 한계: missing으로 찍힌 뒤(위 분기 — 시도 시각만) S2에 다시 나타나면
  // fromAt이 값을 읽은 시각이 아니라 마지막 시도 시각이라 기간이 짧게 말해진다. s2FetchedAt이 비었으면(첫 수확 · 소속 읽기 잡이 저자 목록
  // 불일치로 비운 재수확 요청 — 기관 스펙 §15.3) 이전 값을 마지막으로 본 관측 점을 쓴다 — 인용 수 스냅숏 잡(citations.snapshot)이
  // papers.citation_count는 두고 점만 찍어서(사흘마다) "마지막 점"이 아니라 "그 수였던 마지막 점"이다(lastObservedWithCount). 그것도
  // 없으면 적재 시각 — 안 그러면 비운 수확 시각 때문에 기간이 서재 입장부터로 길게 말해진다.
  const fromAt = (p.s2FetchedAt
    ?? (p.citationCount != null ? await lastObservedWithCount(db, paperId, p.citationCount) : null)
    ?? p.createdAt).toISOString();
  if (
    isCitationSurge(p.citationCount, meta.citationCount) &&
    paperOlderThan(p.createdAt, NEWS_MIN_PAPER_AGE_DAYS) &&
    (highWater == null || meta.citationCount! > highWater)
  ) {
    await emitPaperEvent(db, {
      paperId,
      kind: "citation_surge",
      title: `${p.title ?? "논문"} — 피인용 ${p.citationCount!.toLocaleString()}→${meta.citationCount!.toLocaleString()} (+${(meta.citationCount! - p.citationCount!).toLocaleString()})`,
      detail: { from: p.citationCount, to: meta.citationCount, fromAt },
    });
  }
  // 기록 갱신 소식(홈 스포트라이트 §3 citation_milestone): 이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나.
  // 나이 게이트를 걸지 않는다 — 첫 관측(prev null)·이전 값 0 이하(S2의 일시적 0)는 crossedMilestone이 이미 빼고,
  // 그 밖의 문턱 통과는 서재에 들어온 날과 무관한 바깥 사실이다. 고수위: 이 코드가 이미 낸 문턱 이하는 다시 내지 않는다
  // (방출 도입 전에 넘은 문턱의 하락 후 복원은 못 막는다 — citationMilestoneHighWater 도크의 알려진 한계).
  // 급증과 같은 수확에서 둘 다 나올 수 있다 — 서로 다른 사실이라 의도된 동작이다(홈은 대상별 최고점 한 장만 덱에 싣는다).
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
  // 저자 재구축(정체성 해소 — 레거시 병합은 resolveAuthor가 수행, DB만이라 페이싱 불요). 행 교체는 replacePaperAuthors 한 벌 —
  // S2 소속 문자열은 paper_authors에 쓰지 않고 같은 저자의 첫 쪽 소속을 옮긴다(기관 스펙 §15.1). s2AuthorId = 이 항목의 S2 저자 id —
  // 교정된 저자(옛 id로 와서 s2_id_aliases로 이어진 행)에 남의 프로필 문자열을 채우지 않는 대조 키(paper-authors.ts ③).
  const ids: string[] = [];
  for (const a of meta.authors) ids.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
  await replacePaperAuthors(db, paperId, meta.authors.map((a, i) => ({ authorId: ids[i], s2AuthorId: a.authorId, s2Affiliations: a.affiliations, listedName: a.name })));
  // 참고문헌 — 수가 지난번과 같고 S2분 행이 이미 있으면 요청하지 않는다(머리 주석).
  const refsSkipped = p.referenceCount != null && meta.referenceCount === p.referenceCount
    && (await db.select({ id: paperReferences.id }).from(paperReferences)
      .where(and(eq(paperReferences.paperId, paperId), eq(paperReferences.source, "s2"))).limit(1)).length > 0;
  if (!refsSkipped) {
    await pace();
    const refs = await deps.references(p.s2Id);
    // S2가 1건 이상 줄 때만 갈아 끼운다(인입 references 단계 — steps.ts — 와 같은 규약). S2가 참고문헌을 모르는 논문(기술 보고서·
    // 모델 카드류)은 PDF 서지 파싱분(source "pdf")으로 채워져 있다 — 0건 응답에 지우면 그 논문의 참고문헌과 서재 내 인용이 통째로
    // 사라진다(10-04 실측: 그런 논문 10편, 1편은 재수확에 지워졌다가 웹 서버 부팅 백필이 되살렸다).
    if (refs.length > 0) {
      await db.transaction(async (tx) => {
        await tx.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
        await tx.insert(paperReferences).values(refs.map((r) => ({ ...r, paperId })));
      });
    }
  }
  await db.update(papers).set({ referenceCount: meta.referenceCount }).where(eq(papers.id, paperId));
  // 인용 맥락 — 피인용 수가 지난번과 같고 맥락 행이 이미 있으면 요청하지 않는다(머리 주석).
  const receptionSkipped = p.citationCount != null && meta.citationCount === p.citationCount
    && (await db.select({ id: paperReception.id }).from(paperReception)
      .where(eq(paperReception.paperId, paperId)).limit(1)).length > 0;
  if (!receptionSkipped) {
    await pace();
    const rec = await deps.reception(p.s2Id, RECEPTION_LIMIT);
    await db.transaction(async (tx) => {
      await tx.delete(paperReception).where(eq(paperReception.paperId, paperId));
      if (rec.length) await tx.insert(paperReception).values(rec.map((r) => ({ ...r, paperId })));
    });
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
  details: (authorId: string) => Promise<AuthorDetails | null>;          // /author/{id}?fields=…
  papers: (authorId: string) => Promise<{ items: AuthorPaperSnap[]; truncated: boolean }>; // /author/{id}/papers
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
 * 바꿀 뿐 편수는 불변 — 별도 술어 없이 자동 포함된다(테스트가 그 사실을 핀). 저자마다 details+papers
 * 2호출(s2Gate 1rps 자동 상속·개별 실패 무시·paceMs), 둘 다 성공해야 한 UPDATE로 지표 3·s2 소속·
 * 홈페이지·author_fetched_at·profile_snapshot을 쓴다(부분 기록 없음). 3편 도달 자동 편입 = 매 실행의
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
    .select({ id: authors.id, at: authors.authorFetchedAt })
    .from(authors)
    .where(inArray(authors.id, [...targets.keys()]));
  const atOf = new Map(stamps.map((r) => [r.id, r.at?.getTime() ?? null]));
  const staleBefore = opts.staleBefore ?? null;
  const queue = [...targets]
    .map(([id, s2AuthorId]) => ({ id, s2AuthorId, at: atOf.get(id) ?? null }))
    .filter((t) => authorDue(t.at, staleBefore))
    .sort((a, b) =>
      a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        : a.at == null ? -1 : b.at == null ? 1 : a.at - b.at)
    .slice(0, limit ?? targets.size);

  let updated = 0;
  for (const { id, s2AuthorId } of queue) {
    if (opts.shouldStop?.()) break; // 남은 저자는 다음 회차(러너의 S2 429 회로·종료 신호)
    try {
      const d = await deps.details(s2AuthorId);
      if (!d) {
        // 결정적 실패 — s2AuthorDetails는 404(S2에서 사라진 저자)에만 null이다(429·5xx·네트워크는 던진다). 시도 시각만 찍는다
        // (지표·스냅숏은 지난 값 그대로) — 안 찍으면 커버리지의 "가장 오래된 수확"을 영영 붙잡는다. 갱신 수에는 넣지 않는다.
        await db.update(authors).set({ authorFetchedAt: new Date() }).where(eq(authors.id, id));
      } else {
        const { items, truncated } = await deps.papers(s2AuthorId);
        const now = new Date();
        await db
          .update(authors)
          .set({
            hIndex: d.hIndex,
            paperCount: d.paperCount,
            citationCount: d.citationCount,
            s2Affiliations: d.affiliations,
            s2Homepage: d.homepage,
            authorFetchedAt: now,
            profileSnapshot: pickAuthorSnapshot(items, truncated, d, now),
          })
          .where(eq(authors.id, id));
        updated++;
      }
    } catch {
      // 실패 개별 무시 — 다음 진행(다음 회차가 다시 집는다)
    }
    if (paceMs) await new Promise<void>((r) => setTimeout(r, paceMs));
  }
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
          // 저자 전량 교체(metadata 스텝과 같은 replacePaperAuthors) — pdf_only는 저자가 0명이었다. 저자 없이 읽힌 첫 쪽 원본이
          // 있으면 거기서 비워진다(소속 읽기 잡이 이 저자 목록으로 다시 읽는다).
          const ids: string[] = [];
          for (const a of meta.authors) ids.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
          await replacePaperAuthors(db, t.id, meta.authors.map((a, i) => ({ authorId: ids[i], s2AuthorId: a.authorId, s2Affiliations: a.affiliations, listedName: a.name })));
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
export async function harvestBatch(db: Db, deps: HarvestDeps, limit: number, opts: HarvestPickOpts = {}): Promise<HarvestReport> {
  const targets = await db
    .select({ id: papers.id, s2Id: papers.s2Id })
    .from(papers)
    .where(s2DueWhere(opts.staleBefore ?? null))
    .orderBy(dsql`${papers.s2FetchedAt} asc nulls first`)
    .limit(limit);
  const report: HarvestReport = { done: 0, skipped: 0, missing: 0, failed: [], remaining: 0, refsSkipped: 0, receptionSkipped: 0 };
  for (const t of targets) {
    if (opts.shouldStop?.()) break; // 남은 대상은 다음 회차(러너의 S2 429 회로·종료 신호)
    // where가 걸러 평시 0 — where 회귀(무력화) 대비 이중 방어 + 빈 문자열 등 falsy 식별자
    // 방어(리포트 skipped 계약 유지). select 후 경합 소실은 여기 아닌 harvestPaper throw→failed로 간다.
    if (!t.s2Id) {
      report.skipped++;
      continue;
    }
    try {
      // S2가 모른다고 확정한 논문은 건너뜀(missing)으로 센다 — 수확한 것도, 다시 할 실패도 아니다.
      const r = await harvestPaper(db, deps, t.id);
      if (r.outcome === "missing") report.missing++;
      else report.done++;
      if (r.refsSkipped) report.refsSkipped++;
      if (r.receptionSkipped) report.receptionSkipped++;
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
