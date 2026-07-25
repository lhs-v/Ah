// E-1: 유사 어휘 후보(순수 함수) — 승인 시점 파편화 판단 재료. concept-dedup.ts의 보수적 결정론 매칭이
// **일부러** 놓치는 "의미 유사"(atrous-algorithm vs dilated-convolution류, 5편 노트 리뷰 지적)를 여기서
// 후보로만 제시해 사람이 승인 시점에 판단하게 한다 — 자동 강등이 아니므로 dedup보다 느슨해도 된다.
// 정규화는 D-1 단일 원천(text-normalize.normalizeForMatch) 재사용 — 새 정규화 금지.
import { normalizeForMatch } from "@/citations/text-normalize";

export type ExistingConcept = { slug: string; name: string; aliases: string[] };
export type SimilarConcept = { slug: string; name: string };

/** slug/name을 정규화 후 비영숫자 경계로 분해한 토큰 집합. */
function tokens(s: string): Set<string> {
  return new Set(normalizeForMatch(s).split(/[^a-z0-9]+/).filter(Boolean));
}

/** Jaccard 유사도(교집합/합집합). 한쪽이 빈 집합이면 0(잡음 방지 — 빈 토큰끼리 1.0이 되는 것 방지). */
function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** slug와 기존 개념(existing) 간 토큰 겹침(Jaccard) 상위 n개를 유사도 내림차순으로 반환한다.
 *  겹치는 토큰이 전혀 없는 항목(score 0)은 잡음이라 제외하고, 동일 slug(자기 자신)도 제외한다.
 *  동점은 existing 배열 순서를 보존(Array.sort는 안정 정렬). 반환은 표시에 필요한 최소 필드만. */
export function similarConcepts(slug: string, existing: ExistingConcept[], n: number): SimilarConcept[] {
  const target = tokens(slug);
  return existing
    .filter((e) => e.slug !== slug)
    .map((e) => ({ slug: e.slug, name: e.name, score: jaccard(target, tokens(e.slug)) }))
    .filter((e) => e.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map(({ slug, name }) => ({ slug, name }));
}
