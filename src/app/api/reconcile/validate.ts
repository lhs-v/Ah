/** POST 바디 검증 — db/client import 없는 순수 파일(테스트 시 연결 방지 관례). */
export function parseReconcileDecision(body: unknown): { citingId: string; citedId: string; approve: boolean } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.citingId !== "string" || typeof b.citedId !== "string" || typeof b.approve !== "boolean") return null;
  if (b.citingId === b.citedId) return null;
  return { citingId: b.citingId, citedId: b.citedId, approve: b.approve };
}
