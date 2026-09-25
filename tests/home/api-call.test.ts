/**
 * 클라 fetch 헬퍼 한 벌(감사 A80 — src/app/api-call.ts). entity-refresh-client의 apiCall을 옮기고 cache 옵션·실패 문구
 * 접두 옵션을 더했다. 앵커 상태 GET(cache: no-store)과 절 편집 POST("저장 실패")가 자체 fetch 사본 대신 이것을 쓴다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { apiCall, serverError } from "@/app/api-call";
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
    expect(await apiCall("/api/x", method, body)).toEqual({ ok: true, data: { x: 1 }, status: 200 });
    expect(initOf(f).method).toBe(method);
    expect(initOf(f).body).toBe(body === undefined ? undefined : JSON.stringify(body));
    expect(initOf(f).cache).toBeUndefined();
  });
  it("비-200 → { ok:false, error, status, data }(본문 error 우선, 없으면 HTTP 코드 문구 · data = 실패 본문)", async () => {
    vi.stubGlobal("fetch", respond(409, { error: "duplicate" }));
    expect(await apiCall("/api/x", "POST", {})).toEqual({ ok: false, error: "duplicate", status: 409, data: { error: "duplicate" } });
    vi.stubGlobal("fetch", respond(500));
    expect(await apiCall("/api/x", "DELETE")).toEqual({ ok: false, error: "요청 실패 (HTTP 500)", status: 500, data: {} });
    vi.stubGlobal("fetch", respond(500));
    expect(await apiCall("/api/x", "POST", {}, { failLabel: "저장 실패" })).toEqual({ ok: false, error: "저장 실패 (HTTP 500)", status: 500, data: {} });
  });
  it("204 빈 본문은 ok:true + {} · 네트워크 오류는 ok:false + 메시지", async () => {
    vi.stubGlobal("fetch", respond(204));
    expect(await apiCall("/api/x", "DELETE")).toEqual({ ok: true, data: {}, status: 204 });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await apiCall("/api/x", "GET")).toEqual({ ok: false, error: "offline", status: 0, data: null }); // 0 = 던졌다
  });
  it("signal 옵션을 fetch에 넘긴다(늦은 응답 버리기 — 감사 B6)", async () => {
    const f = respond(200, {});
    vi.stubGlobal("fetch", f);
    const ac = new AbortController();
    await apiCall("/api/x", "GET", undefined, { signal: ac.signal });
    expect(initOf(f).signal).toBe(ac.signal);
  });
  it("FormData 본문은 그대로 싣고 JSON Content-Type을 붙이지 않는다(업로드 — 감사 B6)", async () => {
    const f = respond(200, { id: "p" });
    vi.stubGlobal("fetch", f);
    const form = new FormData();
    form.append("whyNote", "x");
    expect(await apiCall("/api/papers", "POST", form)).toEqual({ ok: true, data: { id: "p" }, status: 200 });
    expect(initOf(f).body).toBe(form);
    expect(initOf(f).headers).toBeUndefined();
  });
  it("serverError — 실패 본문 {error} 문자열만(없거나 빈 문자열이면 null)", async () => {
    vi.stubGlobal("fetch", respond(400, { error: "업로드 거절" }));
    const a = await apiCall("/api/x", "POST", {});
    expect(!a.ok && serverError(a)).toBe("업로드 거절");
    vi.stubGlobal("fetch", respond(400, { result: "not_collectable" }));
    const b = await apiCall("/api/x", "POST", {});
    expect(!b.ok && [serverError(b), b.data]).toEqual([null, { result: "not_collectable" }]);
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
    expect(await anchorStateFetch()).toEqual({ ok: true, data: { anchors: [], overlaps: [], proposals: [], residualCount: 0, paperCount: 0 }, status: 200 });
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("/api/anchors");
    expect(initOf(f).method).toBe("GET");
    expect(initOf(f).cache).toBe("no-store");
    vi.stubGlobal("fetch", respond(500, { error: "boom" }));
    expect(await anchorStateFetch()).toMatchObject({ ok: false, error: "boom", status: 500 });
  });
  it("saveSection — 성공은 { ok:true }(본문 버림) · 실패 문구 접두는 \"저장 실패\"", async () => {
    vi.stubGlobal("fetch", respond(200, { ok: true, extra: 1 }));
    expect(await saveSection({ kind: "method", id: "i", sectionKey: "definition", text: "t" })).toEqual({ ok: true });
    vi.stubGlobal("fetch", respond(400));
    expect(await saveSection({ kind: "method", id: "i", sectionKey: "definition", text: "t" })).toMatchObject({ ok: false, error: "저장 실패 (HTTP 400)" });
  });
});

// 감사 B6(이월 4) — src/app의 .tsx는 fetch를 직접 부르지 않는다. 주석 속 "fetch("도 세므로(단순 스캔) 주석은 다른 말로 쓴다.
describe("소스 스캔 — src/app/**/*.tsx에 fetch( 호출이 없다(api-call.ts 한 벌)", () => {
  it("0건", () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (e.name.endsWith(".tsx")) out.push(p);
      }
      return out;
    };
    const hits = walk(path.join(process.cwd(), "src", "app")).flatMap((f) =>
      fs.readFileSync(f, "utf8").split("\n").flatMap((line, i) => (/\bfetch\(/.test(line) ? [`${path.relative(process.cwd(), f)}:${i + 1}`] : [])));
    expect(hits).toEqual([]);
  });
});
