/**
 * 오류 응답 계약 단일화(감사 B6 이월 5) — 라우트는 `{ error: "<code>", message? }`로 답하고, 화면 문구는
 * src/app/api-error-text.ts 한 표가 만든다. apiCall의 error도 이 표를 거친다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_ERROR_TEXT, apiErrorText, errorBody } from "@/app/api-error-text";
import { apiCall, serverCode } from "@/app/api-call";

afterEach(() => vi.unstubAllGlobals());

describe("apiErrorText — 코드 → 문구", () => {
  it("표에 있는 코드: message가 있으면 message(더 구체적), 없으면 표 문구", () => {
    expect(apiErrorText({ error: "not_found", message: "논문 없음" })).toBe("논문 없음");
    expect(apiErrorText({ error: "not_found" })).toBe(API_ERROR_TEXT.not_found);
    expect(API_ERROR_TEXT.not_found).toBe("대상을 찾지 못했습니다");
  });
  it("표 밖 문자열은 그대로(400 형식 문구 등) · error가 문자열이 아니거나 비면 null", () => {
    expect(apiErrorText({ error: "taskId가 필요합니다" })).toBe("taskId가 필요합니다");
    expect(apiErrorText({ error: "constructor" })).toBe("constructor"); // 프로토타입 키는 표가 아니다
    expect(apiErrorText({ error: "" })).toBeNull();
    expect(apiErrorText({ error: 3 })).toBeNull();
    expect(apiErrorText(null)).toBeNull();
    expect(apiErrorText({})).toBeNull();
  });
  it("errorBody — message는 있을 때만 싣는다", () => {
    expect(errorBody({ error: "not_found", message: "논문 없음" })).toEqual({ error: "not_found", message: "논문 없음" });
    expect(errorBody({ error: "taskId가 필요합니다" })).toEqual({ error: "taskId가 필요합니다" });
  });
});

describe("apiCall이 표를 쓴다", () => {
  const respond = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  it("404 { error: not_found, message } → 화면 문구 = message · 코드는 serverCode로", async () => {
    vi.stubGlobal("fetch", respond(404, { error: "not_found", message: "논문 없음" }));
    const r = await apiCall("/api/papers/x/why", "PATCH", { whyNote: null });
    expect(r).toMatchObject({ ok: false, error: "논문 없음", status: 404 });
    expect(!r.ok && serverCode(r)).toBe("not_found");
    vi.stubGlobal("fetch", respond(404, { error: "not_found" }));
    expect(await apiCall("/api/x", "GET")).toMatchObject({ ok: false, error: "대상을 찾지 못했습니다" });
  });
});

describe("코드로 제 문구를 고르는 화면 — 앵커 범례는 표 문구 대신 앵커 전용 문구", () => {
  it("DELETE 404 { error: not_found } → anchorFailText = 앵커 not_found 문구(표의 범용 문구 아님)", async () => {
    const { anchorRemove, anchorFailText, anchorErrorText } = await import("@/app/anchor-ui");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not_found" }), { status: 404 })));
    const r = await anchorRemove("00000000-0000-0000-0000-000000000000");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe("대상을 찾지 못했습니다");
      expect(anchorFailText(r)).toBe(anchorErrorText("not_found"));
    }
  });
});
