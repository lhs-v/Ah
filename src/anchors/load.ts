/**
 * 앵커 소속 로더(스펙 §2 · A7) — 화면·API의 **유일한 읽기 입구**, 서버 전용이다. 요청당 1회 부르고 캐시하지 않는다
 * (1,000편까지 수십 ms이고, 앵커 교체가 즉시 반영돼야 한다). 계산은 전부 assign.ts가 한다. 여기서는 조인과 재료 모으기만 한다.
 *
 * 재료 규칙(R12):
 * - 논문 벡터는 embeddings 중 **현재 모델(embedModelName)** 행만 쓴다. 모델이 섞이면 차원·척도가 달라 μ와 코사인이 뜻을 잃는다
 *   (큐레이터 curate/embed.ts와 같은 규율).
 * - 개념 앵커의 정의는 method_embeddings(같은 모델)에서 읽는다.
 * - 태스크 앵커의 정의는 anchors.def_vector다. def_model이 같을 때만 쓴다. 큐레이션 회차가 채우기 전이라 null이면 링크 합만 쓴다(스펙 §2).
 * - 링크는 활성 개념(paper_methods ⋈ methods active)과 태스크(paper_tasks)다. 이 집합이 곧 승격 제안의 모집단이다.
 * - 승격 제안의 focus(범용 제외·태스크 우선)는 전체 편수 = paperCount(벡터 보유)와, 엔티티별 총 링크 편수를 받는다.
 *   총 링크도 벡터 보유 논문만 센다. 분자와 분모가 같은 모집단이어야 비율(GENERIC_SHARE)이 뜻을 가진다.
 *
 * 대상 없는 앵커(R1 — FK 없음): 엔티티가 없거나 비활성(merged·discarded·pending) 개념인 행도 자리는 지킨다.
 * - 이름은 자리표시 "(삭제된 개념)"/"(삭제된 태스크)"다.
 * - slug는 ""다. 엔티티 페이지가 없으므로 slug를 지어내지 않는다.
 * - 재료가 비어 noMaterial: true가 된다.
 * 범례(T7)는 slug === ""을 보고 링크 대신 텍스트와 강조된 [내리기]를 보인다.
 * 이 행은 argmax에서 빠지므로(R4) 어느 논문도 이 앵커에 속하지 않는다.
 *
 * 벡터 없는 논문은 byPaper에 없다(R3). paperAnchorOf가 잔여 기본값을 준다. Ollama는 부르지 않는다(모델 이름만 읽는다).
 * view.assign(R9)은 assignAnchors 결과 원본이다. T6 배치는 anchorPoleLayout(view.assign, order)로 이것을 그대로 쓴다.
 * top/second가 앵커 인덱스라는 계약(R24)이 여기서 끊기지 않게, 소비처가 sims로 재조립하는 것을 금지한다.
 * anchorRows(선택): 호출자가 같은 요청에서 이미 읽은 listAnchors 행 — 넘기면 다시 읽지 않는다(태스크 상세 — 이월 묶음 e·f).
 */
import { and, eq, inArray } from "drizzle-orm";
import { embeddings, methodEmbeddings, methods, paperMethods, paperTasks, tasks, type AnchorRow } from "@/db/schema";
import type { Db } from "@/db/client";
import { embedModelName } from "@/embeddings/model";
import { assignAnchors, type AnchorInput, type AnchorStat, type AssignOutput } from "./assign";
import { promotionProposals, type EntityLink, type Proposal } from "./proposals";
import { RESIDUAL_HUE } from "./palette";
import { PROPOSAL_LIMIT } from "./vocab";
import { listAnchors } from "./store";

export type PaperAnchor = { anchorId: string | null; name: string | null; slug: string | null; hue: string; sims: number[]; residual: boolean };
export type AnchorsView = {
  anchors: AnchorStat[];
  byPaper: Map<string, PaperAnchor>;
  overlaps: AssignOutput["overlaps"];
  proposals: Proposal[];
  residualCount: number;
  paperCount: number;
  /** assignAnchors 결과 원본(R9). anchors는 위 anchors와 같은 배열이다. 배치(T6)가 쓴다. API 응답에는 싣지 않는다. */
  assign: AssignOutput;
};

const MISSING_NAME = { method: "(삭제된 개념)", task: "(삭제된 태스크)" } as const;

