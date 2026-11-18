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
 * view.assign(R9)은 assignAnchors 결과 원본이다. 앵커 점검(review.ts — 관리 페이지의 애매한 별)이 이것을 그대로 쓴다(군집 극점 배치는 2026-11-18에 걷었다).
 * top/second가 앵커 인덱스라는 계약(R24)이 여기서 끊기지 않게, 소비처가 sims로 재조립하는 것을 금지한다.
 * anchorRows(선택): 호출자가 같은 요청에서 이미 읽은 listAnchors 행 — 넘기면 다시 읽지 않는다(태스크 상세 — 이월 묶음 e·f).
 */
import { and, eq, inArray } from "drizzle-orm";
import { embeddings, methodEmbeddings, methods, paperMethods, papers, paperTasks, tasks, type AnchorRow } from "@/db/schema";
import { yearOf } from "@/lib/year";
import { anchorReview, type AnchorReview } from "./review";
import type { Db } from "@/db/client";
import { embedModelName } from "@/embeddings/model";
import { assignAnchors, type AnchorInput, type AnchorStat, type AssignOutput, type PaperAssignment } from "./assign";
import { promotionProposals, type EntityLink, type Proposal } from "./proposals";
import { RESIDUAL_HUE } from "./palette";
import { AMBIGUOUS_MARGIN, PROPOSAL_LIMIT, type AnchorKind } from "./vocab";
import { listAnchors } from "./store";

/**
 * 앵커 맞춤(별 카드 한 줄 — 지도 보기 구조 2026-11-18 §4.3·§4.4: 군집 탭을 걷으며 그 보기만의 정보를 카드로 옮겼다).
 *   between = 소속 논문인데 1·2순위 차(margin)가 AMBIGUOUS_MARGIN 미만 — 두 앵커 사이(other = 2순위 앵커 이름).
 *   far = 잔여 논문의 가장 가까운 앵커(top — 재료 있는 앵커가 하나라도 있을 때).
 *   그 밖(분명히 한 앵커에 든 논문 · 벡터 없음 · 재료 있는 앵커 0)은 null. top·second는 앵커 인덱스(R24) — 이름은 out.anchors[인덱스]에서 읽는다(sims로 다시 짜지 않는다).
 */
export type AnchorFit = { kind: "between"; other: string } | { kind: "far"; nearest: string };
export type PaperAnchor = { anchorId: string | null; name: string | null; slug: string | null; hue: string; sims: number[]; residual: boolean; fit: AnchorFit | null };
export type AnchorsView = {
  anchors: AnchorStat[];
  byPaper: Map<string, PaperAnchor>;
  overlaps: AssignOutput["overlaps"];
  proposals: Proposal[];
  residualCount: number;
  paperCount: number;
  /** assignAnchors 결과 원본(R9). anchors는 위 anchors와 같은 배열이다. 앵커 점검(review.ts)이 쓴다. API 응답에는 싣지 않는다. */
  assign: AssignOutput;
  /** assign에 넣은 앵커 입력(position 순 · 재료 포함)과 논문 벡터(현재 모델) — 승격 미리보기(preview.ts)가 재료를 다시 읽지 않게. API 응답에는 싣지 않는다. */
  inputs: AnchorInput[];
  paperVectors: Map<string, number[]>;
};

/** 대상 없는 앵커 행의 자리표시 이름(R1) — 스포트라이트 카드의 앵커 이름(src/spotlight/load.ts)도 범례와 같은 말을 쓴다. */
export const MISSING_NAME = { method: "(삭제된 개념)", task: "(삭제된 태스크)" } as const;

type EntityRef = { kind: AnchorKind; entityId: string };
/** 앵커 입력 조립 재료 — 엔티티 이름·slug(활성만), 링크 논문(키 "kind:entityId"), 개념 정의 임베딩(같은 모델). */
type InputMaterial = { entity: Map<string, { name: string; slug: string }>; linked: Map<string, string[]>; methodDef: Map<string, number[]>; model: string };

