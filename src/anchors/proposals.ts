/**
 * 승격 제안(스펙 §2 부산물 · A4) — 순수 함수. "잔여 논문이 가장 많이 걸린 개념·태스크 상위 3"이 곧 다음 앵커 후보다.
 * 이름은 그 엔티티 이름을 그대로 쓴다(A3 — 잔여에 따로 이름을 붙이지 않는다). LLM을 쓰지 않고, 결과는 결정론이다(동률은 이름 → kind → id 순).
 * 링크 집합(paper_methods의 활성 개념·paper_tasks)을 모으는 일은 로더(load.ts)가 한다. 이 파일은 세기만 한다.
 *
 * focus 입력(09-24 보정): 링크 편수 상위는 Transformer·Softmax 같은 범용 개념이라 축으로 쓸 수 없었다. 그래서 로더가
 * 전체 편수(totalPapers)와 엔티티별 총 링크 편수(linkedTotal, 키 "kind:entityId")를 넘기면
 * ① 전체의 GENERIC_SHARE 이상에 링크된 엔티티를 빼고 ② 태스크를 개념보다 먼저 세운다(태스크가 "무엇을 푸나"라 축에 가깝다).
 * focus가 없으면 예전 규칙(잔여 편수 순) 그대로다 — 옵션 인자라 기존 호출·테스트가 깨지지 않는다.
 * linkedTotal에 없는 엔티티는 잔여 편수를 하한으로 쓴다. totalPapers가 0이면 비율을 못 재므로 빼지 않는다.
 */
import { GENERIC_SHARE, PROPOSAL_LIMIT, type AnchorKind } from "./vocab";
import type { AnchorInput } from "./assign";

export type EntityLink = { paperId: string; kind: AnchorKind; entityId: string; name: string; slug: string };
export type Proposal = { kind: AnchorKind; entityId: string; name: string; slug: string; residualCount: number };
export type ProposalFocus = { totalPapers: number; linkedTotal: ReadonlyMap<string, number> };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function promotionProposals(
  residualIds: readonly string[], links: readonly EntityLink[], anchors: readonly AnchorInput[], limit = PROPOSAL_LIMIT,
  focus?: ProposalFocus,
): Proposal[] {
  const residual = new Set(residualIds);
  const taken = new Set(anchors.map((a) => `${a.kind}:${a.entityId}`));
  const acc = new Map<string, { p: Omit<Proposal, "residualCount">; papers: Set<string> }>();
  for (const l of links) {
    const key = `${l.kind}:${l.entityId}`;
    if (!residual.has(l.paperId) || taken.has(key)) continue;
    const e = acc.get(key) ?? { p: { kind: l.kind, entityId: l.entityId, name: l.name, slug: l.slug }, papers: new Set<string>() };
    e.papers.add(l.paperId); // 같은 링크가 두 번 와도 논문은 한 번만 센다
    acc.set(key, e);
  }
  const isGeneric = (p: Proposal) => {
    if (!focus || focus.totalPapers <= 0) return false;
    const total = focus.linkedTotal.get(`${p.kind}:${p.entityId}`) ?? p.residualCount;
    return total / focus.totalPapers >= GENERIC_SHARE;
  };
  const taskRank = (p: Proposal) => (focus && p.kind === "task" ? 0 : 1);
  return [...acc.values()]
    .map(({ p, papers }) => ({ ...p, residualCount: papers.size }))
    .filter((p) => !isGeneric(p))
    .sort((a, b) => taskRank(a) - taskRank(b) || b.residualCount - a.residualCount || cmp(a.name, b.name) || cmp(a.kind, b.kind) || cmp(a.entityId, b.entityId))
    .slice(0, limit);
}
