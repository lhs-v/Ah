/**
 * /api/mcp/<토큰> — Claude(앱·Code·웹) 커넥터의 MCP 입구(2026-10-19 "대화에서 서재로" 스펙 §2). route는 얇게: 경로 비밀 토큰만
 * 확인하고 나머지는 src/capture/mcp.ts의 단일 핸들러(mcp-handler, Streamable HTTP 무상태)에 넘긴다.
 *
 * 인증 = 경로 토큰(.env.local MCP_TOKEN). 1인 도구라 OAuth(DCR)는 과잉이고, 토큰이 새면 값만 바꾸면 된다(§2). 토큰이 틀리거나
 * env가 비어 있으면 **404 본문 없음** — 이 경로가 있다는 사실도 말하지 않는다. 비교는 길이·내용 모두 상수 시간(timingSafeEqual).
 * 도구 표면은 읽기 + 포착뿐(삭제·설정 변경 없음 — §2).
 */
import { timingSafeEqual } from "node:crypto";
import { mcpHandler } from "@/capture/mcp";

export const dynamic = "force-dynamic";

function tokenOk(given: string): boolean {
  const expected = process.env.MCP_TOKEN?.trim();
  if (!expected) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await ctx.params;
  if (!tokenOk(token)) return new Response(null, { status: 404 });
  return mcpHandler(req);
}

export { handle as GET, handle as POST, handle as DELETE };
