/**
 * /status 정책 폼의 POST — **직렬화를 타입이 있는 자리에 가둔다.**
 *
 * 문제의 형태: `body: JSON.stringify({...손 나열...})`은 `JSON.stringify`가 무엇이든 받으므로
 * 타입이 아무것도 안 지킨다 — 폼에서 필드 하나를 빼도 전 스위트가 초록이다(화면은 바뀌는데 저장이
 * 조용히 무시된다). 이 리포엔 컴포넌트 테스트 인프라가 없어(vitest environment=node) 화면을 직접
 * 잡을 수 없으므로 **컴파일러로 막는다**: 폼은 fetch를 직접 하지 않고 `savePolicy`를 부르며,
 * 그 인자 타입이 전 필드 필수라 손 나열에서 하나만 빠져도 `tsc`가 거절한다.
 *
 * 아래 테스트는 그 컴파일 계약의 **런타임 쪽**을 본다: 실제로 나가는 본문에 전 필드가 실리는가.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { savePolicy, requestRunNow, resumeRun } from "@/notes/policy-client";
import { DEFAULT_POLICY, policySavePayload } from "@/notes/run-policy";

type Captured = { url: string; init: RequestInit };

function stubFetch(): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const body = (c: Captured) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

describe("savePolicy", () => {
  it("정책 전 필드를 본문에 싣는다 — 하나라도 빠지면 그 값이 조용히 옛 값으로 남는다", async () => {
    const calls = stubFetch();
    await savePolicy(policySavePayload({ ...DEFAULT_POLICY, limitPerRun: 3, enrichLimitPerRun: 7 }));

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/notes/policy");
    expect(calls[0].init.method).toBe("POST");
    const sent = body(calls[0]);
    expect(sent.limitPerRun).toBe(3);
    expect(sent.enrichLimitPerRun).toBe(7);
    // 필드가 늘어도 자동으로 따라온다 — 목록을 여기 다시 적지 않는다(적으면 원천이 둘이 된다).
    const expected = Object.keys(DEFAULT_POLICY).filter((k) => k !== "runNowRequested").sort();
    expect(Object.keys(sent).sort()).toEqual(expected);
  });

  it("runNowRequested는 싣지 않는다('지금 실행' 버튼의 몫 — false는 러너가 소비한다)", async () => {
    const calls = stubFetch();
    await savePolicy(policySavePayload({ ...DEFAULT_POLICY, runNowRequested: true }));
    expect("runNowRequested" in body(calls[0])).toBe(false);
  });

  it("개념 예산 0을 그대로 보낸다(끄기 경로가 본문에서 사라지면 안 된다)", async () => {
    const calls = stubFetch();
    await savePolicy(policySavePayload({ ...DEFAULT_POLICY, enrichLimitPerRun: 0 }));
    expect(body(calls[0]).enrichLimitPerRun).toBe(0); // 0은 falsy라 조건부 직렬화에 잘 사라진다
  });
});

describe("requestRunNow", () => {
  it("runNowRequested=true만 보낸다(다른 정책 값을 함께 덮어쓰지 않는다)", async () => {
    const calls = stubFetch();
    await requestRunNow();
    expect(body(calls[0])).toEqual({ runNowRequested: true });
  });
});

describe("resumeRun", () => {
  it("{ resume: true }만 보낸다 — 화면의 미저장 값을 함께 덮지 않는다(requestRunNow와 같은 규율)", async () => {
    const calls = stubFetch();
    await resumeRun();
    expect(calls[0].url).toBe("/api/notes/policy");
    expect(calls[0].init.method).toBe("POST");
    expect(body(calls[0])).toEqual({ resume: true });
  });
});
