import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";

export const dynamic = "force-dynamic";

/** 그래프 데이터 JSON — 웹 클라이언트와 미래 모바일 앱이 같은 API를 소비 (스펙 §10). */
export async function GET() {
  return NextResponse.json(await loadGraph2(db));
}
