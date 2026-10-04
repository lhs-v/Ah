/**
 * 개념 제안·소속 표기 카드의 요청 배선 — card-wiring.test.ts와 같은 fetch 스텁 기법(정적 렌더는 버튼 글자만 본다).
 *   concept: 적용 {apply:true} · 무시 {dismiss:true} · 무시 되돌리기 {undismiss:true} · 병합/개명 적용 되돌리기
 *            /api/concepts/${methodId}/revert {revisionId} · 분리·폐기 적용은 되돌리기 없음
 *   alias:   재지정 폼 [적용] → PATCH aliases/[raw](기관 id·새 기관) · 기관 아님 {institutionId:null} · 다시 자동 처리
 *            repromote {raws:[raw]}(되돌리기 없음) · 되돌리기 → aliases/[raw]/revert {revisionId}(PATCH 응답의 원장 행)
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { conceptCard } from "@/app/inbox/concept-card";
import { aliasCard, reassign } from "@/app/inbox/alias-card";
import type { ConceptItem } from "@/inbox/load-concept";
import type { AliasItem } from "@/inbox/load-alias";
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

// methodId·revisionId를 서로 다른 값으로 — 되돌리기 경로·본문에서 뒤바뀌면 실패한다.
const merge: ConceptItem = {
  revisionId: "rev-1", methodId: "meth-1", methodName: "Self Attn", pageHref: "/concepts/self-attn",
  action: "merge", reason: null, guard: null, after: { kind: "merge", toName: "Attention", toHref: "/concepts/attention" },
  paperCount: 1, movedCount: 1,
};
const rename: ConceptItem = { ...merge, action: "rename", after: { kind: "rename", name: "SA" }, movedCount: null };
const split: ConceptItem = { ...merge, action: "split", after: { kind: "split", parts: [] }, movedCount: null };
const discard: ConceptItem = { ...merge, action: "discard", after: { kind: "discard" }, movedCount: null };

describe("개념 제안 카드 배선", () => {
  for (const it0 of [merge, rename]) {
    it(`${it0.action} 적용 → {apply:true} · 되돌리기 → /api/concepts/[methodId]/revert {revisionId}`, async () => {
      const calls = stubFetch();
      const [apply] = conceptCard.actions(it0);
      expect(apply.label).toBe("적용");
      expect(apply.irreversible).toBe(false);
      const r = await runOf(apply);
      expect(r).toMatchObject({ ok: true });
      expect((r as { summary: string }).summary).toContain("제안은 다음 큐레이션에서 다시 온다");
      expect(await undoOf(r)).toEqual({ ok: true });
      expect(calls).toEqual([
        { url: "/api/concepts/proposals/rev-1", method: "POST", body: { apply: true } },
        { url: "/api/concepts/meth-1/revert", method: "POST", body: { revisionId: "rev-1" } },
      ]);
    });
  }
  it("분리·폐기 적용 → {apply:true}, 되돌릴 수 없음(행동 표시 + 되돌리기 없음)", async () => {
    for (const it0 of [split, discard]) {
      const calls = stubFetch();
      const [apply] = conceptCard.actions(it0);
      expect(apply.irreversible).toBe(true);
      const r = await runOf(apply);
      expect((r as { undo?: unknown }).undo).toBeUndefined();
      expect(calls).toEqual([{ url: "/api/concepts/proposals/rev-1", method: "POST", body: { apply: true } }]);
    }
  });
  it("무시 → {dismiss:true} · 되돌리기 → 같은 API {undismiss:true}", async () => {
    const calls = stubFetch();
    const dismiss = conceptCard.actions(merge)[1];
    expect(dismiss.label).toBe("무시");
    expect(await undoOf(await runOf(dismiss))).toEqual({ ok: true });
    expect(calls).toEqual([
      { url: "/api/concepts/proposals/rev-1", method: "POST", body: { dismiss: true } },
      { url: "/api/concepts/proposals/rev-1", method: "POST", body: { undismiss: true } },
    ]);
  });
});

const alias: AliasItem = {
  raw: "Lab X/50%", layer: "author_affiliation", decidedAt: null, verifyAttempts: 3, papers: [], paperCount: 0, options: [],
};
const aliasPath = `/api/institutions/aliases/${encodeURIComponent("Lab X/50%")}`;

describe("소속 표기 카드 배선", () => {
  it("행동 1·2는 local(폼 손잡이) — 요청을 보내지 않는다", () => {
    const [pick, fresh] = aliasCard.actions(alias);
    expect([pick.local, fresh.local]).toEqual(["pick", "new"]);
  });
  it("재지정 폼 [적용](기존 기관) → PATCH {institutionId} · 되돌리기 → revert {revisionId}(그 결정의 원장 행 — S4)", async () => {
    const calls = stubFetch(() => ({ ok: true, revisionId: "rev-a" }));
    const r = await reassign(alias, { institutionId: "inst-1" }, "Google");
    expect(r).toMatchObject({ ok: true, summary: '"Lab X/50%" → Google' });
    await undoOf(r);
    expect(calls).toEqual([
      { url: aliasPath, method: "PATCH", body: { institutionId: "inst-1" } },
      { url: `${aliasPath}/revert`, method: "POST", body: { revisionId: "rev-a" } },
    ]);
  });
  it("PATCH 응답에 revisionId가 없으면(옛 응답) 본문 없이 — 서버가 최신 행을 고른다", async () => {
    const calls = stubFetch();
    await undoOf(await reassign(alias, { institutionId: "inst-1" }, "Google"));
    expect(calls[1]).toEqual({ url: `${aliasPath}/revert`, method: "POST", body: undefined });
  });
  it("재지정 폼 [적용](새 기관) → PATCH {newInstitution}", async () => {
    const calls = stubFetch();
    await reassign(alias, { newInstitution: { name: "Fresh Lab", parentSlug: null } }, "Fresh Lab");
    expect(calls).toEqual([{ url: aliasPath, method: "PATCH", body: { newInstitution: { name: "Fresh Lab", parentSlug: null } } }]);
  });
  it("기관 아님 → PATCH {institutionId:null} · 되돌리기 → revert {revisionId}", async () => {
    const calls = stubFetch(() => ({ ok: true, revisionId: "rev-b" }));
    const a = aliasCard.actions(alias)[2];
    expect(a.label).toBe("기관 아님");
    await undoOf(await runOf(a));
    expect(calls).toEqual([
      { url: aliasPath, method: "PATCH", body: { institutionId: null } },
      { url: `${aliasPath}/revert`, method: "POST", body: { revisionId: "rev-b" } },
    ]);
  });
  it("다시 자동 처리 → repromote {raws:[raw]}, 되돌릴 수 없음", async () => {
    const calls = stubFetch(() => ({ ok: true, count: 1 }));
    const a = aliasCard.actions(alias)[3];
    expect([a.label, a.irreversible]).toEqual(["다시 자동 처리", true]);
    const r = await runOf(a);
    expect((r as { undo?: unknown }).undo).toBeUndefined();
    expect(calls).toEqual([{ url: "/api/institutions/aliases/repromote", method: "POST", body: { raws: ["Lab X/50%"] } }]);
  });
});
