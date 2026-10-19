/**
 * MCP 전용 호스트 가드(2026-10-19) — `mcp.<domain>`은 claude.ai 커넥터가 Anthropic 클라우드에서 붙어야 해서 Cloudflare Access 밖에
 * 둔 공개 호스트다(스펙 2026-10-19-chat-capture-mcp-design §2). 터널은 호스트 단위로 같은 포트(:3000)를 열므로 그 이름으로 들어온
 * 요청이 서재 화면 전체에 닿는다 — 실측(10-19) `https://mcp.lhs-v.com/`가 200. 그래서 이 호스트에서는 `/api/mcp/…`만 살리고
 * 나머지는 404다(토큰 경로 자체의 404와 같은 모양 — 호스트가 "무엇이 있다"고 말하지 않는다).
 *
 * 순수 함수(proxy.ts가 edge에서 import — Node 전용 모듈을 끌어오지 않는다). 호스트 판정: `MCP_HOST`가 있으면 그 값과 정확히,
 * 없으면 `mcp.` 접두(포트 제거·소문자).
 */

export const MCP_PATH_PREFIX = "/api/mcp/";

/** 요청 Host가 MCP 전용 호스트인가. `mcpHost`는 env MCP_HOST(없으면 null → `mcp.` 접두 규칙). */
export function isMcpHost(hostHeader: string | null | undefined, mcpHost: string | null | undefined): boolean {
  const host = (hostHeader ?? "").trim().toLowerCase().replace(/:\d+$/, "");
  if (!host) return false;
  const want = (mcpHost ?? "").trim().toLowerCase();
  return want ? host === want : host.startsWith("mcp.");
}

/** MCP 전용 호스트에서 통과시킬 경로인가 — 토큰 경로만(`/api/mcp/<token>`; 토큰 검증은 라우트 몫). */
export function mcpHostAllows(pathname: string): boolean {
  return pathname.startsWith(MCP_PATH_PREFIX) && pathname.length > MCP_PATH_PREFIX.length;
}