/** 엔티티 이름·slug와 개념 정의 임베딩(현재 모델)을 읽는다. 개념은 활성만 — 비활성은 없는 것(R1). 앵커 행·미리보기 후보가 같이 쓴다. */
async function readEntityMaterial(db: Db, refs: readonly EntityRef[], model: string): Promise<Pick<InputMaterial, "entity" | "methodDef">> {
  const methodIds = refs.filter((r) => r.kind === "method").map((r) => r.entityId);
  const taskIds = refs.filter((r) => r.kind === "task").map((r) => r.entityId);
  const methodRows = methodIds.length === 0 ? [] : await db.select({ id: methods.id, name: methods.name, slug: methods.slug })
    .from(methods).where(and(inArray(methods.id, methodIds), eq(methods.status, "active")));
  const taskRows = taskIds.length === 0 ? [] : await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug })
    .from(tasks).where(inArray(tasks.id, taskIds));
  const methodDefs = methodIds.length === 0 ? [] : await db.select({ methodId: methodEmbeddings.methodId, vector: methodEmbeddings.vector })
    .from(methodEmbeddings).where(and(inArray(methodEmbeddings.methodId, methodIds), eq(methodEmbeddings.model, model)));
  return {
    entity: new Map<string, { name: string; slug: string }>([
      ...methodRows.map((r) => [`method:${r.id}`, r] as const),
      ...taskRows.map((r) => [`task:${r.id}`, r] as const),
    ]),
    methodDef: new Map(methodDefs.map((d) => [d.methodId, d.vector])),
  };
}

/** 링크 → "kind:entityId" 별 논문 id 목록. */
function linkedByEntity(links: readonly Pick<EntityLink, "paperId" | "kind" | "entityId">[]): Map<string, string[]> {
  const linked = new Map<string, string[]>();
  for (const l of links) {
    const key = `${l.kind}:${l.entityId}`;
    linked.set(key, [...(linked.get(key) ?? []), l.paperId]);
  }
  return linked;
}

/**
 * 앵커 입력 하나를 조립한다 — 앵커 행(로더)과 미리보기 후보(loadCandidateInput)의 **한 벌**.
 * 정의 벡터: 개념은 method_embeddings(같은 모델), 태스크는 행의 def_vector(def_model이 같을 때만 — 후보는 행이 없어 null).
 */
function assembleInput(
  r: { id: string; kind: AnchorKind; entityId: string; position: number; defVector: number[] | null; defModel: string | null },
  m: InputMaterial,
): AnchorInput {
  const key = `${r.kind}:${r.entityId}`;
  const e = m.entity.get(key);
  const base = { id: r.id, kind: r.kind, entityId: r.entityId, position: r.position };
  // 대상 없음·비활성(R1): 재료를 비워 noMaterial로 만들고, slug는 ""로 둔다(범례 T7이 링크 대신 텍스트로 보인다).
  if (!e) return { ...base, name: MISSING_NAME[r.kind], slug: "", linkedPaperIds: [], defVector: null };
  const defVector = r.kind === "method" ? m.methodDef.get(r.entityId) ?? null : r.defModel === m.model ? r.defVector ?? null : null;
  return { ...base, name: e.name, slug: e.slug, linkedPaperIds: m.linked.get(key) ?? [], defVector };
}

export async function loadPaperAnchors(db: Db, anchorRows?: readonly AnchorRow[]): Promise<AnchorsView> {
  const model = embedModelName();
  const rows = anchorRows ?? await listAnchors(db);

  const [embRows, methodLinks, taskLinks, material] = await Promise.all([
    db.select({ paperId: embeddings.paperId, vector: embeddings.vector }).from(embeddings).where(eq(embeddings.model, model)),
    db.select({ paperId: paperMethods.paperId, entityId: paperMethods.methodId, name: methods.name, slug: methods.slug })
      .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(methods.status, "active")),
    db.select({ paperId: paperTasks.paperId, entityId: paperTasks.taskId, name: tasks.name, slug: tasks.slug })
      .from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)),
    readEntityMaterial(db, rows, model),
  ]);

  const links: EntityLink[] = [
    ...methodLinks.map((l) => ({ ...l, kind: "method" as const })),
    ...taskLinks.map((l) => ({ ...l, kind: "task" as const })),
  ];
  const linked = linkedByEntity(links);
  const inputs: AnchorInput[] = rows.map((r) => assembleInput(r, { ...material, linked, model }));

  const paperVectors = new Map<string, number[]>();
  for (const r of embRows) if (Array.isArray(r.vector) && r.vector.length > 0) paperVectors.set(r.paperId, r.vector);

  const linkedTotal = new Map<string, number>();
  for (const [key, ids] of linked) linkedTotal.set(key, new Set(ids.filter((pid) => paperVectors.has(pid))).size);

  const out = assignAnchors({ anchors: inputs, paperVectors });
  const stat = new Map(out.anchors.map((a) => [a.id, a]));
  const byPaper = new Map<string, PaperAnchor>();
  for (const [paperId, a] of out.byPaper) {
    const s = a.anchorId ? stat.get(a.anchorId) : undefined;
    byPaper.set(paperId, { anchorId: s?.id ?? null, name: s?.name ?? null, slug: s?.slug ?? null, hue: s?.hue ?? RESIDUAL_HUE, sims: a.sims, residual: a.residual, fit: fitOf(a, out.anchors) });
  }
  return {
    anchors: out.anchors, byPaper, overlaps: out.overlaps,
    proposals: promotionProposals(out.residualIds, links, inputs, PROPOSAL_LIMIT, { totalPapers: paperVectors.size, linkedTotal }),
    residualCount: out.residualIds.length, paperCount: paperVectors.size,
    assign: out, inputs, paperVectors,
  };
}

