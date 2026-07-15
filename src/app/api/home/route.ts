/**
 * GET /api/home — 관제탑 홈 위젯 데이터 1방(RevisitCard·AreaGrid·SecondaryRow).
 *   ContinueCard·MiniMap은 각각 localStorage(클라)·/api/graph를 쓰므로 여기 없음.
 *   로직은 home-data.ts에 위임(홈 서버 페이지와 공유 — 단일 원천). 이 라우트는 얇은 HTTP 어댑터.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadHomeData } from "@/app/home/home-data";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await loadHomeData(db));
}
