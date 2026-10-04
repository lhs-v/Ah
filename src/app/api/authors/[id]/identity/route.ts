/**
 * POST /api/authors/[id]/identity — 사람의 정체성 판정(저자 스펙 §5.3 · 2026-10-04 인박스 스펙 §2 author 행).
 *   { action: "setS2", s2AuthorId }  수동 S2 id 지정(다른 프로필)
 *   { action: "confirm" }            모호 판정 저자의 지금 S2 프로필이 맞다(확정)
 * 얇은 어댑터 — 검증·트랜잭션은 ./logic.ts. 행 병합·분할은 §5.2 이월(어휘가 늘면 여기 분기와 logic이 같이 는다).
 *
 * deps.s2AuthorExists = 항상 true — **웹 서버는 S2를 호출하지 않는다**(스펙 §7 (iii)·§3 R-d s2Gate 프로세스
 * 싱글턴 — 코디네이터 결정: §7이 §5.3 (i)에 우선). 사전 확인은 (ii) 점유만 적용하고, 오입력 id는 다음 authors 잡
 * 수확이 details null(404)로 드러낸다(지표 null 유지 — 페이지 "재수확 대기"). logic·테스트는 deps 주입형이라 무변.
 */
import { errorBody } from "@/app/api-error-text";
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { confirmAuthorIdentity, setAuthorS2Id } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; s2AuthorId?: unknown } | null;
  if (body?.action === "confirm") {
    const result = await confirmAuthorIdentity(db, id);
    if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
    return NextResponse.json(result);
  }
  if (body?.action !== "setS2") return NextResponse.json({ error: "action은 setS2·confirm만 허용됩니다" }, { status: 400 });

  const result = await setAuthorS2Id(db, id, body.s2AuthorId, {
    s2AuthorExists: async () => true, // §7 — 웹은 S2 무호출((ii)만)
  });
  if (!result.ok) return NextResponse.json(errorBody(result), { status: result.status });
  return NextResponse.json(result);
}
