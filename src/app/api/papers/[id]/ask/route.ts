import { db } from "@/db/client";
import { askAboutPaper } from "@/qa/ask-about-paper";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { question?: unknown; highlightText?: unknown; page?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (typeof body.question !== "string" || !body.question.trim() || typeof body.highlightText !== "string") {
    return Response.json({ error: "question과 highlightText가 필요합니다" }, { status: 400 });
  }
  const page = typeof body.page === "number" ? body.page : null;
  const started = Date.now();
  try {
    const result = await askAboutPaper(db, {
      paperId: id,
      highlightText: body.highlightText,
      page,
      question: body.question,
    });
    return Response.json({ answer: result.text, provider: result.provider, model: result.model, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // 프로바이더 에러(예: ollama "model not found")를 논문 404로 오분류하지 않도록 정확히 매칭
    if (/^paper .+ not found$/.test(message)) return Response.json({ error: message }, { status: 404 });
    return Response.json({ error: message }, { status: 502 });
  }
}
