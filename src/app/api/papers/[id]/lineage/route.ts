import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadLineage } from "@/graph/lineage";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  const lineage = await loadLineage(db, id);
  if (!lineage) return NextResponse.json({ error: "논문을 찾을 수 없습니다" }, { status: 404 }); // 미존재 id 일관성(다른 papers API와 동일)
  return NextResponse.json(lineage);
}
