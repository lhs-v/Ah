/**
 * 대화 포착 어휘(2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §3·§4-5) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 원장(paper_captures)의 TS enum(schema.ts)·MCP 도구 입력 스키마(app/api/mcp)·논문 페이지 배지·인박스 카드가
 * 같은 값을 봐야 한다. schema.ts가 상대 경로("../capture/vocab")로 읽으므로 import 0이다(drizzle-kit은 `@/` 별칭을 못 푼다 —
 * src/anchors/vocab.ts·src/spotlight/kinds.ts 전례). "use client" 카드도 이 모듈을 값으로 읽는다.
 */

/** ref가 무엇으로 풀렸나 — arxiv(arXiv ID/URL 또는 S2가 준 arXiv ID) · doi · title · none(못 풀림 = unresolved). */
export const CAPTURE_RESOLVED_BY = ["arxiv", "doi", "title", "none"] as const;
export type CaptureResolvedBy = (typeof CAPTURE_RESOLVED_BY)[number];

/** 대화가 일어난 곳(스펙 §3 context.surface) — Claude 데스크톱 앱 · Claude Code · claude.ai 웹. */
export const CAPTURE_SURFACES = ["app", "code", "web"] as const;
export type CaptureSurface = (typeof CAPTURE_SURFACES)[number];

/** 화면 낱말(논문 페이지 배지 "대화에서(앱·10-19)" · 인박스 카드 근거 줄). */
export const CAPTURE_SURFACE_LABEL: Record<CaptureSurface, string> = { app: "앱", code: "Code", web: "웹" };

export function isCaptureSurface(x: unknown): x is CaptureSurface {
  return typeof x === "string" && (CAPTURE_SURFACES as readonly string[]).includes(x);
}

/**
 * S2가 ref를 알아봤는데 arXiv 판이 없던 논문의 서지(2026-11-24 — 원장 칸 paper_captures.s2_record, 0078). 서재는 arXiv 논문만 들이므로(스펙 §8
 * 비arXiv 인입 이월) 이 ref는 카드가 아니라 기록이다 — 인박스 수집 복구의 회색 목록 "서재 밖 논문"·관측 일지·MCP 응답이 이 값을 읽는다.
 * 값은 S2 응답 그대로(연도는 S2 year, 없으면 publicationDate 앞 넷 · 출처는 venue 문자열 · openPdfUrl은 공개 PDF가 있을 때만).
 */
export type CaptureS2Record = {
  s2Id: string; title: string; year: number | null; venue: string | null; doi: string | null; openPdfUrl: string | null;
};
