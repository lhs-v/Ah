/**
 * /venues/confirm → /inbox?stream=venue(스펙 §0 H7 — 처리 UI는 한 벌). 받은 유효한 ?from=은 잇고, 무효한 것은 버린다.
 * Next의 redirect()는 NEXT_REDIRECT 오류를 던지고 digest에 목적지를 싣는다 — 그 값으로 핀한다(reconcile-redirect.test.ts와 같은 꼴).
 */
import { describe, it, expect } from "vitest";
import VenueConfirmRedirect from "@/app/venues/confirm/page";

const target = async (sp: Record<string, string>) => {
  try {
    await VenueConfirmRedirect({ searchParams: Promise.resolve(sp) });
  } catch (e) {
    return String((e as { digest?: string }).digest ?? "");
  }
  return "(no redirect)";
};

describe("/venues/confirm redirect", () => {
  it("인박스 출처 확정 흐름으로", async () => {
    expect(await target({})).toContain(";/inbox?stream=venue;");
  });
  it("받은 ?from=을 잇는다", async () => {
    expect(await target({ from: "/venues" })).toContain(";/inbox?stream=venue&from=%2Fvenues;");
  });
  it("외부 주소 from은 버린다", async () => {
    expect(await target({ from: "https://evil.example" })).toContain(";/inbox?stream=venue;");
  });
});
