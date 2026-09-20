/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계를 먼저 계산하고 **그 단계가 쓰는 것만** 투영한다.
 *
 * 왜 단계별 분기인가: 카드 3종은 서로 다른 재료를 쓴다(복구=상태·arXiv / 메타=서지·본문 추정 제목 /
 * 정리=제안 묶음·유사·형제·자동 링크). 한 덩어리로 전부 싣으면 논문 페이지·Home·인박스가 매번
 * 세 배를 읽는다. 단계 규칙은 여기 적지 않는다 — getJourneyStage(T1) 한 원천.
 *
 * 로더는 **아무것도 쓰지 않는다**: 구 classify 단계의 proposeForPaper(후보 행 생성)는 분류 카드와
 * 함께 폐지됐다(2026-09-20 — 주 태스크 자동 결정).
 *
 * 서버 전용(drizzle 값 import). 클라 카드(app/journey/*)는 여기서 **타입만** 가져간다.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  papers, paperAuthors, authors, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks,
  classifyInbox, JOURNEY_SUGGEST_KINDS,
} from "@/db/schema";
import { getJourneyStage } from "@/journey/stage";
import { looksLikePaperName } from "@/journey/paper-name";
import { guessTitle } from "@/ingest/firstpage";
import { attachSimilarConcepts } from "@/notes/attach-similar-concepts";
import { labelFromSlug } from "@/notes/label-from-slug";

export type SuggestItem = {
  id: string;
  slug: string;
  defaultName: string;
  reason: string;
  quotes: string[];
  isNew: boolean;
  similar: Array<{ slug: string; name: string }>;
  looksLikePaperName: boolean;
  siblingCount: number;
};

export type JourneyCardData =
  | { stage: "repair"; paper: { id: string; title: string | null; status: "needs_review" | "failed"; arxivId: string | null; hasPdf: boolean } }
  | { stage: "confirm_meta"; paper: { id: string; title: string | null; authors: string[]; year: string | null; venue: string | null; arxivId: string | null; s2Id: string | null; guessedTitle: string | null } }
  | { stage: "suggest"; paper: { id: string; title: string | null }; groups: Array<{ kind: "note_concept_link" | "note_benchmark_link" | "note_task_link"; items: SuggestItem[] }>; autoLinked: Array<{ kind: "task" | "concept" | "benchmark"; entityId: string; slug: string; name: string }> }
  | { stage: "done"; paper: { id: string; title: string | null } };

/** 묶음 순서는 계약이다(§4.D 표기 순서: 새 개념 → 새 벤치마크 → 태스크 링크). 빈 묶음은 싣지 않는다. */
const GROUP_ORDER = ["note_concept_link", "note_benchmark_link", "note_task_link"] as const;

type SuggestPayload = { paperId: string; slug: string; reason?: string; quotes?: string[]; isNew?: boolean };

export async function loadJourneyCardData(db: Db, paperId: string): Promise<JourneyCardData | null> {
  const [paper] = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath,
      arxivId: papers.arxivId, s2Id: papers.s2Id, venue: papers.venue, publicationDate: papers.publicationDate,
      firstPage: papers.firstPage,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
    })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return null;

  // 제안 pending은 전량 1방으로 읽는다 — 이 논문 몫(단계 판정·묶음)과 **타 논문 형제 수**가 같은 재료다
  // (§4.D "다른 논문 N편도 제안"). 실측 규모 수백 행(§2)이라 전량 로드가 상관 서브쿼리보다 싸다.
  const pendingAll = await db
    .select({ id: classifyInbox.id, kind: classifyInbox.kind, payload: classifyInbox.payload, createdAt: classifyInbox.createdAt })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, [...JOURNEY_SUGGEST_KINDS])))
    .orderBy(asc(classifyInbox.createdAt));
  const mine = pendingAll.filter((r) => (r.payload as SuggestPayload)?.paperId === paperId);

  const stage = getJourneyStage({
    status: paper.status,
    pdfPath: paper.pdfPath,
    metaSource: paper.metaSource,
    metaConfirmedAt: paper.metaConfirmedAt,
    pendingSuggestionCount: mine.length,
  });

  if (stage === "repair") {
    return {
      stage: "repair",
      paper: {
        id: paper.id, title: paper.title,
        // repair는 status 둘 외에 "ready인데 pdf가 없는" 갈래도 포함한다(§3.1) — 카드 어휘는 둘뿐이라
        // failed가 아니면 "메타 미해소"로 내린다(구 inbox-client ④ 행의 표기와 같은 뜻).
        status: paper.status === "failed" ? "failed" : "needs_review",
        arxivId: paper.arxivId, hasPdf: paper.pdfPath != null,
      },
    };
  }

  if (stage === "confirm_meta") {
    const authorRows = await db
      .select({ name: authors.name, position: paperAuthors.position })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, paperId))
      .orderBy(asc(paperAuthors.position));
    return {
      stage: "confirm_meta",
      paper: {
        id: paper.id, title: paper.title,
        authors: authorRows.slice(0, 3).map((r) => r.name),
        year: paper.publicationDate ? paper.publicationDate.slice(0, 4) : null,
        // venue는 **원문 문자열**이다(정본 약칭이 아니라): 이 카드가 묻는 것은 "붙은 메타가 이 논문의
        // 것인가"이고, 그 판단 재료는 방금 붙은 원문이다(venueLabel은 확정 뒤 화면들의 몫).
        venue: paper.venue,
        arxivId: paper.arxivId, s2Id: paper.s2Id,
        guessedTitle: paper.firstPage ? guessTitle(paper.firstPage) : null,
      },
    };
  }

  if (stage === "suggest") {
    // 형제 수: 같은 kind+slug의 pending 중 **다른 논문**의 것(논문 단위로 셈 — 한 논문이 같은 slug를
    // 두 번 내도 1편이다). §4.D "다른 논문 N편도 제안"의 정확한 뜻.
    const siblingPapers = new Map<string, Set<string>>();
    for (const r of pendingAll) {
      const pl = r.payload as SuggestPayload;
      if (!pl?.slug || !pl?.paperId) continue;
      const key = `${r.kind}:${pl.slug}`;
      const set = siblingPapers.get(key) ?? new Set<string>();
      set.add(pl.paperId);
      siblingPapers.set(key, set);
    }
    const toItem = (r: (typeof mine)[number]): SuggestItem => {
      const pl = r.payload as SuggestPayload;
      const others = siblingPapers.get(`${r.kind}:${pl.slug}`);
      return {
        id: r.id,
        slug: pl.slug,
        defaultName: labelFromSlug(pl.slug),
        reason: pl.reason ?? "",
        quotes: Array.isArray(pl.quotes) ? pl.quotes : [],
        isNew: pl.isNew === true,
        similar: [],
        looksLikePaperName: looksLikePaperName(pl.slug, paper.title),
        siblingCount: others ? [...others].filter((id) => id !== paperId).length : 0,
      };
    };
    const groups: Array<{ kind: (typeof GROUP_ORDER)[number]; items: SuggestItem[] }> = [];
    for (const kind of GROUP_ORDER) {
      const items = mine.filter((r) => r.kind === kind).map(toItem);
      if (items.length === 0) continue; // 빈 묶음 헤더 금지(paper-suggestions-tab 관례)
      groups.push({
        kind,
        // 유사 기존 개념은 concept 채널에만 붙인다(태스크=CWC 고정 어휘 · 벤치마크=결정론 dedup·hfId 앵커
        // — 구 inbox-data.ts의 같은 판단). 공통 헬퍼 재사용(중복 구현 금지).
        items: kind === "note_concept_link" ? await attachSimilarConcepts(db, items) : items,
      });
    }
    const [autoTasks, autoConcepts, autoBenchmarks] = await Promise.all([
      db.select({ entityId: tasks.id, slug: tasks.slug, name: tasks.name })
        .from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
        .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.source, "note_auto"))),
      db.select({ entityId: methods.id, slug: methods.slug, name: methods.name })
        .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId))
        .where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.source, "note_auto"))),
      db.select({ entityId: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name })
        .from(paperBenchmarks).innerJoin(benchmarks, eq(benchmarks.id, paperBenchmarks.benchmarkId))
        .where(and(eq(paperBenchmarks.paperId, paperId), eq(paperBenchmarks.source, "note_auto"))),
    ]);
    return {
      stage: "suggest",
      paper: { id: paper.id, title: paper.title },
      groups,
      // 세 표를 따로 묻는 이유: 링크 표의 `source` 컬럼 좌표는 ENTITY_KIND_TABLES(공통 좌표표)에 없다
      // (그 표는 id·slug·quotes까지만 든다) — 좌표가 없는 것을 있는 척 우회하지 않는다.
      autoLinked: [
        ...autoTasks.map((r) => ({ kind: "task" as const, ...r })),
        ...autoConcepts.map((r) => ({ kind: "concept" as const, ...r })),
        ...autoBenchmarks.map((r) => ({ kind: "benchmark" as const, ...r })),
      ],
    };
  }

  return { stage: "done", paper: { id: paper.id, title: paper.title } };
}
