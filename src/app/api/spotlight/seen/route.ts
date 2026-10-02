/**
 * POST /api/spotlight/seen { cardIds } — 노출 기록(스펙 §4 "노출 기록"). 화면이 탭 보임으로 2초 이상 뜬 카드를 모아 보낸다.
 * 없는 카드는 404가 아니라 세지 않는다(R16): 덱을 받은 뒤 잡이 그 카드를 정리하는 것은 정상 경합이고, 묶음 안의 한 장
 * 때문에 나머지 노출을 잃을 이유가 없다. updated = 실제로 센 장수.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { markSeen } from "@/spotlight/store";
import { parseSeen, readBody } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseSeen(await readBody(req));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  return NextResponse.json({ updated: await markSeen(db, p.value, new Date()) });
}
