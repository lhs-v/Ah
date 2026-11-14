import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadStripExtras } from "@/graph/strip-extras";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

/** 별빛 띠(지도 UX §10)의 서재 밖 토대·같은 빛 — 저장된 참고문헌만 센다(S2 호출 없음). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지)
    return NextResponse.json(await loadStripExtras(db, id));
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
