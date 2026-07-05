import { db } from "@/db/client";
import { updateHighlightComment, deleteHighlight } from "@/highlights/service";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { comment?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  // comment가 본문에 없으면 null(코멘트 삭제)로 처리 — Task 7 UI는 항상 { comment: string }을 보낸다
  const comment = typeof body.comment === "string" ? body.comment : null;
  const row = await updateHighlightComment(db, id, comment).catch(() => null);
  if (!row) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(row);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ok = await deleteHighlight(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
