/**
 * MCP 전용 호스트 가드(2026-10-19) — `mcp.<domain>`은 Access 밖 공개 호스트라 `/api/mcp/…`만 살린다(실측: 가드 전엔
 * https://mcp.lhs-v.com/ 가 서재 화면 200). proxy.ts는 edge 모듈이라 여기서는 순수 판정과 proxy 파일의 배선(소스 핀)만 본다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { isMcpHost, mcpHostAllows, MCP_PATH_PREFIX } from "@/capture/host-guard";

describe("isMcpHost", () => {
  it("MCP_HOST가 있으면 정확히 그 이름만(포트 제거·대소문자 무시)", () => {
    expect(isMcpHost("mcp.lhs-v.com", "mcp.lhs-v.com")).toBe(true);
    expect(isMcpHost("MCP.lhs-v.com:443", "mcp.lhs-v.com")).toBe(true);
    expect(isMcpHost("ah.lhs-v.com", "mcp.lhs-v.com")).toBe(false);
    expect(isMcpHost("mcp.other.com", "mcp.lhs-v.com")).toBe(false);
  });
  it("MCP_HOST가 없으면 mcp. 접두 규칙 — localhost·ah는 아니다", () => {
    expect(isMcpHost("mcp.lhs-v.com", null)).toBe(true);
    expect(isMcpHost("localhost:3000", undefined)).toBe(false);
    expect(isMcpHost("ah.lhs-v.com", "")).toBe(false);
    expect(isMcpHost(null, null)).toBe(false);
  });
});

describe("mcpHostAllows", () => {
  it("토큰 경로만 통과 — 접두만 있는 경로·루트·화면·다른 API는 막는다", () => {
    expect(mcpHostAllows(`${MCP_PATH_PREFIX}abc`)).toBe(true);
    expect(mcpHostAllows(MCP_PATH_PREFIX)).toBe(false);
    expect(mcpHostAllows("/")).toBe(false);
    expect(mcpHostAllows("/library")).toBe(false);
    expect(mcpHostAllows("/api/papers/arxiv")).toBe(false);
    expect(mcpHostAllows("/_next/static/x.js")).toBe(false);
  });
});

describe("proxy.ts 배선(소스 핀)", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src", "proxy.ts"), "utf8");
  it("host-guard 두 함수로 가르고 막힌 요청은 404 본문 없음 · matcher 없음(호스트 판정이라 전 경로)", () => {
    expect(src).toContain('from "@/capture/host-guard"');
    expect(src).toContain("isMcpHost(request.headers.get(\"host\"), process.env.MCP_HOST)");
    expect(src).toContain("!mcpHostAllows(request.nextUrl.pathname)");
    expect(src).toContain("new NextResponse(null, { status: 404 })");
    expect(src).not.toMatch(/export const config/); // matcher 설정 없음 — 주석의 낱말이 아니라 export를 본다
    expect(src).toMatch(/export function proxy\(/);
  });
});
