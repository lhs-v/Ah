import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { decideProposal } from "@/milestones/decide";

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const body = (await req.json().catch(() => null)) as { decision?: string } | null;
  if (body?.decision !== "approve" && body?.decision !== "reject") {
    return NextResponse.json({ error: "decision은 approve|reject" }, { status: 400 });
  }
  try {
    await decideProposal(db, id, body.decision === "approve" ? "approved" : "rejected");
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: msg.includes("없음") ? 404 : 409 });
  }
}
