import { db } from "@/db/client";
import { saveAnswer } from "@/highlights/service";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  let body: { question?: unknown; answer?: unknown; provider?: unknown; model?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (
    typeof body.question !== "string" || !body.question.trim() ||
    typeof body.answer !== "string" || !body.answer.trim()
  ) {
    return Response.json({ error: "question과 answer가 필요합니다" }, { status: 400 });
  }
  try {
    const row = await saveAnswer(db, {
      highlightId: id,
      question: body.question,
      answer: body.answer,
      provider: typeof body.provider === "string" ? body.provider : "unknown",
      model: typeof body.model === "string" ? body.model : "unknown",
    });
    return Response.json(row, { status: 201 });
  } catch {
    return Response.json({ error: "not_found", message: "저장 실패 (하이라이트가 존재하는지 확인)" }, { status: 404 }) // 오류 계약(감사 B6);
  }
}
