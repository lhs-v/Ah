/**
 * POST /api/authors/[id]/identity-revert { revisionId } — 원장 행 단위 되돌리기(저자 스펙 §5.3).
 * 얇은 어댑터 — 술어·복원·트랜잭션은 ./logic.ts.
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { revertIdentityRevision } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { revisionId?: unknown } | null;
  const result = await revertIdentityRevision(db, id, body?.revisionId);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}
