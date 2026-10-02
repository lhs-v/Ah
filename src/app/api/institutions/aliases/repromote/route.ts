/**
 * POST /api/institutions/aliases/repromote { raws: string[] } — 승격 재시도(기관 스펙 §6). 얇은 어댑터.
 *
 * 경로 주의: 정적 세그먼트 `repromote`가 형제 동적 세그먼트 `[raw]`보다 우선한다(Next 라우팅 규칙) —
 * 따라서 문자열이 정확히 "repromote"인 별칭은 PATCH 경로로 닿을 수 없다. 소속 원문에 그런 값은 없고
 * (§2 실측), 있더라도 이 API는 body로 raw를 받으므로 재시도 경로는 막히지 않는다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { repromoteAliases } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { raws?: unknown } | null;
  const result = await repromoteAliases(db, body?.raws);
  if (!result.ok) {
    const payload = "missing" in result ? { error: result.error, message: result.message, missing: result.missing } : { error: result.error };
    return NextResponse.json(payload, { status: result.status });
  }
  return NextResponse.json(result);
}
