/**
 * POST /api/recommend/[id]/dismiss — 추천 한 편 [관심 없음](2026-10-21 추천 스펙 §4). 미처리 행에만 한 번(action dismissed·acted_at) —
 * 그 후보는 다음 풀 보충에서 dismissed로 빠진다. 되돌리기는 없다(2묶음 후보). 본체는 src/recommend/store.ts dismissRecommendation.
 * 200 `{ ok: true }` · 404 `{ error: "not_found" }`(형식 오류 포함) · 409 `{ error: "already_acted" }`.
 */
import { db } from "@/db/client";
import { dismissRecommendation } from "@/recommend/store";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id);
  if (bad) return bad;
  const r = await dismissRecommendation(db, id, new Date());
  if (r === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (r === "already") return Response.json({ error: "already_acted", message: "이미 처리한 추천입니다" }, { status: 409 });
  return Response.json({ ok: true });
}
