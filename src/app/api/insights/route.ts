import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { generateInsight } from "@/llm/insight";
import { parseInsightBody } from "./validate";

export const dynamic = "force-dynamic";

export { parseInsightBody };

export async function POST(req: Request) {
  const parsed = parseInsightBody(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId, citedId 필요" }, { status: 400 });
  const insight = await generateInsight(db, parsed.citingId, parsed.citedId);
  return NextResponse.json({ insight });
}
