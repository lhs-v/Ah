/**
 * 이력 읽기 계층(Pass D 프런트 Task 1) — 절 인라인 출처·접이식 이력·잠긴 절 갱신 후보·내부 피드의
 * 단일 원천. 소비처는 개념·분야 페이지의 절 블록(entity-sections-view)과 `/status` 내부 피드다.
 *
 * 같은 이력 테이블을 읽으면서 계약 셋이 **서로 다른 필터**를 쓴다 — 이 파일이 따로 있는 이유다:
 *   - 인라인 출처·history: no_change **제외**(설계 §11 — "화면 인라인 출처에는 마지막 실제 변경만".
 *     no_change 행의 sourcePaperId가 "이 논문 때문에 갱신"으로 오독되는 것을 막고, 이력을 커밋처럼
 *     읽는 설계에서 "봤고 안 바꿈" 행은 잡음이다).
 *   - 갱신 후보 기준선: 그 절의 최신 **actor='llm'** 행, no_change **포함**(검토는 검토다 — 그 회차가
 *     본 논문을 빼면 같은 논문을 매번 새 논문이라고 조르게 된다).
 * 셋을 한 필터로 뭉치면 어느 한쪽이 반드시 틀리므로, 필터마다 테스트가 따로 못박혀 있다
 * (tests/classify/entity-history.test.ts).
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import {
  entityRevisions, methods, paperMethods, paperNotes, paperTasks, papers, tasks, SECTION_KEYS,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { loadEntitySections, type EntityKind, type SectionKey } from "./entity-description";

export type SectionProvenance = {
  action: "create" | "update" | "user_edit" | "revert";
  actor: "llm" | "user";
  at: Date;
  sourcePaperId: string | null;
  sourcePaperTitle: string | null;
};
export type UpdateCandidate = { paperId: string; title: string };
export type HistoryRow = {
  sectionKey: SectionKey; action: string; actor: "llm" | "user";
  before: string | null; after: string | null; reason: string | null;
  sourcePaperTitle: string | null; createdAt: Date;
};
export type EntityHistoryView = {
  provenance: Partial<Record<SectionKey, SectionProvenance>>;
  /**
   * 잠긴 절에만 키가 있다(키 존재 = 잠김 — 후보 0이어도 빈 배열 키를 둔다). 열린 절의 새 논문은
   * 게이트가 알아서 돌므로 화면이 조를 이유가 없다.
   */
  updateCandidates: Partial<Record<SectionKey, UpdateCandidate[]>>;
  history: HistoryRow[];
};

export type FeedRow = {
  kind: EntityKind; slug: string; name: string; sectionKey: SectionKey;
  action: string; actor: "llm" | "user"; reason: string | null;
  sourcePaperTitle: string | null; createdAt: Date;
};

/**
 * UTF-16 코드유닛 비교 — enrich-targets.ts의 byCodeUnit과 같은 판단(입력이 uuid라 로케일 규칙이
 * 낄 자리가 없고, 후보 배열의 순서가 실행 환경마다 달라지지 않아야 한다).
 */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * sourcePaperId → 제목. FK가 onDelete set null이라 id가 남아 있으면 논문도 있다 — 못 찾는 경우는
 * 정상 경로에 없고, 제목 컬럼이 nullable일 뿐이다. null 제목엔 자리 문구를 준다: 소비처 계약에서
 * `sourcePaperTitle: null`은 "촉발 논문이 없다"는 뜻이라, 제목 없는 논문까지 null로 내리면 두 사실이
 * 화면에서 구분되지 않는다(문구는 inbox-client 등 기존 화면과 같은 "(제목 없음)").
 */
async function paperTitles(db: Db, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out; // 빈 배열 가드 — DB 왕복 절약(entity-description.ts:95와 같은 관례)
  const rows = await db.select({ id: papers.id, title: papers.title }).from(papers)
    .where(inArray(papers.id, ids));
  for (const r of rows) out.set(r.id, r.title ?? "(제목 없음)");
  return out;
}

/**
 * 현재 링크 전량 + 제목. 술어는 **링크 ∧ 노트**(paper_notes innerJoin) — 게이트(enrich-targets.ts
 * linkedEntities)와 같아야 한다. 여기만 링크로 세면 화면 배너가 게이트와 다른 답을 낸다: LLM이 볼 수
 * 없는(발췌 0건) 논문을 "새 논문 N편"으로 조르는데, 게이트는 그 논문으로 회차를 돌리지 않는다.
 */
async function linkedPapers(db: Db, kind: EntityKind, id: string): Promise<UpdateCandidate[]> {
  const rows =
    kind === "method"
      ? await db.select({ paperId: paperMethods.paperId, title: papers.title })
          .from(paperMethods)
          .innerJoin(paperNotes, eq(paperNotes.paperId, paperMethods.paperId))
          .innerJoin(papers, eq(papers.id, paperMethods.paperId))
          .where(eq(paperMethods.methodId, id))
      : await db.select({ paperId: paperTasks.paperId, title: papers.title })
          .from(paperTasks)
          .innerJoin(paperNotes, eq(paperNotes.paperId, paperTasks.paperId))
          .innerJoin(papers, eq(papers.id, paperTasks.paperId))
          .where(eq(paperTasks.taskId, id));
  return rows
    .map((r) => ({ paperId: r.paperId, title: r.title ?? "(제목 없음)" }))
    .sort((a, b) => byCodeUnit(a.paperId, b.paperId));
}