/**
 * 승격 미리보기 후보 하나의 앵커 입력(/anchors 1부) — 조립은 앵커 행과 같은 assembleInput이다. 논문 벡터는 다시 읽지 않는다
 * (호출자가 같은 요청의 view.paperVectors를 넘긴다). 이 후보의 링크(활성 개념·태스크)와 정의 임베딩만 읽는다.
 * id는 "candidate:kind:entityId"(앵커 행 id와 겹치지 않는다), position은 0 — 끝 자리는 previewPromotion이 정한다.
 * 엔티티가 없거나 비활성 개념이면 null(API 404).
 */
export async function loadCandidateInput(db: Db, kind: AnchorKind, entityId: string): Promise<AnchorInput | null> {
  const model = embedModelName();
  const [material, linkRows] = await Promise.all([
    readEntityMaterial(db, [{ kind, entityId }], model),
    kind === "method"
      ? db.select({ paperId: paperMethods.paperId }).from(paperMethods).where(eq(paperMethods.methodId, entityId))
      : db.select({ paperId: paperTasks.paperId }).from(paperTasks).where(eq(paperTasks.taskId, entityId)),
  ]);
  if (!material.entity.has(`${kind}:${entityId}`)) return null;
  const linked = linkedByEntity(linkRows.map((l) => ({ paperId: l.paperId, kind, entityId })));
  return assembleInput(
    { id: `candidate:${kind}:${entityId}`, kind, entityId, position: 0, defVector: null, defModel: null },
    { ...material, linked, model },
  );
}

/** 논문 하나의 앵커. 벡터 없는 논문(R3)이나 모르는 id에는 잔여 기본값(회색·이름 없음)을 준다. 호출자가 고쳐도 번지지 않게 매번 새 객체를 만든다. */
export function paperAnchorOf(view: AnchorsView, paperId: string): PaperAnchor {
  return view.byPaper.get(paperId) ?? { anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true, fit: null };
}

/** 앵커 맞춤(AnchorFit) — 소속 논문은 margin < AMBIGUOUS_MARGIN일 때만 between(2순위가 있어야), 잔여는 가장 가까운 앵커(top)가 있으면 far. */
export function fitOf(a: Pick<PaperAssignment, "top" | "second" | "margin" | "residual">, anchors: readonly Pick<AnchorStat, "name">[]): AnchorFit | null {
  if (a.residual) {
    const nearest = a.top == null ? undefined : anchors[a.top]?.name;
    return nearest ? { kind: "far", nearest } : null;
  }
  if (a.second == null || a.margin >= AMBIGUOUS_MARGIN) return null;
  const other = anchors[a.second]?.name;
  return other ? { kind: "between", other } : null;
}

/**
 * 앵커 관리 페이지(/anchors)의 점검 재료 — 잔여 구성(주 태스크별) · 두 앵커 사이 별(쌍마다). 계산은 review.ts(순수)가 한다.
 * 호출자가 같은 요청의 view(loadPaperAnchors)를 넘긴다(소속을 다시 계산하지 않는다). 지도 범례(GET /api/anchors 기본)는 부르지 않는다 — 목록은 관리 페이지에만.
 */
export async function loadAnchorReview(db: Db, view: Pick<AnchorsView, "assign">): Promise<AnchorReview> {
  const [primaryRows, paperRows] = await Promise.all([
    db.select({ paperId: paperTasks.paperId, slug: tasks.slug, name: tasks.name })
      .from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)).where(eq(paperTasks.isPrimary, true)),
    db.select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate }).from(papers),
  ]);
  return anchorReview({
    assign: view.assign,
    primaryTask: new Map(primaryRows.map((r) => [r.paperId, { slug: r.slug, name: r.name }] as const)),
    papers: new Map(paperRows.map((r) => [r.id, { title: r.title ?? "(제목 없음)", year: yearOf(r.publicationDate) }] as const)),
  });
}
