/**
 * POST /api/authors/[id]/affiliation — 사람의 지금 소속 판단(저자 스펙 §16.4 · 인박스 저자 흐름의 "지금 소속" 카드).
 *   { action: "source", name, url, quote }  출처 넣기(그 페이지에서 문장을 확인한 뒤에만 적는다 — 못 찾으면 422)
 *   { action: "unknown", undo? }            모름으로 두기(관찰 없음) · undo = 그 표지 걷기
 * 얇은 어댑터 — 검증·확인·트랜잭션은 ./logic.ts. 페이지 받기는 http-check fetchPageText(데몬의 검증기와 같은 관문·타임아웃·UA).
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { fetchPageText } from "@/verify/http-check";
import { leaveAffiliationUnknown, recordAffiliationSource } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; name?: unknown; url?: unknown; quote?: unknown; undo?: unknown } | null;
  if (body?.action === "source") {
    const result = await recordAffiliationSource(db, id, body, { fetchPage: fetchPageText });
    if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
    return NextResponse.json(result);
  }
  if (body?.action === "unknown") {
    const result = await leaveAffiliationUnknown(db, id, { undo: body.undo === true });
    if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
    return NextResponse.json(result);
  }
  return NextResponse.json({ error: "action은 source·unknown만 허용됩니다" }, { status: 400 });
}
