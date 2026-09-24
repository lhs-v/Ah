/** DELETE /api/anchors/[id] — 앵커를 내린다(뒤 position 당김은 저장소가 한다). 204를 돌려주고, 없거나 uuid 형식 밖이면 404다(자원이 없다). */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { removeAnchor } from "@/anchors/store";
import { isUuid } from "../validate";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id) || !(await removeAnchor(db, id))) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
