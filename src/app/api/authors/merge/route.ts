/**
 * POST /api/authors/merge — 같은 사람일 수 있는 두 저자에 대한 사람의 판단(저자 스펙 §17.4 · 인박스 저자 흐름 셋째 카드).
 * 얇은 어댑터 — 형식 검사·문구는 ./logic.ts, 쓰기는 src/authors/merge.ts.
 */
import { NextResponse } from "next/server";
import { errorBody } from "@/app/api-error-text";
import { db } from "@/db/client";
import { handleAuthorMerge } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const result = await handleAuthorMerge(db, body);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}