export async function loadPaperAnchors(db: Db, anchorRows?: readonly AnchorRow[]): Promise<AnchorsView> {
  const model = embedModelName();
  const rows = anchorRows ?? await listAnchors(db);
  const methodIds = rows.filter((r) => r.kind === "method").map((r) => r.entityId);
  const taskIds = rows.filter((r) => r.kind === "task").map((r) => r.entityId);

  const [embRows, methodLinks, taskLinks] = await Promise.all([
    db.select({ paperId: embeddings.paperId, vector: embeddings.vector }).from(embeddings).where(eq(embeddings.model, model)),
    db.select({ paperId: paperMethods.paperId, entityId: paperMethods.methodId, name: methods.name, slug: methods.slug })
      .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(methods.status, "active")),
    db.select({ paperId: paperTasks.paperId, entityId: paperTasks.taskId, name: tasks.name, slug: tasks.slug })
      .from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)),
  ]);
  const methodRows = methodIds.length === 0 ? [] : await db.select({ id: methods.id, name: methods.name, slug: methods.slug })
    .from(methods).where(and(inArray(methods.id, methodIds), eq(methods.status, "active")));
  const taskRows = taskIds.length === 0 ? [] : await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug })
    .from(tasks).where(inArray(tasks.id, taskIds));
  const methodDefs = methodIds.length === 0 ? [] : await db.select({ methodId: methodEmbeddings.methodId, vector: methodEmbeddings.vector })
    .from(methodEmbeddings).where(and(inArray(methodEmbeddings.methodId, methodIds), eq(methodEmbeddings.model, model)));

  const links: EntityLink[] = [
    ...methodLinks.map((l) => ({ ...l, kind: "method" as const })),
    ...taskLinks.map((l) => ({ ...l, kind: "task" as const })),
  ];
  const linked = new Map<string, string[]>();
  for (const l of links) {
    const key = `${l.kind}:${l.entityId}`;
    linked.set(key, [...(linked.get(key) ?? []), l.paperId]);
  }
  const entity = new Map<string, { name: string; slug: string }>([
    ...methodRows.map((r) => [`method:${r.id}`, r] as const),
    ...taskRows.map((r) => [`task:${r.id}`, r] as const),
  ]);
  const methodDef = new Map(methodDefs.map((d) => [d.methodId, d.vector]));

  const inputs: AnchorInput[] = rows.map((r) => {
    const key = `${r.kind}:${r.entityId}`;
    const e = entity.get(key);
    const base = { id: r.id, kind: r.kind, entityId: r.entityId, position: r.position };
    // 대상 없음·비활성(R1): 재료를 비워 noMaterial로 만들고, slug는 ""로 둔다(범례 T7이 링크 대신 텍스트로 보인다).
    if (!e) return { ...base, name: MISSING_NAME[r.kind], slug: "", linkedPaperIds: [], defVector: null };
    const defVector = r.kind === "method" ? methodDef.get(r.entityId) ?? null : r.defModel === model ? r.defVector ?? null : null;
    return { ...base, name: e.name, slug: e.slug, linkedPaperIds: linked.get(key) ?? [], defVector };
  });

  const paperVectors = new Map<string, number[]>();
  for (const r of embRows) if (Array.isArray(r.vector) && r.vector.length > 0) paperVectors.set(r.paperId, r.vector);

  const linkedTotal = new Map<string, number>();
  for (const [key, ids] of linked) linkedTotal.set(key, new Set(ids.filter((pid) => paperVectors.has(pid))).size);

  const out = assignAnchors({ anchors: inputs, paperVectors });
  const stat = new Map(out.anchors.map((a) => [a.id, a]));
  const byPaper = new Map<string, PaperAnchor>();
  for (const [paperId, a] of out.byPaper) {
    const s = a.anchorId ? stat.get(a.anchorId) : undefined;
    byPaper.set(paperId, { anchorId: s?.id ?? null, name: s?.name ?? null, slug: s?.slug ?? null, hue: s?.hue ?? RESIDUAL_HUE, sims: a.sims, residual: a.residual });
  }
  return {
    anchors: out.anchors, byPaper, overlaps: out.overlaps,
    proposals: promotionProposals(out.residualIds, links, inputs, PROPOSAL_LIMIT, { totalPapers: paperVectors.size, linkedTotal }),
    residualCount: out.residualIds.length, paperCount: paperVectors.size,
    assign: out,
  };
}

/** 논문 하나의 앵커. 벡터 없는 논문(R3)이나 모르는 id에는 잔여 기본값(회색·이름 없음)을 준다. 호출자가 고쳐도 번지지 않게 매번 새 객체를 만든다. */
export function paperAnchorOf(view: AnchorsView, paperId: string): PaperAnchor {
  return view.byPaper.get(paperId) ?? { anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true };
}
