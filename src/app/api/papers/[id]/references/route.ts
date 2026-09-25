import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { paperReferencesView } from "@/citations/references-view";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
    return NextResponse.json(await paperReferencesView(db, id));
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
