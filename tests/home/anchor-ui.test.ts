/**
 * 앵커 토글의 순수층(앵커 묶음 §3 엔티티 페이지 토글) — 서버가 props를 계산하고(listAnchors 행 → 상태 3),
 * 클라가 같은 규칙으로 라벨·비활성·안내를 고른다. 캔버스·fetch 없음.
 */
import { describe, it, expect } from "vitest";
import { ANCHOR_MAX } from "@/anchors/vocab";
import {
  ANCHOR_FULL_HINT, ANCHOR_GONE_LABEL, anchorEntityHref, anchorErrorText, anchorMutate, anchorToggleProps, anchorToggleView,
  legendRowState, moveInOrder, overlapLines, paletteAnchorKind, previewLine,
} from "@/app/anchor-ui";
import type { AnchorStat } from "@/anchors/assign";

const row = (i: number, kind: "method" | "task" = "task") =>
  ({ id: `a${i}`, kind, entityId: `e${i}` });

describe("anchorToggleProps — listAnchors 행 → 토글 상태", () => {
  it("이 엔티티의 앵커 행이 있으면 anchorId · kind까지 같아야 같은 앵커다(같은 uuid의 다른 kind는 남)", () => {
    const rows = [row(1, "method"), { id: "a2", kind: "task" as const, entityId: "e1" }];
    expect(anchorToggleProps(rows, "method", "e1")).toEqual({ kind: "method", entityId: "e1", anchorId: "a1", full: false });
    expect(anchorToggleProps(rows, "task", "e9")).toEqual({ kind: "task", entityId: "e9", anchorId: null, full: false });
  });
  it(`행이 ${ANCHOR_MAX}개면 full`, () => {
    const rows = Array.from({ length: ANCHOR_MAX }, (_, i) => row(i));
    expect(anchorToggleProps(rows, "task", "zz").full).toBe(true);
    expect(anchorToggleProps(rows.slice(1), "task", "zz").full).toBe(false);
  });
});

describe("anchorToggleView — 상태 3", () => {
  it("앵커 아님·여유 → 올리기(활성·안내 없음)", () => {
    expect(anchorToggleView({ kind: "task", entityId: "e", anchorId: null, full: false }))
      .toEqual({ action: "add", label: "앵커로 올리기", disabled: false, hint: null });
  });
  it("앵커임 → 내리기(full이어도 활성)", () => {
    expect(anchorToggleView({ kind: "method", entityId: "e", anchorId: "a1", full: true }))
      .toEqual({ action: "remove", label: "앵커에서 내리기", disabled: false, hint: null });
  });
  it("앵커 아님·full → 올리기 비활성 + /anchors 안내", () => {
    const v = anchorToggleView({ kind: "task", entityId: "e", anchorId: null, full: true });
    expect(v).toEqual({ action: "add", label: "앵커로 올리기", disabled: true, hint: ANCHOR_FULL_HINT });
    expect(ANCHOR_FULL_HINT).toBe(`앵커 ${ANCHOR_MAX}개 — 앵커 관리에서 하나 내리세요`);
  });
});

describe("anchorErrorText — API 코드 → 사람 말", () => {
  it("limit·duplicate·not_found는 고정 문구, 그 밖은 그대로", () => {
    expect(anchorErrorText("limit")).toBe(ANCHOR_FULL_HINT);
    expect(anchorErrorText("duplicate")).toBe("이미 앵커입니다");
    expect(anchorErrorText("already_anchor")).toBe("이미 앵커입니다"); // 미리보기 409(/anchors)
    expect(anchorErrorText("not_found")).toBe("대상을 찾지 못했습니다 — 병합·폐기됐거나 이미 내려졌을 수 있습니다");
    expect(anchorErrorText("mismatch")).toBe("앵커 목록이 다른 곳에서 바뀌었습니다 — 새로 읽어 다시 시도하세요");
    expect(anchorErrorText("요청 실패 (HTTP 500)")).toBe("요청 실패 (HTTP 500)");
  });
});

