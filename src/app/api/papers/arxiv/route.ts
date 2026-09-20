/**
 * POST /api/papers/arxiv — 업로드 독의 arXiv 경로(§4). route는 얇게, 검증·쓰기는 ./logic.ts.
 */
import { db } from "@/db/client";
import { createArxivPaper, ARXIV_INPUT_ERROR } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // 본문이 JSON이 아니면 logic의 형식 거절과 같은 답이다(400 한 줄 — 독이 그대로 보여준다).
    return Response.json({ error: ARXIV_INPUT_ERROR }, { status: 400 });
  }
  const { status, body: payload } = await createArxivPaper(db, body);
  return Response.json(payload, { status });
}
