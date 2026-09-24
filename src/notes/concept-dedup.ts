// 개념 제안 dedup 게이트(H-3a·§5f #1·#3b) — Pass B가 isNew=true로 낸 신규 개념이 실은 기존 methods와
// 같은 것이면 기존 링크(isNew=false·기존 slug)로 강등한다. **보수적 결정론 매칭만**: 토큰집합 동일 /
// 한쪽 slug가 다른쪽 prefix / alias 히트. 의미 유사(synonym)는 오병합 위험이라 제외 — 큐레이터(src/curate, 개념 층 사이클
// 2026-09-20)가 임베딩 쌍 비교(코사인 ≥0.86)로 후처리한다(구 "Pass C"는 구현 없이 폐지).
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

const CONNECTIVES = new Set(["to", "vs", "from", "into"]);

/** 후보 P가 기존 E와 토큰집합 동일(순서 무관) OR alias 히트인지. 방향 연결어(to/vs/from/into)가
 * 있으면 순서까지 일치해야(text-to-image ≠ image-to-text — 리뷰 지적 E). */
function exactMatch(pSlug: string, e: ExistingConcept): boolean {
  const pt = tokens(pSlug);
  const hasConn = [...pt].some((t) => CONNECTIVES.has(t));
  for (const c of [e.slug, e.name, ...(e.aliases ?? [])]) {
    const ct = tokens(c);
    const connHere = hasConn || [...ct].some((t) => CONNECTIVES.has(t));
    if (connHere) { if (norm(pSlug) === norm(c)) return true; } // 방향 있으면 순서 일치
    else if (setEq(pt, ct)) return true;
  }
  return false;
}

/** 정규 slug prefix 관계(≥2토큰 접두만 — 단일 일반어 오매칭 방지). 순수 숫자 접미(버전 변형,
 * gated-deltanet-2)는 제외(리뷰 지적 C) — 접미에 알파벳이 있는 약어 확장만 병합. */
function prefixMatch(pSlug: string, e: ExistingConcept): boolean {
  const pn = norm(pSlug), pt = tokens(pSlug);
  for (const c of [e.slug, e.name, ...(e.aliases ?? [])]) {
    const cn = norm(c), ct = tokens(c);
    const [shortN, shortT, longN] = pn.length <= cn.length ? [pn, pt, cn] as const : [cn, ct, pn] as const;
    if (shortT.size >= 2 && longN.startsWith(shortN + "-")) {
      const suffix = longN.slice(shortN.length + 1);
      if (/[a-z]/.test(suffix)) return true; // 순수 숫자 접미(버전)는 병합 안 함
    }
  }
  return false;
}

export function resolveNewConcepts(
  proposals: NoteProposal[],
  existing: ExistingConcept[],
  // prefixFold 기본 true = 개념의 기존 동작 그대로(호출부 무변경). false는 아래 벤치마크판이 쓴다.
  opts: { prefixFold?: boolean } = {},
): NoteProposal[] {
  const prefixFold = opts.prefixFold !== false;
  return proposals.map((p) => {
    if (p.isNew === false) return p; // 이미 기존 링크
    const hit =
      existing.find((e) => exactMatch(p.slug, e)) ??
      (prefixFold ? existing.find((e) => prefixMatch(p.slug, e)) : undefined);
    return hit ? { ...p, isNew: false, slug: hit.slug } : p;
  });
}

/** 벤치마크 카탈로그 해소(벤치마크 엔티티 Task 4 리뷰 반영) — exact(토큰집합·방향 연결어·alias)만 쓰고
 *  **prefix 접기는 끈다**. 개념에서는 접미가 대개 표기 변형이지만(chain-of-thought-cot ← chain-of-thought)
 *  벤치마크에서는 -hard/-verified/-v2/-plus/-mc가 **별개 벤치마크의 이름**이다 — 리뷰 실측 5쌍:
 *  big-bench-hard→big-bench · swe-bench-verified→swe-bench · long-bench-v2→long-bench ·
 *  truthful-qa-mc→truthful-qa · human-eval-plus→human-eval. 접히면 카드조차 없이 조용히 잘못된
 *  자동 링크가 된다. 같은 벤치마크의 진짜 표기 변형(AIME24 ← AIME 2024)은 benchmarks.aliases로
 *  관리한다 — alias 히트는 exactMatch 소속이라 그대로 유지된다. 별도 함수를 새로 쓰지 않고 옵션으로
 *  끄는 이유: exact 규칙(토큰집합·방향 연결어)이 두 벌이 되면 드리프트한다(Task 4의 재사용 판단 유지). */
export function resolveNewBenchmarks(proposals: NoteProposal[], existing: ExistingConcept[]): NoteProposal[] {
  return resolveNewConcepts(proposals, existing, { prefixFold: false });
}
