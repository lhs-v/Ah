/** PATCH /api/anchors/order {ids} — 순서를 바꾼다. 순서가 곧 색이다(스펙 §3 ▲▼). 200 {ok:true} · 400 형식 · 400 {error:"mismatch"}(현재 집합과 다름). */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { reorderAnchors } from "@/anchors/store";
import { parseAnchorOrder } from "../validate";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request) {
  const ids = parseAnchorOrder(await req.json().catch(() => null));
  if (!ids) return NextResponse.json({ error: "ids는 uuid 배열(중복 없음·최대 6)이어야 합니다" }, { status: 400 });
  const r = await reorderAnchors(db, ids);
  if (!r.ok) return NextResponse.json({ error: r.reason }, { status: 400 });
  return NextResponse.json({ ok: true });
}
