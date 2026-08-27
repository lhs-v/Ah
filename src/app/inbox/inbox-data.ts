/**
 * 통합 트리아지 /inbox 데이터 로더 (E-4 Task 1).
 * 4섹션: ① 미매핑 태스크 ② 미분류 논문 ③ 진화 제안(split/merge) ④ 메타 미해소·영구 실패.
 *
 * 승인·거부 왕복은 기존 /api/classify·/api/papers/[id]/{retry,attach}를 그대로 쓴다 —
 * 이 로더는 표시에 필요한 초기 상태만 서버에서 1방 로드한다(클라 컴포넌트가 optimistic 처리).
 */
import { and, asc, eq, inArray, notInArray, or, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { classifyInbox, myAreas, tasks, papers, paperTasks } from "@/db/schema";
import { NOTE_CHANNELS, NOTE_INBOX_KINDS } from "@/notes/note-channels";
import { attachSimilarConcepts } from "@/notes/attach-similar-concepts";

export type InboxAreaChoice = { id: string; slug: string; name: string; hue: string };
export type InboxTaskOption = { id: string; name: string; slug: string };

export type UnmappedRow = { id: string; taskId: string; taskName: string; taskSlug: string };
export type UnclassifiedRow = {
  id: string;
  paperId: string;
  title: string | null;
  candidateTaskId: string | null;
  candidateTaskName: string | null;
  signal: string | null;
};
export type EvolutionRow = {
  id: string;
  kind: "split_proposal" | "merge_proposal";
  areaSlug: string;
  reason: string;
  neighborSlug: string | null;
};
export type NoteSuggestionRow = {
  id: string; paperId: string; paperTitle: string | null;
  slug: string; reason: string; quotes: string[]; isNew: boolean;
  similar?: { slug: string; name: string }[]; // E-1: note_concept_link에만 채움(task는 CWC 고정 어휘라 불요)
};
export type StalledPaper = {
  id: string;
  title: string | null;
  status: "needs_review" | "failed";
  arxivId: string | null;
  hasPdf: boolean;
};

export type InboxPayload = {
  unmapped: UnmappedRow[];
  unmappedHiddenOrphans: number; // F-1 Task 2 Step 5: 코퍼스 논문 0편인 고아 태스크 — 표시에서 숨긴 수(정직 표기용)
  unclassified: UnclassifiedRow[];
  evolution: EvolutionRow[];
  stalled: StalledPaper[];
  areaChoices: InboxAreaChoice[]; // ① 미매핑 승인용 8 Area
  taskOptions: InboxTaskOption[]; // ② 미분류 태스크 검색 datalist(전체 태스크)
  totalPending: number;
  noteTaskLinks: NoteSuggestionRow[]; // H-2a: note_task_link 제안(area_suggest는 §5e에 따라 제외)
  noteConceptLinks: NoteSuggestionRow[]; // H-2a: note_concept_link 제안
  noteBenchmarkLinks: NoteSuggestionRow[]; // 벤치마크 엔티티 Task 4(h1-6): note_benchmark_link 제안 — 개념 카드와 동형
};

export async function loadInboxData(db: Db): Promise<InboxPayload> {
  const pending = await db
    .select()
    .from(classifyInbox)
    // H-1: note_* kind는 적립만 — 표시·승인은 H-2에서 (totalPending에도 새지 않게 여기서 제외).
    .where(and(eq(classifyInbox.status, "pending"), notInArray(classifyInbox.kind, [...NOTE_INBOX_KINDS])))
    .orderBy(asc(classifyInbox.createdAt));

  // 태스크명 맵(후보 태스크명 해소·datalist 공용).
  const taskRows = await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug }).from(tasks);
  const taskNameById = new Map(taskRows.map((t: InboxTaskOption) => [t.id, t.name] as const));
  const taskOptions: InboxTaskOption[] = taskRows
    .map((t: InboxTaskOption) => ({ id: t.id, name: t.name, slug: t.slug }))
    .sort((a: InboxTaskOption, b: InboxTaskOption) => (a.name ?? "").localeCompare(b.name ?? ""));

  // ① 미매핑 태스크 — F-1 Task 2 Step 5: 코퍼스에서 쓰이는(paperTasks 링크가 1개 이상인) 것만 보여준다.
  // 실측(2026-07-25): 미매핑 25건 중 20건이 코퍼스 논문 0편인 고아였다 — 승인해도 논문이 하나도 안 딸려오는
  // 무의미한 항목이라 사람의 승인 부담만 늘린다. 정직하게 숨기고 숨긴 수를 헤더에 표기한다.
  const unmappedAll = pending.filter((r: typeof classifyInbox.$inferSelect) => r.kind === "unmapped_task");
  const unmappedTaskIds = unmappedAll.map(
    (r: typeof classifyInbox.$inferSelect) => (r.payload as { taskId: string }).taskId,
  );
  const usedTaskIds = new Set<string>(
    unmappedTaskIds.length === 0
      ? []
      : (
          await db
            .selectDistinct({ taskId: paperTasks.taskId })
            .from(paperTasks)
            .where(inArray(paperTasks.taskId, unmappedTaskIds))
        ).map((r: { taskId: string }) => r.taskId),
  );
  const unmapped: UnmappedRow[] = unmappedAll
    .filter((r: typeof classifyInbox.$inferSelect) => usedTaskIds.has((r.payload as { taskId: string }).taskId))
    .map((r: typeof classifyInbox.$inferSelect) => {
      const p = r.payload as { taskId: string; taskName?: string; taskSlug?: string };
      return { id: r.id, taskId: p.taskId, taskName: p.taskName ?? "(이름 없음)", taskSlug: p.taskSlug ?? "" };
    });
  const unmappedHiddenOrphans = unmappedAll.length - unmapped.length;

  // ② 미분류 논문
  const unclassified: UnclassifiedRow[] = pending
    .filter((r: typeof classifyInbox.$inferSelect) => r.kind === "unclassified_paper")
    .map((r: typeof classifyInbox.$inferSelect) => {
      const p = r.payload as { paperId: string; title?: string; candidateTaskId?: string | null; signal?: string };
      return {
        id: r.id,
        paperId: p.paperId,
        title: p.title ?? null,
        candidateTaskId: p.candidateTaskId ?? null,
        candidateTaskName: p.candidateTaskId ? (taskNameById.get(p.candidateTaskId) ?? null) : null,
        signal: p.signal ?? null,
      };
    });

  // ③ 진화 제안(split/merge)
  const evolution: EvolutionRow[] = pending
    .filter(
      (r: typeof classifyInbox.$inferSelect) => r.kind === "split_proposal" || r.kind === "merge_proposal",
    )
    .map((r: typeof classifyInbox.$inferSelect) => {
      const p = r.payload as { areaSlug: string; reason?: string; neighborSlug?: string | null };
      return {
        id: r.id,
        kind: r.kind as "split_proposal" | "merge_proposal",
        areaSlug: p.areaSlug,
        reason: p.reason ?? "",
        neighborSlug: p.neighborSlug ?? null,
      };
    });

  // ④ 메타 미해소·영구 실패: status needs_review OR (failed && pdfPath null).
  const stalledRows = await db
    .select({ id: papers.id, title: papers.title, status: papers.status, arxivId: papers.arxivId, pdfPath: papers.pdfPath })
    .from(papers)
    .where(
      or(
        eq(papers.status, "needs_review"),
        and(eq(papers.status, "failed"), isNull(papers.pdfPath)),
      ),
    )
    .orderBy(asc(papers.createdAt));
  const stalled: StalledPaper[] = stalledRows.map(
    (p: { id: string; title: string | null; status: string; arxivId: string | null; pdfPath: string | null }) => ({
      id: p.id,
      title: p.title,
      status: p.status as "needs_review" | "failed",
      arxivId: p.arxivId,
      hasPdf: p.pdfPath != null,
    }),
  );

  // note 링크 채널 제안(H-2a·벤치마크 Task 4) — area_suggest는 §5e에 따라 개별 승인 대상 아님(제외:
  // 링크 채널이 아니라 NOTE_CHANNELS에 없다). kind 목록은 손타이핑이 아니라 채널 기술자 파생
  // (E-Task 2 리뷰 라운드) — 단 **파생은 이 로드까지만**이다: 아래 kind별 명명 필드 배선
  // (noteTaskLinks류·InboxPayload 키)은 여전히 수동이라, 채널 +1이면 카드가 여기 로드까지는 오고도
  // 어느 필드에도 안 실려 화면에 못 뜬다(tsc 무신호 — note-channels.ts 머리주석의 수동 잔류 ③).
  const notePending = await db
    .select()
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, NOTE_CHANNELS.map((ch) => ch.inboxKind))))
    .orderBy(asc(classifyInbox.createdAt));
  const paperTitleById = new Map(
    (await db.select({ id: papers.id, title: papers.title }).from(papers)).map(
      (r: { id: string; title: string | null }) => [r.id, r.title] as const,
    ),
  );
  const toNoteRow = (r: typeof classifyInbox.$inferSelect): NoteSuggestionRow => {
    const pl = r.payload as { paperId: string; slug: string; reason?: string; quotes?: string[]; isNew?: boolean };
    return {
      id: r.id,
      paperId: pl.paperId,
      paperTitle: paperTitleById.get(pl.paperId) ?? null,
      slug: pl.slug,
      reason: pl.reason ?? "",
      quotes: Array.isArray(pl.quotes) ? pl.quotes : [],
      isNew: pl.isNew === true,
    };
  };
  const noteTaskLinks: NoteSuggestionRow[] = notePending
    .filter((r: typeof classifyInbox.$inferSelect) => r.kind === "note_task_link")
    .map(toNoteRow);
  const noteConceptLinksRaw: NoteSuggestionRow[] = notePending
    .filter((r: typeof classifyInbox.$inferSelect) => r.kind === "note_concept_link")
    .map(toNoteRow);
  // E-1: 승인 시 파편화 판단 재료(유사 후보) — 두 로더 공통 헬퍼(attachSimilarConcepts)로 채운다.
  const noteConceptLinks: NoteSuggestionRow[] = await attachSimilarConcepts(db, noteConceptLinksRaw);
  // 벤치마크 카드(Task 4)는 유사 후보(similar)를 붙이지 않는다 — 벤치마크 표기 변형(AIME24 vs AIME 2024)은
  // 대부분 결정론 dedup(토큰집합·prefix·alias)이 인입·승인 양쪽에서 이미 접고, "다른 이름 같은 벤치마크"의
  // 최종 앵커는 hfId(Pass D·스키마 주석)가 맡는 설계다. 필요해지면 attachSimilarConcepts에 카탈로그
  // 인자를 얹는 것으로 충분하다(similarConcepts 자체는 {slug,name,aliases} 대상 순수 함수).
  const noteBenchmarkLinks: NoteSuggestionRow[] = notePending
    .filter((r: typeof classifyInbox.$inferSelect) => r.kind === "note_benchmark_link")
    .map(toNoteRow);

  // ① 승인용 Area 선택지(active만, position順).
  const areaRows = await db
    .select({ id: myAreas.id, slug: myAreas.slug, name: myAreas.name, hue: myAreas.hue })
    .from(myAreas)
    .where(eq(myAreas.status, "active"))
    .orderBy(asc(myAreas.position));
  const areaChoices: InboxAreaChoice[] = areaRows;

  return {
    unmapped,
    unmappedHiddenOrphans,
    unclassified,
    evolution,
    stalled,
    areaChoices,
    taskOptions,
    totalPending: pending.length,
    noteTaskLinks,
    noteConceptLinks,
    noteBenchmarkLinks,
  };
}

// (구 inboxPendingCount는 W2-2에서 제거 — nav 뱃지가 ops/status-data.loadOpsQueueCounts 합산으로 이동, SSOT 회복.)
