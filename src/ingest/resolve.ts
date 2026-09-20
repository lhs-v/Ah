import { findArxivId, guessTitle } from "./firstpage";
import { s2ByArxivId, s2MatchByTitle, type PaperMeta } from "./semantic-scholar";
import { arxivById } from "./arxiv-api";
import type { MetaSource } from "@/db/schema";

type Deps = {
  byId: (arxivId: string) => Promise<PaperMeta | null>;
  byTitle: (title: string) => Promise<PaperMeta | null>;
  /** 사슬 2단(arXiv Atom API). 실물은 defaultDeps가 들고 있다 — **미주입이면 2단을 건너뛴다**
   *  (목을 빠뜨린 테스트가 실 네트워크로 새지 않게. 프로덕션 호출부는 전부 defaultDeps 경유). */
  arxiv?: (arxivId: string) => Promise<PaperMeta | null>;
};

const defaultDeps: Deps = { byId: s2ByArxivId, byTitle: s2MatchByTitle, arxiv: arxivById };

/** 붙은 메타 + **어느 경로로 붙었나**(인박스 여정 §3.2 papers.meta_source).
 *  arxiv_id = 본문에서 뽑은 arXiv ID 직행(무음) / title_match = 제목 검색 첫 결과(사람 확인 대상) /
 *  manual = 사람이 지정한 arXiv ID(확인 불필요 — 사람이 곧 출처다) /
 *  arxiv_api = S2가 모르는 논문의 arXiv 서지(배지만) / pdf_only = 첫 페이지 제목 추정(배지만). */
export type ResolvedMeta = { meta: PaperMeta; source: MetaSource };

/** 사슬 3단 — PDF 첫 페이지에서 추정한 제목 하나뿐인 메타. S2·arXiv 칸은 전부 비어 있고,
 *  arxivId는 (있다면) 주간 fillS2ForFallbackPapers가 나중에 S2를 붙일 유일한 실마리다. */
function pdfOnlyMeta(title: string, arxivId: string | null): PaperMeta {
  return {
    s2Id: null,
    title,
    abstract: null,
    venue: null,
    publicationDate: null,
    arxivId,
    citationCount: null,
    influentialCitationCount: null,
    referenceCount: null,
    fieldsOfStudy: [],
    tldr: null,
    doi: null,
    openAccessPdfUrl: null,
    publicationVenue: null,
    authors: [],
  };
}

/**
 * 메타 해소 **폴백 사슬**(2026-09-20 사용자 결정) — S2에 없는 논문도 사람 개입 없이 서재에 들어온다.
 *   1단 S2: 본문 arXiv ID → 제목 검색 → 힌트(override면 힌트 하나만, 아래 참조)
 *   2단 arXiv Atom API: 후보 ID(본문 ID ∨ 힌트)로 제목·초록·저자·날짜를 가져온다 → source arxiv_api
 *   3단 PDF 추정: guessTitle이 있으면 제목만 붙인다 → source pdf_only
 *   전부 실패(첫 페이지 텍스트 없음) → null → 호출부가 needs_review(복구 카드)로 떨어뜨린다.
 * 2·3단은 사람에게 묻지 않는다 — 화면이 배지 하나로 출처를 밝힐 뿐이다(display-helpers
 * metaSourceBadge). "메타 없이 계속" 같은 버튼은 없다.
 *
 * @param arxivHint 사용자가 수동 지정한 arxivId. 기본 순서에서는 S2 **마지막 폴백**(E-4 needs_review 재개).
 * @param opts.override 여정 §4.B "[다른 논문]" 경로 — 힌트를 **먼저**, 그리고 **그것만** 시도한다.
 *   제목 검색이 엉뚱한 논문을 물어 온 상태에서 사람이 정답 ID를 준 상황이라, 본문 추출·제목 검색을
 *   다시 믿으면 같은 오매칭으로 되돌아간다(리뷰 라운드 1). 그래서 override에서는 S2 1단도 arXiv 2단도
 *   **힌트 ID 하나**만 쓰고, 3단 pdf_only의 arxivId도 사용자가 준 ID를 보존한다 — 종전의 "힌트 실패 →
 *   즉시 null"은 폐지(사용자가 준 ID로 arXiv API를 시도해 보는 것이 사람을 덜 기다리게 한다).
 */
export async function resolveMetadataWithSource(
  firstPageText: string,
  deps: Deps = defaultDeps,
  arxivHint?: string | null,
  opts?: { override?: boolean },
): Promise<ResolvedMeta | null> {
  const hint = arxivHint?.trim() ? arxivHint.trim() : null;
  const hintFirst = Boolean(opts?.override) && hint !== null;
  const bodyId = findArxivId(firstPageText);
  const title = guessTitle(firstPageText);
  // 2·3단이 쓰는 식별자. override면 사람이 준 ID만(본문 ID는 방금 거부당한 값이다).
  const candidateId = hintFirst ? hint : bodyId ?? hint;

  // ── 1단 S2(계량·venue를 주는 유일한 출처라 언제나 먼저) ──────────────────────
  if (hintFirst && hint) {
    const meta = await deps.byId(hint);
    if (meta) return { meta, source: "manual" };
  } else {
    if (bodyId) {
      const meta = await deps.byId(bodyId);
      if (meta) return { meta, source: "arxiv_id" };
    }
    if (title) {
      const meta = await deps.byTitle(title);
      if (meta) return { meta, source: "title_match" };
    }
    // 사용자가 수동 지정한 arxivId(본문 추출 실패 시 재개 경로). hintFirst면 위에서 이미 썼다.
    if (hint) {
      const meta = await deps.byId(hint);
      if (meta) return { meta, source: "manual" };
    }
  }

  // ── 2단 arXiv Atom API(S2 미색인 논문 — 계량·venue 없이 서지만) ───────────────
  // deps.arxiv가 없으면 2단을 건너뛴다(인라인 폴백 금지 — 실물은 defaultDeps가 이미 들고 있고,
  // `?? arxivById`는 목을 빠뜨린 테스트를 실 네트워크·3초 정체로 끌고 가는 유일한 통로였다).
  if (candidateId && deps.arxiv) {
    const meta = await deps.arxiv(candidateId);
    if (meta) return { meta, source: "arxiv_api" };
  }

  // ── 3단 PDF 추정 제목(서지 미확인 — 배지로 표시) ──────────────────────────────
  if (title) return { meta: pdfOnlyMeta(title, candidateId), source: "pdf_only" };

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
