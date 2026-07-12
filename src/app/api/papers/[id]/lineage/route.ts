import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadLineage } from "@/graph/lineage";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return NextResponse.json(await loadLineage(db, id));
}
