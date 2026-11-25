/**
 * 서지만 있는 논문(2026-11-25 사용자 결정 "진행해줘" — 포착 스펙 §9 "arXiv에 없는 논문도 서재로") — 공개 PDF를 얻지 못한 논문의 **한 사실**과 그 말.
 *
 * 사실 = papers.no_pdf_reason(까닭) + papers.no_pdf_at(그 까닭을 확인한 때) 한 쌍(0079 — 추가만). 쓰는 곳은 둘뿐이다:
 *   수집 입구 src/ingest/collect.ts collectPaper  arXiv도 공개 PDF 주소도 없는 논문 → no_open_pdf(그 자리에서 — 받아 볼 것이 없다)
 *   인입 fetch_pdf(src/ingest/steps.ts)           공개 PDF 주소가 PDF를 주지 않았다(거절·웹 페이지·마지막 시도까지 응답 없음·없어짐) → blocked · gone
 * 지우는 곳은 하나 — PDF 붙이기(src/ingest/attach-pdf.ts: 사람이 PDF를 올리면 본문이 생긴다). metadata가 S2에서 arXiv ID를 새로 받아
 * arXiv PDF를 받으러 갈 때도 지운다(steps.ts — 그때부터 서지만 있는 논문이 아니다).
 * 읽는 규칙도 하나 — isBibliographyOnly. 여정 단계(src/journey/stage.ts getJourneyStage)가 이것으로 "PDF가 없는데 받을 곳도 없다"를
 * 할 일(repair)에서 뺀다: 카드·대기 수에 들지 않는다. 지도의 서지만 있는 별(속이 빈 옅은 별)·별 카드·논문 페이지·서재 목록이 같은 술어를 읽는다.
 *
 * **순수 상수 모듈, import 0개** — schema.ts가 상대 경로("../papers/no-pdf")로 읽고(drizzle-kit은 `@/` 별칭을 못 푼다 — capture/vocab.ts 전례),
 * "use client" 지도·카드도 값으로 읽는다. 화면 말의 정본은 기관 스펙 §17.1 용어집(서지만 있는 논문 절) — 여기 문자열은 그 표와 같다.
 */

/** 공개 PDF를 얻지 못한 까닭 — no_open_pdf 받을 곳이 없다(arXiv에 없고 공개 PDF 주소도 없다) · blocked 주소는 있는데 그 사이트가 자동 내려받기에
 *  PDF를 주지 않았다(401·403·그 밖의 거절 4xx·PDF 대신 웹 페이지 · 잠깐의 실패가 큐의 마지막 시도까지 이어짐) · gone 주소에 파일이 없다(404·410).
 *  잠깐의 실패(시간 초과·5xx·408·429·망)는 먼저 인입 재시도가 맡는다(src/ingest/queue.ts) — 마지막 시도에서도 실패하면 blocked(steps.ts fetch_pdf).
 *  텍스트 enum이라 값 추가에 DDL이 없다. */
export const NO_PDF_REASONS = ["no_open_pdf", "blocked", "gone"] as const;
export type NoPdfReason = (typeof NO_PDF_REASONS)[number];

export function isNoPdfReason(x: unknown): x is NoPdfReason {
  return typeof x === "string" && (NO_PDF_REASONS as readonly string[]).includes(x);
}

/**
 * 서지만 있는 논문인가 — PDF가 없고(pdf_path null) 공개 PDF를 얻지 못한 까닭이 적혀 있다. **한 술어**: 여정 단계·지도·카드·논문 페이지·서재 목록이
 * 이것만 읽는다(규칙을 화면마다 다시 적지 않는다). PDF를 붙이면 둘 다 바뀌어 저절로 거짓이 된다.
 */
export function isBibliographyOnly(p: { pdfPath: string | null; noPdfReason: string | null }): boolean {
  return p.pdfPath == null && p.noPdfReason != null;
}

// ── 화면 말(기관 스펙 §17.1 용어집 "서지만 있는 논문" 절이 정본) ─────────────────────────────────────────────

/** 상태의 이름 — 논문 페이지 알림 머리·서재 목록 표지·별 카드 줄·서재 소식·관측 일지. */
export const BIBLIO_ONLY = "서지만 있는 논문";

/** 까닭 한 마디 — 무엇이 없고 왜 없는가(내부 말 "S2·HTTP 403"을 쓰지 않는다 — 용어집 규칙 3). */
export const NO_PDF_REASON_TEXT: Record<NoPdfReason, string> = {
  no_open_pdf: "공개 PDF 없음 — arXiv에 없고 공개된 PDF 주소도 알려지지 않음",
  blocked: "공개 PDF를 받지 못함 — 사이트가 자동 내려받기에 PDF를 주지 않음",
  gone: "공개 PDF를 받지 못함 — 알려진 주소에 파일이 없음",
};

/** 까닭 + 확인한 날 — `공개 PDF를 받지 못함 — 사이트가 자동 내려받기에 PDF를 주지 않음(2026년 11월 25일 확인)`. 날은 서버가 그린 한국어 날(fmtDayKo)을 받는다
 *  (이 모듈은 import 0 — 날짜 꼴은 호출측의 한 벌). 날을 모르면 까닭만. */
export function noPdfReasonLine(reason: NoPdfReason, day: string | null): string {
  return day ? `${NO_PDF_REASON_TEXT[reason]}(${day} 확인)` : NO_PDF_REASON_TEXT[reason];
}

/** 논문 페이지 알림 머리 한 줄. */
export const BIBLIO_ONLY_HEAD = "서지만 있는 논문 — 본문(PDF)이 없습니다";
/** 올리면 무엇이 바뀌나(알림 끝·별 카드 링크 title). */
export const PDF_UPLOAD_HINT = "PDF를 올리면 본문을 읽고 정리 노트를 만듭니다.";
/** 공개 PDF 주소가 있었던 까닭(blocked·gone)의 링크 — 사람이 브라우저로 열면 받히는 일이 많다(자동 내려받기만 막힌다). host = 주소의 호스트. */
export const openPdfLinkText = (host: string): string => `공개 PDF 주소 열기(${host}) ↗`;
/** 그 링크 옆 한 마디 — 사람이 받은 PDF를 여기 올리면 된다. */
export const OPEN_PDF_LINK_NOTE = "브라우저에서 받은 PDF를 아래에 올리면 됩니다.";
/** 정리 노트 칸의 빈 상태 — 본문이 없어 노트를 만들지 않았다(노트 잡을 기다리는 것이 아니다). */
export const BIBLIO_ONLY_NOTE_EMPTY = "정리 노트 없음 — 본문(PDF)이 없어 만들지 않았습니다. PDF를 올리면 만듭니다.";
/** 별 카드의 링크 — 논문 페이지의 PDF 올리기로. */
export const CARD_UPLOAD_LINK = "PDF 올리기 →";
/** 지도 범례 줄(계보·출처 모두). */
export const BIBLIO_ONLY_LEGEND = "속이 빈 옅은 별 = 서지만 있는 논문(본문 PDF 없음)";

/** [+ 수집]의 서지만 갈래 — arXiv에도 공개 PDF에도 없는 후보(collectPaper가 서지만 있는 논문으로 만든다). */
export const COLLECT_BIBLIO_LABEL = "+ 서지만 수집";
export const COLLECT_BIBLIO_TITLE = "arXiv에도 공개 PDF에도 없어 본문(PDF) 없이 서지만 들입니다 — PDF는 논문 페이지에서 올릴 수 있습니다";
