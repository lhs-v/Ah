import { db } from "@/db/client";
import { updateHighlightComment, updateHighlightColor, deleteHighlight, isHighlightColor } from "@/highlights/service";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  let body: { comment?: unknown; color?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  // 색 변경 요청(카드 팝오버 스와치): color만 담아 보낸다. comment 경로와 분리 — color가
  // 있으면 색만 갱신하고(코멘트 불변) 반환. 4색 enum 밖은 400.
  if (body.color !== undefined) {
    if (!isHighlightColor(body.color)) {
      return Response.json({ error: "color는 yellow|green|pink|blue 중 하나여야 합니다" }, { status: 400 });
    }
    const row = await updateHighlightColor(db, id, body.color).catch(() => null);
    if (!row) return Response.json({ error: "not found" }, { status: 404 });
    return Response.json(row);
  }
  // comment가 본문에 없으면 null(코멘트 삭제)로 처리 — 메모 편집 UI는 { comment: string }을 보낸다.
  const comment = typeof body.comment === "string" ? body.comment : null;
  const row = await updateHighlightComment(db, id, comment).catch(() => null);
  if (!row) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(row);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const ok = await deleteHighlight(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
