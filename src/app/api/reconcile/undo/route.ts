import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { parseReconcileUndo } from "../validate";
import { undoCitationDecision } from "@/citations/decide";

export const dynamic = "force-dynamic";

/** 인용 판정 되돌리기(2026-10-04 인박스 스펙 §2 citation 행) — signals.prev로 판정 전 상태(pending|auto)로. 사람 판정과 LLM 판정
 *  (verify.citation — 되돌리면 identityLlm.overruled가 서 사람 대기로)을 같은 길로 되돌린다. 로직은 src/citations/decide.ts. */
export async function POST(req: Request) {
  const parsed = parseReconcileUndo(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId·citedId 필요" }, { status: 400 });
  try {
    const result = await undoCitationDecision(db, parsed.citingId, parsed.citedId);
    if (result === "not_found") return NextResponse.json({ error: "not_found", message: "되돌릴 판정이 없음" }, { status: 404 });
    return NextResponse.json({ ok: true, status: result });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