describe("anchorMutate — 범례 변경 한 번의 순서(오류 문구 → 재조회)", () => {
  it("실패 — 사람 말 문구를 먼저 알리고, 그다음 목록을 다시 읽는다(낡은 목록이 실패 원인일 수 있다) · false", async () => {
    const log: string[] = [];
    const ok = await anchorMutate(async () => ({ ok: false, error: "mismatch", status: 409, data: null }), {
      onError: (m) => { log.push(`error:${m}`); },
      reload: async () => { log.push("reload"); },
    });
    expect(ok).toBe(false);
    expect(log).toEqual(["error:앵커 목록이 다른 곳에서 바뀌었습니다 — 새로 읽어 다시 시도하세요", "reload"]);
  });

  it("성공 — 문구 없이 재조회 한 번 · true", async () => {
    const log: string[] = [];
    const ok = await anchorMutate(async () => ({ ok: true, data: {}, status: 200 }), {
      onError: (m) => { log.push(`error:${m}`); },
      reload: async () => { log.push("reload"); },
    });
    expect(ok).toBe(true);
    expect(log).toEqual(["reload"]);
  });
});

describe("범례 순수층(T7)", () => {
  const stat = (over: Partial<AnchorStat>): AnchorStat =>
    ({ id: "a", name: "Reasoning", slug: "reasoning", kind: "task", position: 0, hue: "#6f9dff", count: 3, ambiguous: 0, noMaterial: false, ...over });

  it("moveInOrder — 이웃과 자리 바꿈, 끝에서 밖으로·모르는 id는 그대로", () => {
    expect(moveInOrder(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveInOrder(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moveInOrder(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(moveInOrder(["a", "b"], "zz", 1)).toEqual(["a", "b"]);
  });

  it("overlapLines — 앵커 이름 쌍을 쉬운 말로(옛 \"A ↔ B 거의 같은 축(0.91)\" — \"축\"은 내부 말, 수는 줄의 title로 · 지도 보기 구조 2026-11-18) · 조사는 이름 끝소리", () => {
    const anchors = [stat({ id: "x", name: "Reasoning" }), stat({ id: "y", name: "LLM" }), stat({ id: "z", name: "Agent Memory" })];
    expect(overlapLines({ anchors, overlaps: [{ a: "x", b: "y", sim: 0.912 }, { a: "z", b: "x", sim: 0.85 }] }))
      .toEqual(["Reasoning과 LLM은 거의 같은 주제입니다", "Agent Memory와 Reasoning은 거의 같은 주제입니다"]);
  });

  it("anchorEntityHref·legendRowState — 삭제된 대상(slug '')은 링크 없음·gone, 재료 0은 empty(M21)", () => {
    expect(anchorEntityHref("method", "cot")).toBe("/concepts/cot");
    expect(anchorEntityHref("task", "reasoning")).toBe("/tasks/reasoning");
    expect(anchorEntityHref("method", "")).toBeNull();
    expect(legendRowState(stat({ slug: "", name: "(삭제된 개념)", kind: "method", noMaterial: true, count: 0 }))).toBe("gone");
    expect(legendRowState(stat({ noMaterial: true, count: 0 }))).toBe("empty");
    expect(legendRowState(stat({}))).toBe("live");
    expect(ANCHOR_GONE_LABEL).toEqual({ method: "[삭제된 개념]", task: "[삭제된 태스크]" });
  });
});

describe("/anchors 미리보기 순수층", () => {
  const base = { candidateCount: 12, residualBefore: 30, residualAfter: 21, overlaps: [], noMaterial: false };
  it("previewLine — 소속·잔여 변화 · 가장 가까운 앵커 하나의 겹침(⚠는 warn만)", () => {
    expect(previewLine(base)).toBe("소속 12편 · 잔여 30 → 21");
    const overlaps = [{ withId: "a", withName: "Reasoning", sim: 0.834, warn: true }, { withId: "b", withName: "Vision", sim: 0.1, warn: false }];
    expect(previewLine({ ...base, overlaps })).toBe("소속 12편 · 잔여 30 → 21 · 겹침: Reasoning 0.83 ⚠");
    expect(previewLine({ ...base, overlaps: overlaps.slice(1) })).toBe("소속 12편 · 잔여 30 → 21 · 겹침: Vision 0.10");
    expect(previewLine({ ...base, candidateCount: 0, residualAfter: 30, noMaterial: true })).toBe("소속 0편(재료 없음) · 잔여 30 → 30");
  });
  it("paletteAnchorKind — 개념 = method · 태스크 = task · 그 밖 null", () => {
    expect([paletteAnchorKind("concept"), paletteAnchorKind("task"), paletteAnchorKind("author")]).toEqual(["method", "task", null]);
  });
});
