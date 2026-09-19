/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계를 먼저 계산하고 **그 단계가 쓰는 것만** 투영한다.
 *
 * 왜 단계별 분기인가: 카드 4종은 서로 다른 재료를 쓴다(복구=상태·arXiv / 메타=서지·본문 추정 제목 /
 * 분류=태스크 칩·후보·선택지 / 정리=제안 묶음·유사·형제·자동 링크). 한 덩어리로 전부 싣으면 논문
 * 페이지·Home·인박스가 매번 4배를 읽는다. 단계 규칙은 여기 적지 않는다 — getJourneyStage(T1) 한 원천.
 *
 * 쓰기는 한 군데뿐이다: classify 단계에서 후보 행이 없을 때의 proposeForPaper(멱등 — §4.C). 로더가
 * 쓰는 것은 예외적이지만, 그 행이 없으면 카드가 아무 것도 확인할 수 없는 막다른 카드가 된다.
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
import { proposeForPaper } from "@/classify/my-areas";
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
  | { stage: "classify"; paper: { id: string; title: string | null }; tasks: Array<{ id: string; name: string; slug: string; isPrimary: boolean }>; candidate: { inboxId: string; taskId: string | null; taskName: string | null; signal: string | null } | null; taskOptions: Array<{ id: string; name: string; slug: string }> }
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
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt, triageConfirmedAt: papers.triageConfirmedAt,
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
    triageConfirmedAt: paper.triageConfirmedAt,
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

  if (stage === "classify") {
    const taskRows = await db
      .select({ id: tasks.id, name: tasks.name, slug: tasks.slug, isPrimary: paperTasks.isPrimary })
      .from(paperTasks)
      .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
      .where(eq(paperTasks.paperId, paperId));
    // 후보 행(구 unclassified_paper 카드의 payload). 행이 **없으면 여기서 만든다**(§4.C 마지막 줄):
    // 수집 중 예외로 steps.ts의 proposeForPaper가 건너뛰어진 논문은 후보도 태스크도 없어 카드가
    // [확인] 400 → [건너뛰기]밖에 못 하는 막다른 카드가 된다. proposeForPaper는 같은 paperId의
    // unclassified_paper 행이 있으면 no-op이라(status 무관) 카드를 열 때마다 불러도 중복이 생기지 않고,
    // 사람이 거절해 둔 후보를 되살리지도 않는다.
    const loadCandidateRow = async () => {
      const rows = await db
        .select({ id: classifyInbox.id, payload: classifyInbox.payload })
        .from(classifyInbox)
        .where(and(eq(classifyInbox.status, "pending"), eq(classifyInbox.kind, "unclassified_paper")))
        .orderBy(asc(classifyInbox.createdAt));
      return rows.filter((r) => (r.payload as { paperId?: string })?.paperId === paperId)[0] ?? null;
    };
    let candRow = await loadCandidateRow();
    if (!candRow) {
      await proposeForPaper(db, paperId);
      candRow = await loadCandidateRow();
    }
    // 태스크 선택지 전체(datalist 검색) — 구 inbox-data.taskOptions 로직의 이전(이름 오름차순).
    const allTasks = await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug }).from(tasks);
    const taskOptions = [...allTasks].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    const nameById = new Map(allTasks.map((t) => [t.id, t.name] as const));
    const candPayload = candRow ? (candRow.payload as { candidateTaskId?: string | null; signal?: string | null }) : null;
    const candidateTaskId = candPayload?.candidateTaskId ?? null;
    return {
      stage: "classify",
      paper: { id: paper.id, title: paper.title },
      tasks: taskRows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, isPrimary: r.isPrimary })),
      candidate: candRow
        ? {
            inboxId: candRow.id,
            taskId: candidateTaskId,
            taskName: candidateTaskId ? (nameById.get(candidateTaskId) ?? null) : null,
            signal: candPayload?.signal ?? null,
          }
        : null,
      taskOptions,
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
