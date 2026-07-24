// 개념 제안 dedup 게이트(H-3a·§5f #1·#3b) — Pass B가 isNew=true로 낸 신규 개념이 실은 기존 methods와
// 같은 것이면 기존 링크(isNew=false·기존 slug)로 강등한다. **보수적 결정론 매칭만**: 토큰집합 동일 /
// 한쪽 slug가 다른쪽 prefix / alias 히트. 의미 유사(synonym)는 오병합 위험이라 제외(Pass C·임베딩이 후처리).
import type { NoteProposal } from "./types";

type ExistingConcept = { slug: string; name: string; aliases: string[] };

/** slug/name을 소문자·비영숫자 분해 토큰 집합으로. */
function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}
function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
function setEq(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((t) => b.has(t));
}

/** 후보 P가 기존 E와 동일 개념인지(보수적): 토큰집합 동일 OR 정규 slug prefix 관계(≥2토큰 접두만) OR alias 정규 히트. */
function sameConcept(pSlug: string, e: ExistingConcept): boolean {
  const pt = tokens(pSlug);
  const pn = norm(pSlug);
  for (const c of [e.slug, e.name, ...(e.aliases ?? [])]) {
    const ct = tokens(c);
    if (setEq(pt, ct)) return true;
    const cn = norm(c);
    // prefix 확장(X vs X-<접미 약어>): 접두측 ≥2 토큰만 — 단일 일반어(attention·lora)가 더 긴
    // 무관 slug에 오매칭되는 것 방지(리뷰 지적). 경계는 '-'.
    const [shortN, shortT, longN] = pn.length <= cn.length ? [pn, pt, cn] as const : [cn, ct, pn] as const;
    if (shortT.size >= 2 && longN.startsWith(shortN + "-")) return true;
  }
  return false;
}

export function resolveNewConcepts(proposals: NoteProposal[], existing: ExistingConcept[]): NoteProposal[] {
  return proposals.map((p) => {
    if (p.isNew === false) return p; // 이미 기존 링크
    const hit = existing.find((e) => sameConcept(p.slug, e));
    return hit ? { ...p, isNew: false, slug: hit.slug } : p;
  });
}
