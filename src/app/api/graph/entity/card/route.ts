import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadEntityCardIdentity } from "@/graph/entity-card";

export const dynamic = "force-dynamic";

/**
 * 지도 `기관·저자로 찾기` 카드의 정체(지도 UX 스펙 §12 · src/graph/entity-card.ts) — GET ?kind=author|institution&slug=…
 * 소개 · (저자) 지금 소속·소속 이력 · (기관) 사람. 저자·기관 페이지와 같은 재료라 카드와 페이지가 같은 말을 한다. kind 오타 400 · 없는 slug 404.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const kind = q.get("kind");
  const slug = q.get("slug") ?? "";
  if (kind !== "author" && kind !== "institution") return NextResponse.json({ error: "kind" }, { status: 400 });
  if (slug === "" || slug.length > 200) return NextResponse.json({ error: "slug" }, { status: 400 });
  const card = await loadEntityCardIdentity(db, kind, slug);
  if (!card) return NextResponse.json({ error: "not_found", message: "없는 기관·저자" }, { status: 404 });
  return NextResponse.json(card);
}
