import { setPrimaryTask, type PrimaryTaskBody } from "./logic";
import { db } from "@/db/client";
import { errorBody } from "@/app/api-error-text";

export const dynamic = "force-dynamic";

/**
 * POST /api/papers/[id]/primary-task  { taskId }
 *   주 태스크 바꾸기(브리프 §4) — 그 논문에 이미 붙은 태스크 하나를 primary로 올린다.
 *   판단·트랜잭션은 ./logic.ts, 여기는 형 변환만(mapStatus 라우트 관례).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const body: PrimaryTaskBody = { taskId: typeof raw?.taskId === "string" ? raw.taskId : undefined };

  const result = await setPrimaryTask(db, id, body);
  if (!result.ok) return Response.json(errorBody(result), { status: result.status });
  return Response.json({ ok: true });
}
