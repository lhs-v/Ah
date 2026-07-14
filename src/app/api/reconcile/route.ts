import { NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { citations, papers } from "@/db/schema";
import { parseReconcileDecision } from "./validate";
import { decideCitation } from "./decide";

export const dynamic = "force-dynamic";

/** pending(3층 퍼지) 목록 — 인박스가 제목·근거·발췌를 보여준다 (§2.2·§8) */
export async function GET() {
  const rows = await db.select().from(citations).where(eq(citations.status, "pending"));
  const ids = [...new Set(rows.flatMap((r) => [r.citingId, r.citedId]))];
  const titleRows = ids.length
    ? await db.select({ id: papers.id, title: papers.title }).from(papers).where(inArray(papers.id, ids))
    : [];
  const titleOf = new Map(titleRows.map((p) => [p.id, p.title ?? "(제목 미상)"]));
  return NextResponse.json(
    rows.map((r) => ({
      citingId: r.citingId, citedId: r.citedId,
      citingTitle: titleOf.get(r.citingId), citedTitle: titleOf.get(r.citedId),
      signals: r.signals,
    })),
  );
}

export async function POST(req: Request) {
  const parsed = parseReconcileDecision(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId, citedId, approve 필요" }, { status: 400 });
  try {
    const result = await decideCitation(db, parsed.citingId, parsed.citedId, parsed.approve);
    if (result === "not_pending") return NextResponse.json({ error: "pending 상태의 해당 쌍 없음" }, { status: 404 });
    return NextResponse.json({ ok: true, status: result }); // 추출 전 응답 계약 유지({ ok, status })
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
