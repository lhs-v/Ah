import { db } from "@/db/client";
import { listHighlights, createHighlight } from "@/highlights/service";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const rows = await listHighlights(db, id).catch(() => []);
  return Response.json(rows);
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { page?: unknown; position?: unknown; selectedText?: unknown; comment?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (
    typeof body.page !== "number" ||
    typeof body.position !== "object" || body.position === null ||
    typeof body.selectedText !== "string" || !body.selectedText
  ) {
    return Response.json({ error: "page, position, selectedText가 필요합니다" }, { status: 400 });
  }
  try {
    const row = await createHighlight(db, {
      paperId: id,
      page: body.page,
      position: body.position as Record<string, unknown>,
      selectedText: body.selectedText,
      comment: typeof body.comment === "string" && body.comment ? body.comment : undefined,
    });
    return Response.json(row, { status: 201 });
  } catch {
    return Response.json({ error: "저장 실패 (paper가 존재하는지 확인)" }, { status: 404 });
  }
}
