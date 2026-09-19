import { triagePaper, type TriageBody } from "./logic";
import { db } from "@/db/client";

/**
 * POST /api/papers/[id]/triage  { primaryTaskId?, candidateTaskId?, whyNote?, skip? }
 *   분류 카드 확인(스펙 §4.C·§10) — primary 갱신 또는 후보 승인 + 확인 시각·왜 보는가 + 지도 입장.
 *   [건너뛰기]는 { skip: true }. 판단·트랜잭션은 ./logic.ts, 여기는 형 변환만(mapStatus 라우트 관례).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const body: TriageBody = {
    primaryTaskId: typeof raw?.primaryTaskId === "string" ? raw.primaryTaskId : undefined,
    candidateTaskId: typeof raw?.candidateTaskId === "string" ? raw.candidateTaskId : undefined,
    whyNote: typeof raw?.whyNote === "string" ? raw.whyNote : undefined,
    skip: raw?.skip === true,
  };

  const result = await triagePaper(db, id, body);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
