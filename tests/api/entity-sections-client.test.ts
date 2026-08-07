/**
 * Pass D 프런트 Task 3 — 절 편집 폼의 POST 래퍼(policy-client.test.ts 문법).
 *
 * 컴파일 계약(전 필드 필수 타입 — 손 나열 누락은 tsc가 거절)의 **런타임 쪽**을 본다:
 * 실제로 나가는 본문에 action까지 전 키가 실리는가, 실패가 throw가 아니라 {ok:false,error}로
 * 돌아오는가(에디터가 인라인으로 표시해야 하므로 throw 금지가 계약이다).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { saveSection, unlockSection } from "@/app/entity-sections-client";

type Captured = { url: string; init: RequestInit };

function stubFetch(status = 200, json: unknown = { ok: true }): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(json), {
      status, headers: { "Content-Type": "application/json" },
    });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const body = (c: Captured) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

const UUID = "0a1b2c3d-0000-4000-8000-000000000000";
const savePayload = { kind: "method" as const, id: UUID, sectionKey: "definition" as const, text: "본문" };
const unlockPayload = { kind: "task" as const, id: UUID, sectionKey: "usage" as const };

describe("saveSection", () => {
  it("action=save와 전 필드를 본문에 싣는다 — 하나라도 빠지면 검증이 400으로 거절한다", async () => {
    const calls = stubFetch();
    const r = await saveSection(savePayload);

    expect(r).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/entity-sections");
    expect(calls[0].init.method).toBe("POST");
    expect(body(calls[0])).toEqual({ action: "save", ...savePayload });
  });

  it("서버가 400을 주면 {ok:false, error}로 돌아온다 — throw 금지(에디터가 인라인 표시)", async () => {
    stubFetch(400, { error: "빈 본문은 저장할 수 없습니다" });
    const r = await saveSection(savePayload);
    expect(r).toEqual({ ok: false, error: "빈 본문은 저장할 수 없습니다" });
  });

  it("fetch 자체가 던져도 {ok:false}로 착지한다", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("network down"); });
    const r = await saveSection(savePayload);
    expect(r.ok).toBe(false);
  });
});

describe("unlockSection(클라)", () => {
  it("action=unlock과 전 필드를 싣는다 — text는 싣지 않는다(해제는 본문과 무관)", async () => {
    const calls = stubFetch();
    const r = await unlockSection(unlockPayload);

    expect(r).toEqual({ ok: true });
    expect(body(calls[0])).toEqual({ action: "unlock", ...unlockPayload });
    expect("text" in body(calls[0])).toBe(false);
  });

  it("실패도 {ok:false, error}", async () => {
    stubFetch(400, { error: "해제할 절이 없습니다" });
    const r = await unlockSection(unlockPayload);
    expect(r).toEqual({ ok: false, error: "해제할 절이 없습니다" });
  });
});
