import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadPaperCardIdentity } from "@/papers/card-identity";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

/** 지도 논문 카드의 정체 — 요약 · 저자 · 기관(지도 UX 스펙 §15 · src/papers/card-identity.ts). 별을 고를 때 계보와 함께 한 번 읽는다. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(계보 라우트와 같은 계약)
  const identity = await loadPaperCardIdentity(db, id);
  if (!identity) return NextResponse.json({ error: "not_found", message: "논문 없음" }, { status: 404 });
  return NextResponse.json(identity);
}
