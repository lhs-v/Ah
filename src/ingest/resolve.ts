import { findArxivId, guessTitle } from "./firstpage";
import { s2ByArxivId, s2MatchByTitle, type PaperMeta } from "./semantic-scholar";
import type { MetaSource } from "@/db/schema";

type Deps = {
  byId: (arxivId: string) => Promise<PaperMeta | null>;
  byTitle: (title: string) => Promise<PaperMeta | null>;
};

const defaultDeps: Deps = { byId: s2ByArxivId, byTitle: s2MatchByTitle };

/** 붙은 메타 + **어느 경로로 붙었나**(인박스 여정 §3.2 papers.meta_source).
 *  arxiv_id = 본문에서 뽑은 arXiv ID 직행(무음) / title_match = 제목 검색 첫 결과(사람 확인 대상) /
 *  manual = 사람이 지정한 arXiv ID(확인 불필요 — 사람이 곧 출처다). */
export type ResolvedMeta = { meta: PaperMeta; source: MetaSource };

/**
 * @param arxivHint 사용자가 수동 지정한 arxivId. 기본 순서에서는 **마지막 폴백**(E-4 needs_review 재개).
 * @param opts.override 여정 §4.B "[다른 논문]" 경로 — 힌트를 **먼저** 시도한다. 제목 검색이 엉뚱한
 *   논문을 물어 온 상태에서 사람이 정답 ID를 준 상황이라, 본문 추출을 다시 믿으면 같은 오매칭으로
 *   되돌아간다. **힌트가 실패하면 그 자리에서 null**(평상 순서로 내려가지 않는다) — 내려가면
 *   guessTitle이 사용자가 방금 거부한 바로 그 오매칭을 다시 물어 올 수 있어, 사용자 입력을
 *   무시하고 같은 확인 카드를 되풀이하게 된다(리뷰 라운드 1). 실패는 스텝을 needs_review로 떨구고
 *   호출부가 이미 저장해 둔 arxivId·래치(manual∧null)는 그대로 남아 복구 카드에서 재시도할 수 있다.
 */
export async function resolveMetadataWithSource(
  firstPageText: string,
  deps: Deps = defaultDeps,
  arxivHint?: string | null,
  opts?: { override?: boolean },
): Promise<ResolvedMeta | null> {
  const hint = arxivHint?.trim() ? arxivHint.trim() : null;
  const hintFirst = Boolean(opts?.override) && hint !== null;

  if (hintFirst && hint) {
    const meta = await deps.byId(hint);
    if (meta) return { meta, source: "manual" };
    // 사용자가 지정한 논문을 못 찾았다 — 평상 순서로 내려가지 않는다(위 doc 참조).
    return null;
  }

  const arxivId = findArxivId(firstPageText);
  if (arxivId) {
    const meta = await deps.byId(arxivId);
    if (meta) return { meta, source: "arxiv_id" };
  }

  const title = guessTitle(firstPageText);
  if (title) {
    const meta = await deps.byTitle(title);
    if (meta) return { meta, source: "title_match" };
  }

  // 폴백: 사용자가 수동 지정한 arxivId(본문 추출 실패 시 재개 경로). hintFirst면 위에서 이미 썼다.
  if (hint && !hintFirst) {
    const meta = await deps.byId(hint);
    if (meta) return { meta, source: "manual" };
  }

  return null;
}

/** 경로가 필요 없는 호출부를 위한 래퍼 — 시그니처·동작 불변(tests/ingest/resolve.test.ts 핀 6건). */
export async function resolveMetadata(
  firstPageText: string,
  deps: Deps = defaultDeps,
  arxivHint?: string | null,
): Promise<PaperMeta | null> {
  return (await resolveMetadataWithSource(firstPageText, deps, arxivHint))?.meta ?? null;
}
