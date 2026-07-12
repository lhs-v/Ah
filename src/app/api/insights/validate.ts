/** POST 바디 검증 — citingId·citedId 둘 다 문자열이어야 하고 서로 달라야 한다. 테스트용 export. */
export function parseInsightBody(body: unknown): { citingId: string; citedId: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.citingId !== "string" || typeof b.citedId !== "string") return null;
  if (!b.citingId || !b.citedId) return null; // 빈 문자열 거부
  if (b.citingId === b.citedId) return null;
  return { citingId: b.citingId, citedId: b.citedId };
}
