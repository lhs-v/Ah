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
 *
 * 줄 세우기(지도 보기 구조 2026-11-18 §2.2·§4.4 — 빈도가 아니라 특유성): focus가 있으면 같은 종류 안에서 **잔여에 든 비율**(잔여 편수 ÷ 그 엔티티에
 * 링크된 편수) 순이다. 질문 응답 33/87(38%)처럼 여러 앵커에 두루 걸친 범용 태스크가 화자 나누기 30/30(100%) 앞에 서던 것을 바로잡는다
 * (VOSviewer 관련도 · BERTopic c-TF-IDF와 같은 생각). 다만 비율만으로 세우면 1/1·2/2 태스크가 맨 앞에 선다(실측 11-18: 잔여에 걸린 태스크 63개 중
 * 29개가 2편 이하) — 그래서 비율의 **아래 한계**(윌슨 점수 구간 하한, z = 1.96 — 95% 신뢰의 관례값을 빌렸다)로 세운다: 편수가 적어 우연일 수 있는
 * 비율은 그만큼 낮춰 센다(30/30 → 0.89 · 28/31 → 0.75 · 2/2 → 0.34 · 33/87 → 0.29). 같으면 잔여 편수 → 이름 → kind → id.
 */
import { GENERIC_SHARE, PROPOSAL_LIMIT, type AnchorKind } from "./vocab";
import type { AnchorInput } from "./assign";
import { cmpStr } from "@/lib/cmp";

export type EntityLink = { paperId: string; kind: AnchorKind; entityId: string; name: string; slug: string };
/** linkedCount = 그 엔티티에 링크된 논문(벡터 보유) 수 — 화면이 "잔여에 든 논문 30/30편"으로 적는다. focus가 없으면 잔여 편수를 하한으로 쓴다. */
export type Proposal = { kind: AnchorKind; entityId: string; name: string; slug: string; residualCount: number; linkedCount: number };

/** 비율 k/n의 윌슨 점수 구간 하한(z 기본 1.96) — 편수가 적은 비율을 낮춰 센다. n ≤ 0이면 0. */
export function shareFloor(k: number, n: number, z = 1.96): number {
  if (n <= 0) return 0;
  const p = Math.min(1, Math.max(0, k / n));
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}
export type ProposalFocus = { totalPapers: number; linkedTotal: ReadonlyMap<string, number> };


export function promotionProposals(
  residualIds: readonly string[], links: readonly EntityLink[], anchors: readonly AnchorInput[], limit = PROPOSAL_LIMIT,
  focus?: ProposalFocus,
): Proposal[] {
  const residual = new Set(residualIds);
  const taken = new Set(anchors.map((a) => `${a.kind}:${a.entityId}`));
  const acc = new Map<string, { p: Omit<Proposal, "residualCount" | "linkedCount">; papers: Set<string> }>();
  for (const l of links) {
    const key = `${l.kind}:${l.entityId}`;
    if (!residual.has(l.paperId) || taken.has(key)) continue;
    const e = acc.get(key) ?? { p: { kind: l.kind, entityId: l.entityId, name: l.name, slug: l.slug }, papers: new Set<string>() };
    e.papers.add(l.paperId); // 같은 링크가 두 번 와도 논문은 한 번만 센다
    acc.set(key, e);
  }
  const isGeneric = (p: Proposal) => {
    if (!focus || focus.totalPapers <= 0) return false;
    return p.linkedCount / focus.totalPapers >= GENERIC_SHARE;
  };
  const taskRank = (p: Proposal) => (focus && p.kind === "task" ? 0 : 1);
  // focus가 있으면 잔여 비율의 아래 한계(특유성) 순, 없으면 예전 그대로 잔여 편수 순.
  const share = (p: Proposal) => (focus ? shareFloor(p.residualCount, p.linkedCount) : 0);
  return [...acc.values()]
    .map(({ p, papers }) => {
      const residualCount = papers.size;
      const linkedCount = Math.max(residualCount, focus?.linkedTotal.get(`${p.kind}:${p.entityId}`) ?? residualCount);
      return { ...p, residualCount, linkedCount };
    })
    .filter((p) => !isGeneric(p))
    .sort((a, b) => taskRank(a) - taskRank(b) || share(b) - share(a) || b.residualCount - a.residualCount
      || cmpStr(a.name, b.name) || cmpStr(a.kind, b.kind) || cmpStr(a.entityId, b.entityId))
    .slice(0, limit);
}
