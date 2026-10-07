/**
 * GET /api/spotlight/deck — 다음 **읽을 거리** 덱(스펙 §4 "덱을 다 보여 주면 화면이 다음 덱을 요청한다"). 200 { deck: CardView[] }(판정 R10).
 * 서재 소식 목록(변화 덱)은 회전하지 않으니 미리 받지 않는다 — 홈 요청(loadHomeSpotlight)만 그것을 고른다(10-07 두 덱).
 * 난수는 Math.random — 로더(src/spotlight/load.ts)는 rng를 인자로 받는 순수 경계이고, 라우트가 그 끝에서 실제 난수를 넣는다.
 * 본 카드는 본 횟수 할인(score.seenFactor)으로 밀리므로 연달아 불러도 같은 덱이 반복되지 않는다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadDeck } from "@/spotlight/load";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ deck: await loadDeck(db, new Date(), Math.random) });
}
