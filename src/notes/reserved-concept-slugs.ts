// 개념 slug 예약어 — 순수 모듈(import 0). /concepts/<정적 세그먼트>와 같은 slug의 개념은 그 페이지가 정적 경로에
// 가려진다(Next App Router는 정적 세그먼트를 동적 [slug]보다 먼저 맞춘다 — /concepts/proposals가 첫 예). 개념 slug는 자유
// 문자열(LLM 제안·사람 승인·분리 조각 이름·CWC upstream)이라 생성처에서 막아야 한다.
//
// 막는 방식은 **새 분기가 아니다** — 예약어를 "이미 점유된 slug"로 읽혀 각 생성처의 기존 충돌 갈래를 그대로 태운다:
//   · 자동 승인(auto-approve ③)·사람 승인(note-channels 개념 insertEntity) — insert를 건너뛰어 onConflictDoNothing 0행과
//     같은 자리로 떨어진다(→ 점유자 재조회 → slug_taken 원장 / createFailedError).
//   · 분리 적용(curate/proposals)·CWC 시드·수확(harvest-cwc) — 충돌 사다리 base → base-2 → …가 예약어도 점유로 본다.
// 개명은 slug를 바꾸지 않으므로(name·aliases만) 생성처가 아니다.
// /concepts 아래 정적 폴더가 늘면 여기도 같이 는다 — tests/notes/reserved-concept-slugs.test.ts 트립와이어가 지킨다.
// proposals 화면은 2026-10-05에 지웠지만 예약은 남긴다 — 옛 북마크 /concepts/proposals가 같은 이름의 개념 페이지로 떨어지지 않게.

export const RESERVED_CONCEPT_SLUGS: ReadonlySet<string> = new Set(["proposals"]);

export function isReservedConceptSlug(slug: string): boolean {
  return RESERVED_CONCEPT_SLUGS.has(slug);
}

const NONE: ReadonlySet<string> = new Set();

/** 충돌 사다리 base → base-2 → base-3 …(institutions/slug.ts pickInstitutionSlug 동형) — `taken`(호출자가 넘기는 점유
 *  집합)과 예약어를 둘 다 피한다. 점유 집합이 없는 호출(CWC — upstream slug가 정본이라 DB 대조 없이 예약어만 피한다)은 생략. */
export function pickFreeConceptSlug(base: string, taken: ReadonlySet<string> = NONE): string {
  const free = (s: string) => !taken.has(s) && !isReservedConceptSlug(s);
  if (free(base)) return base;
  for (let n = 2; ; n++) {
    const s = `${base}-${n}`;
    if (free(s)) return s;
  }
}
