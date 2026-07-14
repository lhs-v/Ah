import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { collectPaper, type CollectInput } from "@/ingest/collect";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "유효하지 않은 JSON" }, { status: 400 });
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "객체 바디가 필요합니다" }, { status: 400 });
  }

  const obj = body as Record<string, unknown>;
  // 각 필드는 string | null | undefined만 허용
  for (const key of ["s2Id", "arxivId", "title", "openAccessPdfUrl"] as const) {
    const v = obj[key];
    if (v !== undefined && v !== null && typeof v !== "string") {
      return NextResponse.json({ error: `${key} 필드는 string 또는 null이어야 합니다` }, { status: 400 });
    }
  }

  const input: CollectInput = {
    s2Id: obj.s2Id as string | null | undefined,
    arxivId: obj.arxivId as string | null | undefined,
    title: obj.title as string | null | undefined,
    openAccessPdfUrl: obj.openAccessPdfUrl as string | null | undefined,
  };

  try {
    const result = await collectPaper(db, input);
    if (result.result === "not_collectable") {
      return NextResponse.json(result, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
