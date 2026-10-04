/**
 * 비-200 응답을 데이터로 삼키던 화면들(audit A30·A31).
 * ① apiCall(GET) — 비-200 본문 {error}를 데이터가 아니라 ok:false로 돌려준다(계보 카드·인용 검토·출처 확정 로더가 쓴다).
 * ② 소스 트립와이어 — 그 화면들이 `r.json()`을 상태 확인 없이 쓰거나 POST 실패를 `.catch(() => {})`로 삼키지 않는다.
 *    (DOM 없는 node 환경이라 컴포넌트 effect를 돌리지 않는다 — pg-options 트립와이어와 같은 판단. 공용 fetch 헬퍼 = @/app/api-call.)
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { apiCall } from "@/app/api-call";

afterEach(() => vi.unstubAllGlobals());

const respond = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("apiCall GET", () => {
  it("비-200 {error}는 ok:false + 그 문구(빈 계보·빈 덱으로 보이지 않는다)", async () => {
    vi.stubGlobal("fetch", respond(404, { error: "not_found", message: "논문 없음" })); // lineage 404 본문(오류 계약 감사 B6)
    expect(await apiCall("/api/papers/x/lineage", "GET")).toMatchObject({ ok: false, error: "논문 없음", status: 404 }); // 코드가 아니라 화면 문구(api-error-text)
    vi.stubGlobal("fetch", respond(500, {}));
    expect(await apiCall("/api/venues/confirm", "GET")).toMatchObject({ ok: false, error: "요청 실패 (HTTP 500)", status: 500 });
  });

  it("200은 ok:true + 본문, 요청에 body를 싣지 않는다", async () => {
    const f = respond(200, { ancestors: [], descendants: [] });
    vi.stubGlobal("fetch", f);
    expect(await apiCall("/api/papers/x/lineage", "GET")).toEqual({ ok: true, data: { ancestors: [], descendants: [] }, status: 200 });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
  });
});

describe("오류를 빈 화면으로 삼키지 않는다(소스 트립와이어)", () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
  // 인용 확인 덱은 2026-10-04 인박스 인용 흐름(무대 + 카드)으로 옮겼다 — 판단 POST·실패 복귀가 거기 산다.
  const DECKS = ["src/app/inbox/inbox-stage.tsx", "src/app/inbox/citation-card.tsx", "src/app/venues/confirm/page.tsx"];
  const SITES = ["src/app/graph/lineage-card.tsx", ...DECKS];

  it("상태 확인 없는 `.then((r) => r.json())`이 없다", () => {
    const bad = [...SITES, "src/app/graph/graph3-client.tsx"].filter((f) =>
      /fetch\("\/api\/(?:reconcile|venues\/confirm|graph\/stats)"\)\.then\(\(r\) => r\.json\(\)\)|\/lineage`\)\s*\.then\(\(r\) => r\.json\(\)\)/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it("덱 POST 실패를 `.catch(() => {})`로 삼키지 않는다", () => {
    const bad = DECKS.filter((f) => /\.catch\(\(\) => \{\}\)/.test(read(f)));
    expect(bad).toEqual([]);
  });
});
