/**
 * 승격 제안(스펙 §2 부산물 · A4) — 순수 함수. "잔여 논문이 가장 많이 걸린 개념·태스크 상위 3"이 곧 다음 앵커 후보다.
 * 이름은 그 엔티티 이름을 그대로 쓴다(A3 — 잔여에 따로 이름을 붙이지 않는다). LLM을 쓰지 않고, 결과는 결정론이다(동률은 이름 → kind → id 순).
 * 링크 집합(paper_methods의 활성 개념·paper_tasks)을 모으는 일은 로더(load.ts)가 한다. 이 파일은 세기만 한다.
 */
import { PROPOSAL_LIMIT, type AnchorKind } from "./vocab";
import type { AnchorInput } from "./assign";

export type EntityLink = { paperId: string; kind: AnchorKind; entityId: string; name: string; slug: string };
export type Proposal = { kind: AnchorKind; entityId: string; name: string; slug: string; residualCount: number };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function promotionProposals(
  residualIds: readonly string[], links: readonly EntityLink[], anchors: readonly AnchorInput[], limit = PROPOSAL_LIMIT,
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
  return [...acc.values()]
    .map(({ p, papers }) => ({ ...p, residualCount: papers.size }))
    .sort((a, b) => b.residualCount - a.residualCount || cmp(a.name, b.name) || cmp(a.kind, b.kind) || cmp(a.entityId, b.entityId))
    .slice(0, limit);
}
