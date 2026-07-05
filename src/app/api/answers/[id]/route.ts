import { db } from "@/db/client";
import { deleteAnswer } from "@/highlights/service";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ok = await deleteAnswer(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
