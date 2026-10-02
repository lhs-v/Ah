import { db } from "@/db/client";
import { explainSelection } from "@/qa/explain-selection";
import { parseIdParam } from "@/lib/uuid";

export const dynamic = "force-dynamic";

// G-2d 기능 3 — 드래그→인라인 해설. ask 라우트 동형(에러 매핑 포함) — 질문 대신
// selection+context(클라가 textmap에서 ±600자 슬라이스)를 받는다.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = parseIdParam(id); if (bad) return bad; // 경로 id 형식 오류 = 404(PG uuid 캐스트 500 방지 — 감사 A74)
  let body: { selection?: unknown; context?: unknown; page?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (typeof body.selection !== "string" || !body.selection.trim() || typeof body.context !== "string") {
    return Response.json({ error: "selection과 context가 필요합니다" }, { status: 400 });
  }
  const page = typeof body.page === "number" ? body.page : null;
  const started = Date.now();
  try {
    const result = await explainSelection(db, { paperId: id, selection: body.selection, context: body.context, page });
    return Response.json({ answer: result.text, provider: result.provider, model: result.model, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // 프로바이더 에러를 논문 404로 오분류하지 않도록 정확히 매칭(ask 동형)
    if (/^paper .+ not found$/.test(message)) return Response.json({ error: "not_found", message: "논문 없음" }, { status: 404 }); // 오류 계약(감사 B6)
    return Response.json({ error: message }, { status: 502 });
  }
}
