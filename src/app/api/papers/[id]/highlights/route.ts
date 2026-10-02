import { db } from "@/db/client";
import { listHighlights, createHighlight, isHighlightColor } from "@/highlights/service";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const rows = await listHighlights(db, id).catch(() => []);
  return Response.json(rows);
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  let body: { page?: unknown; position?: unknown; selectedText?: unknown; color?: unknown; comment?: unknown };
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
      // 4색 enum 밖(또는 미지정)은 service가 yellow로 흡수.
      color: isHighlightColor(body.color) ? body.color : undefined,
      comment: typeof body.comment === "string" && body.comment ? body.comment : undefined,
    });
    return Response.json(row, { status: 201 });
  } catch {
    return Response.json({ error: "not_found", message: "저장 실패 (논문이 존재하는지 확인)" }, { status: 404 }); // 오류 계약(감사 B6)
  }
}
