import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { paperReferencesView } from "@/citations/references-view";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return NextResponse.json(await paperReferencesView(db, id));
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
