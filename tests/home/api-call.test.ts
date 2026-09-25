/**
 * 클라 fetch 헬퍼 한 벌(감사 A80 — src/app/api-call.ts). entity-refresh-client의 apiCall을 옮기고 cache 옵션·실패 문구
 * 접두 옵션을 더했다. 앵커 상태 GET(cache: no-store)과 절 편집 POST("저장 실패")가 자체 fetch 사본 대신 이것을 쓴다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiCall } from "@/app/api-call";
import { anchorStateFetch } from "@/app/anchor-ui";
import { saveSection } from "@/app/entity-sections-client";

afterEach(() => vi.unstubAllGlobals());

const respond = (status: number, body?: unknown) =>
  vi.fn(async () => (body === undefined ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
const initOf = (f: ReturnType<typeof respond>) => (f.mock.calls[0] as unknown as [string, RequestInit])[1];

describe("apiCall", () => {
  it.each(["GET", "POST", "PATCH", "DELETE"] as const)("%s — 200은 ok:true + 본문, 메서드·JSON 본문을 그대로 싣는다", async (method) => {
    const f = respond(200, { x: 1 });
    vi.stubGlobal("fetch", f);
    const body = method === "GET" ? undefined : { a: 1 };
    expect(await apiCall("/api/x", method, body)).toEqual({ ok: true, data: { x: 1 } });
    expect(initOf(f).method).toBe(method);
    expect(initOf(f).body).toBe(body === undefined ? undefined : JSON.stringify(body));
    expect(initOf(f).cache).toBeUndefined();
  });
  it("비-200 → { ok:false, error }(본문 error 우선, 없으면 HTTP 코드 문구)", async () => {
    vi.stubGlobal("fetch", respond(409, { error: "duplicate" }));
    expect(await apiCall("/api/x", "POST", {})).toEqual({ ok: false, error: "duplicate" });
    vi.stubGlobal("fetch", respond(500));
    expect(await apiCall("/api/x", "DELETE")).toEqual({ ok: false, error: "요청 실패 (HTTP 500)" });
    vi.stubGlobal("fetch", respond(500));
    expect(await apiCall("/api/x", "POST", {}, { failLabel: "저장 실패" })).toEqual({ ok: false, error: "저장 실패 (HTTP 500)" });
  });
  it("204 빈 본문은 ok:true + {} · 네트워크 오류는 ok:false + 메시지", async () => {
    vi.stubGlobal("fetch", respond(204));
    expect(await apiCall("/api/x", "DELETE")).toEqual({ ok: true, data: {} });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await apiCall("/api/x", "GET")).toEqual({ ok: false, error: "offline" });
  });
  it("cache 옵션을 fetch에 넘긴다", async () => {
    const f = respond(200, {});
    vi.stubGlobal("fetch", f);
    await apiCall("/api/x", "GET", undefined, { cache: "no-store" });
    expect(initOf(f).cache).toBe("no-store");
  });
});

describe("옮겨 탄 소비처 — 반환 형상 무변", () => {
  it("anchorStateFetch = GET /api/anchors · cache no-store · 비-200 {error}", async () => {
    const f = respond(200, { anchors: [], overlaps: [], proposals: [], residualCount: 0, paperCount: 0 });
    vi.stubGlobal("fetch", f);
    expect(await anchorStateFetch()).toEqual({ ok: true, data: { anchors: [], overlaps: [], proposals: [], residualCount: 0, paperCount: 0 } });
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("/api/anchors");
    expect(initOf(f).method).toBe("GET");
    expect(initOf(f).cache).toBe("no-store");
    vi.stubGlobal("fetch", respond(500, { error: "boom" }));
    expect(await anchorStateFetch()).toEqual({ ok: false, error: "boom" });
  });
  it("saveSection — 성공은 { ok:true }(본문 버림) · 실패 문구 접두는 \"저장 실패\"", async () => {
    vi.stubGlobal("fetch", respond(200, { ok: true, extra: 1 }));
    expect(await saveSection({ kind: "method", id: "i", sectionKey: "definition", text: "t" })).toEqual({ ok: true });
    vi.stubGlobal("fetch", respond(400));
    expect(await saveSection({ kind: "method", id: "i", sectionKey: "definition", text: "t" })).toEqual({ ok: false, error: "저장 실패 (HTTP 400)" });
  });
});
