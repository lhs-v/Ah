/**
 * POST /api/visits { kind, id, tab? } — 방문 계수기(스펙 §7 "방문 기록"). 본문 형식 오류 = 400 { error }, 대상 존재는 묻지 않는다
 * (계수기일 뿐 — 비콘은 notFound를 통과한 상세 페이지에만 선다). 허용 종류 = 상세 페이지가 있는 여섯(R1 — external 제외).
 * 본문은 application/json만 받는다(text/plain은 400 — 다른 사이트의 사전 요청 없는 전송 방어) — 검증은 kind·id·키 집합으로 엄격히.
 * tab(2026-11-26 — 논문 탭 열람): kind paper일 때만 · 탭 어휘(@/papers/tabs) 안에서만 — 상세 방문이 아니라 탭 계수기(paper_tab_visits)를 올린다.
 * 라우트는 @/db/client 싱글턴을 쓰므로 jobs-routes.test.ts와 같은 기법으로 PGlite를 끼운다.
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { loadPaperTabVisits, loadVisits, visitKey } from "@/spotlight/store";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/visits/route";

const post = (body: unknown, contentType = "application/json") =>
  new Request("http://localhost/api/visits", {
    method: "POST",
    headers: { "content-type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const VISIT_KINDS = ["paper", "method", "task", "author", "institution", "benchmark"] as const;

describe("POST /api/visits", () => {
  it("400 — 깨진 JSON · 비객체 · 배열 · kind 없음 · external(상세 페이지 없음) · 어휘 밖 · uuid 아님 · 모르는 키", async () => {
    const id = randomUUID();
    for (const body of [
      "{", "null", "", [1], { id }, { kind: "external", id }, { kind: "venue", id }, { kind: "paper", id: "p1" },
      { kind: "paper" }, { kind: "paper", id, at: 1 },
    ]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect((await loadVisits(await dbPromise)).size).toBe(0);
  });

  it("400 본문의 허용 목록 — 여섯 종류를 적고 external은 없다", async () => {
    const res = await POST(post({ kind: "external", id: randomUUID() }));
    const { error } = (await res.json()) as { error: string };
    for (const k of VISIT_KINDS) expect(error).toContain(k);
    expect(error).not.toContain("external");
  });

  it("200 — 여섯 종류 각각 계수 · 같은 대상은 누적", async () => {
    const id = randomUUID();
    for (const kind of VISIT_KINDS) {
      const res = await POST(post({ kind, id }));
      expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    }
    await POST(post({ kind: "paper", id }));
    const visits = await loadVisits(await dbPromise);
    expect(visits.get(visitKey("paper", id))).toBe(2);
    expect(visits.get(visitKey("institution", id))).toBe(1);
    expect(visits.get(visitKey("benchmark", id))).toBe(1);
  });

  it("application/json만 받는다 — text/plain 본문은 내용이 맞아도 400이고 세지 않는다", async () => {
    const id = randomUUID();
    expect((await POST(post({ kind: "task", id }, "text/plain;charset=UTF-8"))).status).toBe(400);
    expect((await loadVisits(await dbPromise)).get(visitKey("task", id))).toBeUndefined();
    const res = await POST(post({ kind: "task", id }, "application/json"));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect((await loadVisits(await dbPromise)).get(visitKey("task", id))).toBe(1);
  });

  it("tab — 논문 탭 열람은 탭 계수기만 올린다(상세 방문 수는 그대로) · paper 밖 종류·어휘 밖 탭·문자열 아닌 값은 400", async () => {
    const id = randomUUID();
    for (const body of [{ kind: "method", id, tab: "citedBy" }, { kind: "paper", id, tab: "cited" }, { kind: "paper", id, tab: 1 }, { kind: "paper", id, tab: null }]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    for (const tab of ["citedBy", "citedBy", "overview"]) {
      const res = await POST(post({ kind: "paper", id, tab }));
      expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    }
    const db = await dbPromise;
    const tabs = (await loadPaperTabVisits(db)).filter((r) => r.paperId === id).map((r) => [r.tab, r.count]).sort();
    expect(tabs).toEqual([["citedBy", 2], ["overview", 1]]);
    expect((await loadVisits(db)).get(visitKey("paper", id))).toBeUndefined();
  });
});