export async function loadEntityHistory(db: Db, kind: EntityKind, id: string): Promise<EntityHistoryView> {
  // 세 읽기는 서로 독립이라 병렬. revisions는 (entityKind, entityId, createdAt) 인덱스가 받는 조회다.
  const [rows, sectionMap, links] = await Promise.all([
    db.select().from(entityRevisions)
      .where(and(eq(entityRevisions.entityKind, kind), eq(entityRevisions.entityId, id)))
      .orderBy(desc(entityRevisions.createdAt)),
    loadEntitySections(db, kind, [id]),
    linkedPapers(db, kind, id),
  ]);

  // 논문 제목은 sourcePaperId들을 모아 한 번에(N+1 금지). links의 제목과 별도 조회인 이유:
  // 출처 논문이 지금은 링크가 풀렸을 수도 있다(FK는 set null이라 이력엔 id가 남는다).
  const titleOf = await paperTitles(
    db, [...new Set(rows.map((r) => r.sourcePaperId).filter((x): x is string => x != null))],
  );

  const provenance: EntityHistoryView["provenance"] = {};
  const history: HistoryRow[] = [];
  for (const r of rows) {
    if (r.action === "no_change") continue; // §11 — 출처·이력에는 마지막 "실제 변경"만
    provenance[r.sectionKey] ??= {
      action: r.action, actor: r.actor, at: r.createdAt,
      sourcePaperId: r.sourcePaperId,
      sourcePaperTitle: r.sourcePaperId != null ? (titleOf.get(r.sourcePaperId) ?? null) : null,
    };
    history.push({
      sectionKey: r.sectionKey, action: r.action, actor: r.actor,
      before: r.before, after: r.after, reason: r.reason,
      sourcePaperTitle: r.sourcePaperId != null ? (titleOf.get(r.sourcePaperId) ?? null) : null,
      createdAt: r.createdAt,
    });
  }

  const updateCandidates: EntityHistoryView["updateCandidates"] = {};
  const sections = sectionMap.get(id);
  for (const key of SECTION_KEYS) {
    if (sections?.[key]?.lockedAt == null) continue; // 잠긴 절만 — 열린 절은 게이트의 몫
    // 기준선은 **절별** 최신 LLM 행이다(게이트의 엔티티 단위 기준선과 다르다 — 사용자가 definition만
    // 만들어 잠갔으면 usage를 검토한 회차가 definition의 알리바이가 될 수 없다). no_change도 검토다.
    // actor='llm' 필터가 이 계산의 핵심: user_edit 행은 reviewedPaperIds가 []라 기준선으로 삼는
    // 순간 링크 전량이 새 논문으로 오판된다(스키마 계약 — reviewedPaperIds는 llm 행에만 의미).
    const baseline = rows.find((r) => r.actor === "llm" && r.sectionKey === key);
    const seen = new Set(baseline?.reviewedPaperIds ?? []);
    updateCandidates[key] = links.filter((p) => !seen.has(p.paperId));
  }

  return { provenance, updateCandidates, history };
}

/** `/status` 내부 피드 — kind 무관 최신 N건(no_change 제외), 엔티티 이름·slug·논문 제목 포함. */
export async function recentEntityRevisions(db: Db, limit: number): Promise<FeedRow[]> {
  // no_change 제외는 limit **앞**(SQL)에서 — 뒤에서 거르면 no_change가 피드 자리를 먹어 N-1건이 된다.
  const rows = await db.select().from(entityRevisions)
    .where(ne(entityRevisions.action, "no_change"))
    .orderBy(desc(entityRevisions.createdAt))
    .limit(limit);

  const idsOf = (kind: EntityKind) =>
    [...new Set(rows.filter((r) => r.entityKind === kind).map((r) => r.entityId))];
  const methodIds = idsOf("method");
  const taskIds = idsOf("task");
  // kind별 한 번 + 제목 한 번(N+1 금지). 빈 배열 가드는 왕복 절약(paperTitles와 같은 관례).
  const [methodRows, taskRows, titleOf] = await Promise.all([
    methodIds.length === 0
      ? []
      : db.select({ id: methods.id, slug: methods.slug, name: methods.name }).from(methods)
          .where(inArray(methods.id, methodIds)),
    taskIds.length === 0
      ? []
      : db.select({ id: tasks.id, slug: tasks.slug, name: tasks.name }).from(tasks)
          .where(inArray(tasks.id, taskIds)),
    paperTitles(db, [...new Set(rows.map((r) => r.sourcePaperId).filter((x): x is string => x != null))]),
  ]);
  const nameOf = {
    method: new Map(methodRows.map((r) => [r.id, r])),
    task: new Map(taskRows.map((r) => [r.id, r])),
  };

  const out: FeedRow[] = [];
  for (const r of rows) {
    const entity = nameOf[r.entityKind].get(r.entityId);
    // 엔티티가 안 풀리면 행을 버린다. 생산 경로엔 method·task의 hard delete가 없어(병합도
    // status='merged'로 남는다) 오는 일이 없지만, 다형 테이블이라 FK가 못 막아 주는 자리다 —
    // 이름 없는 행을 피드에 세우는 것보다 빼는 쪽이 덜 틀린다.
    if (entity === undefined) continue;
    out.push({
      kind: r.entityKind, slug: entity.slug, name: entity.name, sectionKey: r.sectionKey,
      action: r.action, actor: r.actor, reason: r.reason,
      sourcePaperTitle: r.sourcePaperId != null ? (titleOf.get(r.sourcePaperId) ?? null) : null,
      createdAt: r.createdAt,
    });
  }
  return out;
}
