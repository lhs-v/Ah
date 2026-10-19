/**
 * 논문 페이지 머리말의 "대화에서" 배지 글자(2026-10-19 MCP 커넥터 포착 스펙 §5 — "대화에서(앱·10-19)"). 순수 — 날짜는 format-time
 * fmtDate(로컬 MM-DD — 화면의 다른 날짜 칸과 같은 규칙), 출처 낱말은 vocab CAPTURE_SURFACE_LABEL 한 벌. 출처를 모르면 날짜만.
 * 2026-10-19 입장 배지(app/display-helpers.ts entryBadge)로 일반화됐다 — 이 함수는 그 대화 포착 갈래의 문구다(날짜는 papers.created_at).
 */
import { fmtDate } from "@/app/format-time";
import { CAPTURE_SURFACE_LABEL, type CaptureSurface } from "./vocab";

export function captureBadgeLabel(c: { surface: CaptureSurface | null; capturedAt: Date }, tz?: string): string {
  const day = fmtDate(c.capturedAt, tz);
  return c.surface ? `대화에서(${CAPTURE_SURFACE_LABEL[c.surface]}·${day})` : `대화에서(${day})`;
}
