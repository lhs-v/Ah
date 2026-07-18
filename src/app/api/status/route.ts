import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadStatusData } from "@/ops/status-data";

export const dynamic = "force-dynamic";

/** §10 상태 데이터 — 서버 페이지와 동일 원천. 수동 실행 후 클라가 갱신 재조회. */
export async function GET() {
  const data = await loadStatusData(db);
  return NextResponse.json(data);
}
