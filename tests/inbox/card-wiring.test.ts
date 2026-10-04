/**
 * 인박스 카드의 요청 배선 — run()·local 처리기·되돌리기가 어느 API에 무엇을 보내는지 fetch 스텁으로 핀한다
 * (정적 렌더 테스트는 버튼 글자만 본다 — 본문을 바꿔도 렌더는 통과한다).
 *   repair: 메타 맞음 → meta-confirm {} · 되돌리기 {undo:true} · 다른 논문 → retry {arxivId, override:true} · 실패 재시도 → retry {}
 *   venue: assign → 응답 createdVenue면 되돌리기가 unassign {paperId, createdVenueId}, 아니면 {paperId}만 · LLM 지정 취소 → 무르기는
 *          같은 출처 id로(해제가 빈 출처를 지웠으면 create {약칭·정식 이름·종류}로)
 *   author: 맞다 → identity {action:"confirm"}(되돌리기 없음)
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { repairCard, retry } from "@/app/inbox/repair-card";
import { assign, undoLlm } from "@/app/inbox/venue-card";
import { authorCard } from "@/app/inbox/author-card";
import type { RepairItem } from "@/inbox/load-repair";
import type { AuthorItem } from "@/inbox/load-author";
import type { StageAction, StageResult } from "@/app/inbox/stage-contract";

afterEach(() => vi.unstubAllGlobals());

type Call = { url: string; method: string; body: unknown };
function stubFetch(reply: (url: string) => unknown = () => ({ ok: true })) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response(JSON.stringify(reply(url)), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return calls;
}
const runOf = (a: StageAction): Promise<StageResult> => {
  if (!a.run) throw new Error(`local 행동: ${a.local}`);
  return a.run();
};
const undoOf = async (r: StageResult) => {
  if (!r.ok || !r.undo) throw new Error("되돌리기 없음");
  return r.undo();
};

const meta: RepairItem = {
  stage: "confirm_meta",
  paper: { id: "pm", title: "T", authors: [], year: null, venue: null, arxivId: null, s2Id: null, guessedTitle: null },
};
const failed: RepairItem = {
  stage: "repair",
  paper: { id: "pf", title: "F", status: "failed", arxivId: null, hasPdf: true, failure: { step: "extract", error: null } },
};

describe("수집 복구 카드 배선", () => {
  it("맞음 → meta-confirm {} · 되돌리기 → 같은 API {undo:true}", async () => {
    const calls = stubFetch();
    const r = await runOf(repairCard.actions(meta)[0]);
    expect(await undoOf(r)).toEqual({ ok: true });
    expect(calls).toEqual([
      { url: "/api/papers/pm/meta-confirm", method: "POST", body: {} },
      { url: "/api/papers/pm/meta-confirm", method: "POST", body: { undo: true } },
    ]);
  });
  it("다른 논문(local 처리기가 부르는 retry) → retry {arxivId, override:true}, 되돌리기 없음", async () => {
    const calls = stubFetch();
    const r = await retry(meta, "2401.00001", true);
    expect(r).toMatchObject({ ok: true });
    expect((r as { undo?: unknown }).undo).toBeUndefined();
    expect(calls).toEqual([{ url: "/api/papers/pm/retry", method: "POST", body: { arxivId: "2401.00001", override: true } }]);
  });
  it("실패 논문 다시 시도(run) → retry {} — arXiv ID를 보내지 않는다(서버가 쓰지 않는다)", async () => {
    const calls = stubFetch();
    const a = repairCard.actions(failed)[0];
    expect(a.label).toBe("다시 시도");
    await runOf(a);
    expect(calls).toEqual([{ url: "/api/papers/pf/retry", method: "POST", body: {} }]);
  });
});

describe("출처 확정 카드 배선", () => {
  const it0 = { paperId: "p1", title: "Paper" };
  it("새로 만든 출처면 되돌리기가 createdVenueId를 싣는다", async () => {
    const calls = stubFetch((url) => (url === "/api/venues/assign" ? { ok: true, venueId: "v-new", createdVenue: true } : { ok: true }));
    const r = await assign(it0, { body: { create: { shortName: "TMLR", kind: "journal" } }, label: "TMLR" }, 2024);
    expect(r).toMatchObject({ ok: true, summary: "Paper → TMLR 2024" });
    await undoOf(r);
    expect(calls).toEqual([
      { url: "/api/venues/assign", method: "POST", body: { paperId: "p1", create: { shortName: "TMLR", kind: "journal" }, year: 2024 } },
      { url: "/api/venues/unassign", method: "POST", body: { paperId: "p1", createdVenueId: "v-new" } },
    ]);
  });
  it("기존 출처면 되돌리기는 paperId만", async () => {
    const calls = stubFetch((url) => (url === "/api/venues/assign" ? { ok: true, venueId: "v1", createdVenue: false } : { ok: true }));
    await undoOf(await assign(it0, { body: { venueId: "v1" }, label: "ICML" }, null));
    expect(calls[0].body).toEqual({ paperId: "p1", venueId: "v1" });
    expect(calls[1]).toEqual({ url: "/api/venues/unassign", method: "POST", body: { paperId: "p1" } });
  });
  // LLM 지정 취소(scope=llm — 스펙 §7): unassign {paperId} → 그 취소를 무르면 같은 지정을 사람 지정으로. 해제가 그 지정이 만든 빈 출처를
  // 지웠으면(응답 removedVenue) 지운 id 대신 같은 약칭·정식 이름·종류로 새로 만든다(지운 id를 보내면 FK 오류 — 리뷰 F3).
  const llmIt = { paperId: "p2", title: "Flash", assigned: { venueId: "v-tmlr", shortName: "TMLR", year: 2024, note: "oral" } };
  it("LLM 지정 취소 → 무르기 = 같은 출처 id로 사람 지정(연도·비고 그대로)", async () => {
    const calls = stubFetch((url) => (url === "/api/venues/unassign" ? { ok: true, removedVenue: null } : { ok: true, venueId: "v-tmlr", createdVenue: false }));
    const r = await undoLlm(llmIt);
    expect(r).toMatchObject({ ok: true, summary: "Flash · LLM 지정 취소(출처 확정으로)" });
    await undoOf(r);
    expect(calls).toEqual([
      { url: "/api/venues/unassign", method: "POST", body: { paperId: "p2" } },
      { url: "/api/venues/assign", method: "POST", body: { paperId: "p2", venueId: "v-tmlr", year: 2024, note: "oral" } },
    ]);
  });
  it("해제가 빈 출처를 지웠으면 무르기는 create {약칭·정식 이름·종류}로 — 지운 id를 보내지 않는다", async () => {
    const removedVenue = { shortName: "TMLR", fullName: "Transactions on ML Research", kind: "journal" };
    const calls = stubFetch((url) => (url === "/api/venues/unassign" ? { ok: true, removedVenue } : { ok: true, venueId: "v-new", createdVenue: true }));
    await undoOf(await undoLlm(llmIt));
    expect(calls[1]).toEqual({
      url: "/api/venues/assign", method: "POST",
      body: { paperId: "p2", create: removedVenue, year: 2024, note: "oral" },
    });
  });
});

describe("저자 신원 카드 배선", () => {
  it("맞다 → identity {action:\"confirm\"}, 되돌리기 없음(저자 페이지에서 다시 지정·재검증)", async () => {
    const calls = stubFetch(() => ({ ok: true, revisionId: "r" }));
    const item = {
      authorId: "a1", slug: "a", name: "A", s2AuthorId: "123", s2Url: null, pageHref: "/authors/a", libraryCount: 1,
      paperTitles: [], morePapers: 0, overlap: null, reason: null, snapshotPresent: false,
    } as AuthorItem;
    const a = authorCard.actions(item)[0];
    expect(a.label).toBe("맞다");
    const r = await runOf(a);
    expect(r).toMatchObject({ ok: true, summary: "A — S2 프로필 123 확정 — 고치려면 저자 페이지에서 다시 지정·재검증" });
    expect((r as { undo?: unknown }).undo).toBeUndefined();
    expect(calls).toEqual([{ url: "/api/authors/a1/identity", method: "POST", body: { action: "confirm" } }]);
  });
});
