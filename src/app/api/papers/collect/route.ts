import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { collectPaper, type CollectInput } from "@/ingest/collect";
import { collectRecommended } from "@/recommend/store";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

/**
 * POST /api/papers/collect — [+ 수집](인용 빈틈·그래프·참고문헌 탭·홈 추천 묶음·/recommend · 별빛 띠).
 * 본문 `{ s2Id?, arxivId?, doi?, title?, openAccessPdfUrl?, entryVia?, recommendationId? }`. arXiv·공개 PDF가 없으면 서지만 있는 논문으로 만든다(2026-11-25 —
 * 응답 noPdf · src/ingest/collect.ts). 400 not_collectable은 신원(arXiv·S2 id·DOI)도 공개 PDF 주소도 없을 때뿐이다.
 * entryVia = 입장 경로(gap_collect 기본 · recommend). recommendationId(추천 한 편 — 2026-10-21 추천 스펙 §4)가 있으면 입장 경로는 recommend이고,
 * 논문 생성과 원장 기록(action collected·paper_id)이 한 트랜잭션이다(src/recommend/store.ts collectRecommended).
 */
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
  for (const key of ["s2Id", "arxivId", "doi", "title", "openAccessPdfUrl"] as const) {
    const v = obj[key];
    if (v !== undefined && v !== null && typeof v !== "string") {
      return NextResponse.json({ error: `${key} 필드는 string 또는 null이어야 합니다` }, { status: 400 });
    }
  }
  const entryVia = obj.entryVia;
  if (entryVia !== undefined && entryVia !== null && entryVia !== "gap_collect" && entryVia !== "recommend") {
    return NextResponse.json({ error: "entryVia 필드는 gap_collect 또는 recommend여야 합니다" }, { status: 400 });
  }
  const recommendationId = obj.recommendationId;
  if (recommendationId !== undefined && recommendationId !== null && !isUuid(recommendationId)) {
    return NextResponse.json({ error: "recommendationId 필드는 UUID여야 합니다" }, { status: 400 });
  }

  const input: CollectInput = {
    s2Id: obj.s2Id as string | null | undefined,
    arxivId: obj.arxivId as string | null | undefined,
    doi: obj.doi as string | null | undefined,
    title: obj.title as string | null | undefined,
    openAccessPdfUrl: obj.openAccessPdfUrl as string | null | undefined,
    ...(entryVia === "recommend" ? { entry: { via: "recommend" as const, by: "user" as const } } : {}),
  };

  try {
    const result = typeof recommendationId === "string"
      ? await collectRecommended(db, recommendationId, input, new Date())
      : await collectPaper(db, input);
    if (result.result === "not_collectable") {
      return NextResponse.json(result, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e).slice(0, 500) }, { status: 500 });
  }
}
