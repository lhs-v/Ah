/**
 * POST /api/spotlight/click { cardId } — 카드를 눌러 가 봤다(스펙 §3 본 횟수 "눌러서 가 봤으면 ×0.2"). 404 = 없는 카드.
 * 화면은 링크 이동과 함께 보낸다(sendBeacon JSON Blob 또는 apiCall) — 결과를 기다리지 않는다(이동이 기록보다 먼저다).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { markClicked } from "@/spotlight/store";
import { CARD_NOT_FOUND, parseCardId, readBody } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseCardId(await readBody(req));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  if (!(await markClicked(db, p.value, new Date()))) return NextResponse.json(CARD_NOT_FOUND, { status: 404 });
  return NextResponse.json({ ok: true });
}
