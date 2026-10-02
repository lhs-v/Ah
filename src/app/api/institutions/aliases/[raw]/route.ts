/**
 * PATCH /api/institutions/aliases/[raw] — 별칭 재지정(기관 스펙 §6). 얇은 어댑터 — 검증·가드·트랜잭션은 ./logic.ts.
 *
 * **raw는 재디코드하지 않는다**(D9). Next App Router가 동적 세그먼트를 이미 한 겹 디코드해 준다. 저자
 * `[slug]` 페이지(src/app/authors/[slug]/page.tsx:32)는 `decodeURIComponent(slug)`를 한 번 더 거는데,
 * kebab slug에는 `%`가 없어 무해한 항등이다. raw는 원문 소속이라 `%`가 실제로 들어온다 —
 * "50% Institute"는 두 번째 디코드에서 URIError로 500이 된다. 왕복의 정본은 인코드 한 겹
 * (`encodeURIComponent` — 클라는 이 한 겹을 인라인으로 적는다)이고,
 * 디코드는 프레임워크가 한 번만 한다(트립와이어 테스트:
 * tests/api/institution-alias-reassign.test.ts "세 route 어디에도 decodeURIComponent 호출이 없다").
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { reassignAlias } from "./logic";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ raw: string }> }) {
  const { raw } = await ctx.params;
  const body = await req.json().catch(() => null);
  const result = await reassignAlias(db, raw, body);
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}
