/**
 * POST /api/spotlight/feedback { cardId, action } — 카드 ⋯ 메뉴(스펙 §5 끝) + /spotlight의 조절·숨김·복구.
 *   less·more  — 그 카드의 **종류**에 조절 배수를 누적(store.bumpPref — 0.25~2.0 clamp). 응답 = 새 배수.
 *   dismiss    — 이 카드 그만 보기(active → dismissed — 잡의 upsert·만료가 건드리지 않는다).
 *   restore    — 숨긴 카드만 되살린다(dismissed → active, R16).
 * 상태 전이는 store.setCardStatus가 정한다(숨기기는 active에서만, 되살리기는 dismissed에서만 — 만료 카드를 되살리면 원천
 * 사실이 사라진 일이 홈에 다시 뜨고, 만료 카드를 숨기면 expireMissing이 영영 닫지 못한다). 전이가 없으면 아무것도 바꾸지
 * 않고 지금 상태를 돌려준다(두 번 눌러도 같은 결과). 404 = 없는 카드.
 * content-type이 application/json이 아니면 400(shared.ts requireJson — 다른 사이트의 no-cors 요청 방어).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { bumpPref, getCard, setCardStatus } from "@/spotlight/store";
import { CARD_NOT_FOUND, parseFeedback, readBody } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseFeedback(await readBody(req, { requireJson: true }));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  const card = await getCard(db, p.value.cardId);
  if (!card) return NextResponse.json(CARD_NOT_FOUND, { status: 404 });
  const { action } = p.value;
  if (action === "less" || action === "more") {
    return NextResponse.json({ ok: true, multiplier: await bumpPref(db, card.kind, action) });
  }
  const target = action === "dismiss" ? "dismissed" : "active";
  const changed = await setCardStatus(db, card.id, target);
  return NextResponse.json({ ok: true, status: changed ? target : card.status });
}
