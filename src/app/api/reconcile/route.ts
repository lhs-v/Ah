import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { citations, papers } from "@/db/schema";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { parseReconcileDecision } from "./validate";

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
    const [updated] = await db
      .update(citations)
      .set({ status: parsed.approve ? "approved" : "rejected", decidedAt: new Date() })
      .where(and(eq(citations.citingId, parsed.citingId), eq(citations.citedId, parsed.citedId), eq(citations.status, "pending")))
      .returning();
    if (!updated) return NextResponse.json({ error: "pending 상태의 해당 쌍 없음" }, { status: 404 });
    await rebuildEdgesForPaper(db, parsed.citingId); // 승인 즉시 지도 반영 (거절도 엣지 제거 반영)
    return NextResponse.json({ ok: true, status: updated.status });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
