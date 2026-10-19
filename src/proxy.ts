/**
 * Next 16 proxy(옛 middleware) — 지금 하는 일은 하나: MCP 전용 호스트(`mcp.<domain>`, Access 밖 공개)로 들어온 요청은
 * `/api/mcp/…`만 통과시키고 나머지는 404(`src/capture/host-guard.ts` — 근거·실측은 그 파일 머리). ah.<domain>·localhost는 건드리지 않는다.
 * matcher를 두지 않는 이유: 호스트로 가르는 일이라 경로 전체를 봐야 한다(정적 자원도 그 호스트에서는 내주지 않는다).
 */
import { NextResponse, type NextRequest } from "next/server";
import { isMcpHost, mcpHostAllows } from "@/capture/host-guard";

export function proxy(request: NextRequest) {
  if (isMcpHost(request.headers.get("host"), process.env.MCP_HOST) && !mcpHostAllows(request.nextUrl.pathname)) {
    return new NextResponse(null, { status: 404 });
  }
  return NextResponse.next();
}
