/** POST 바디 검증 — db/client import 없는 순수 파일(테스트 시 연결 방지 관례).
 * 결정 2형(07-18 사용자 발각 — B 섹션 거절이 실존 간선을 파괴하던 결함):
 *  신원(A): { approve: boolean } — 승인/거절(거절=연결 영구 억제)
 *  성격(B): { tier: "load"|"nominal" } — 질문이 "하중인가 명목인가"이므로 답도 그 둘.
 * decision: boolean = 신원, 문자열 = 성격 티어. */
export type ReconcileDecisionValue = boolean | "load" | "nominal";
export function parseReconcileDecision(
  body: unknown,
): { citingId: string; citedId: string; decision: ReconcileDecisionValue } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.citingId !== "string" || typeof b.citedId !== "string") return null;
  if (b.citingId === b.citedId) return null;
  if (typeof b.approve === "boolean") return { citingId: b.citingId, citedId: b.citedId, decision: b.approve };
  if (b.tier === "load" || b.tier === "nominal") return { citingId: b.citingId, citedId: b.citedId, decision: b.tier };
  return null;
}

/** 되돌리기 바디 — { citingId, citedId }(판정과 같은 쌍 규칙). */
export function parseReconcileUndo(body: unknown): { citingId: string; citedId: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.citingId !== "string" || typeof b.citedId !== "string") return null;
  if (b.citingId === "" || b.citedId === "" || b.citingId === b.citedId) return null;
  return { citingId: b.citingId, citedId: b.citedId };
}
