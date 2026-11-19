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
import { authorCard, submitSource } from "@/app/inbox/author-card";
import type { RepairItem } from "@/inbox/load-repair";
import type { AuthorAffiliationItem, AuthorItem } from "@/inbox/load-author";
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

describe("출처 확정 카드 배선 — 실린 해 없는 논문(2026-11-19)", () => {
  const linked = { venueId: "v-chi", shortName: "CHI", fullName: "CHI full", slug: "chi", kind: "conference" as const, source: "s2", note: null };
  it("이어진 출처에 해를 넣어 확정 → 되돌리기는 미연결이 아니라 지정 전 상태(restore — 그 출처 · 원천 · 비고)", async () => {
    const calls = stubFetch((url) => (url === "/api/venues/assign" ? { ok: true, venueId: "v-chi", createdVenue: false } : { ok: true }));
    const r = await assign({ paperId: "p3", title: "Agents", linked }, { body: { venueId: "v-chi" }, label: "CHI" }, 2026);
    expect(r).toMatchObject({ ok: true, summary: "Agents → CHI 2026" });
    await undoOf(r);
    expect(calls).toEqual([
      { url: "/api/venues/assign", method: "POST", body: { paperId: "p3", venueId: "v-chi", year: 2026 } },
      { url: "/api/venues/unassign", method: "POST", body: { paperId: "p3", restore: { venueId: "v-chi", source: "s2", note: null } } },
    ]);
  });
  it("지정 전 원천이 기계 원천이 아니면(모름) restore를 싣지 않는다 — 종전 되돌리기", async () => {
    const calls = stubFetch((url) => (url === "/api/venues/assign" ? { ok: true, venueId: "v-chi", createdVenue: false } : { ok: true }));
    await undoOf(await assign({ paperId: "p3", title: "Agents", linked: { ...linked, source: null } }, { body: { venueId: "v-chi" }, label: "CHI" }, 2026));
    expect(calls[1].body).toEqual({ paperId: "p3" });
  });
  it("해만 채운 LLM 지정의 취소 — 같은 unassign · 요약은 '실린 해 취소(출처는 그대로)'", async () => {
    stubFetch((url) => (url === "/api/venues/unassign" ? { ok: true, removedVenue: null } : { ok: true }));
    const r = await undoLlm({
      paperId: "p4", title: "LoRA", assigned: { venueId: "v-iclr", shortName: "ICLR", year: 2022, note: null },
      llm: { verdict: "assigned", reason: "r", url: null, at: null, overruled: false, attempts: 0, recheckNote: null, yearOnly: true },
    });
    expect(r).toMatchObject({ ok: true, summary: "LoRA · LLM이 채운 실린 해 취소(출처 ICLR은 그대로)" });
  });
});

describe("저자 신원 카드 배선", () => {
  it("맞다 → identity {action:\"confirm\"}, 되돌리기 없음(저자 페이지에서 다시 지정·재검증)", async () => {
    const calls = stubFetch(() => ({ ok: true, revisionId: "r" }));
    const item: AuthorItem = {
      kind: "identity", authorId: "a1", slug: "a", name: "A", s2AuthorId: "123", s2Url: null, pageHref: "/authors/a", libraryCount: 1,
      paperTitles: [], morePapers: 0, overlap: null, reason: null, snapshotPresent: false,
    };
    const a = authorCard.actions(item)[0];
    expect(a.label).toBe("맞다");
    const r = await runOf(a);
    expect(r).toMatchObject({ ok: true, summary: "A — S2 프로필 123 확정 — 고치려면 저자 페이지에서 다시 지정·재검증" });
    expect((r as { undo?: unknown }).undo).toBeUndefined();
    expect(calls).toEqual([{ url: "/api/authors/a1/identity", method: "POST", body: { action: "confirm" } }]);
  });
});

describe("저자 지금 소속 카드 배선(저자 스펙 §16.4)", () => {
  const aff: AuthorAffiliationItem = {
    kind: "affiliation", authorId: "a2", slug: "n", name: "Noam", pageHref: "/authors/n", libraryCount: 1, current: null,
    reason: "페이지에서 그 문장을 찾지 못함", proposed: null, previous: "OpenAI", at: "2026-11-16T00:00:00.000Z", atMonth: "2026년 11월",
  };
  it("카드 id·이름은 신원 카드와 갈린다 · 행동 셋의 순서(출처 넣기는 local)", () => {
    expect(authorCard.idOf(aff)).toBe("affiliation:a2");
    expect(authorCard.label(aff)).toBe("Noam — 지금 소속");
    expect(authorCard.actions(aff).map((a) => [a.label, a.local ?? null])).toEqual([
      ["출처 넣기", "affiliation-source"], ["모름으로 두기", null], ["다시 찾기", null],
    ]);
  });
  it("출처 넣기 제출 → affiliation {action:\"source\", name, url, quote} · 되돌리기 없음 · 서버가 못 찾으면 그 까닭이 오류", async () => {
    let fail = false;
    const calls: Call[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), body: JSON.parse(String(init.body)) });
      return fail
        ? new Response(JSON.stringify({ error: "확인하지 못했습니다 — 페이지에서 그 문장을 찾지 못함" }), { status: 422 })
        : new Response(JSON.stringify({ ok: true, revisionId: "r", currentAffiliation: "Google" }), { status: 200 });
    }));
    const input = { name: "Google", url: "https://noamshazeer.com/", quote: "I returned to Google" };
    const r = await submitSource(aff, input);
    expect(r).toEqual({ ok: true, summary: "Noam — 지금 소속 Google(출처 확인)" });
    expect(calls).toEqual([{ url: "/api/authors/a2/affiliation", method: "POST", body: { action: "source", ...input } }]);
    fail = true;
    expect(await submitSource(aff, input)).toEqual({ ok: false, error: "확인하지 못했습니다 — 페이지에서 그 문장을 찾지 못함" });
  });
  it("모름으로 두기 → {action:\"unknown\"} · 되돌리기 → {action:\"unknown\", undo:true}", async () => {
    const calls = stubFetch(() => ({ ok: true, revisionId: "r" }));
    const r = await runOf(authorCard.actions(aff)[1]);
    expect(r).toMatchObject({ ok: true, summary: "Noam — 지금 소속 모름으로 둠" });
    expect(await undoOf(r)).toEqual({ ok: true });
    expect(calls).toEqual([
      { url: "/api/authors/a2/affiliation", method: "POST", body: { action: "unknown" } },
      { url: "/api/authors/a2/affiliation", method: "POST", body: { action: "unknown", undo: true } },
    ]);
  });
  it("다시 찾기 → 갱신 요청 refresh(본문 없음) · 되돌리기 없음", async () => {
    const calls = stubFetch(() => ({ ok: true }));
    const r = await runOf(authorCard.actions(aff)[2]);
    expect(r).toMatchObject({ ok: true, summary: "Noam — 지금 소속 다시 찾기 요청(다음 회차)" });
    expect((r as { undo?: unknown }).undo).toBeUndefined();
    expect(calls).toEqual([{ url: "/api/authors/a2/refresh", method: "POST", body: undefined }]);
  });
});
