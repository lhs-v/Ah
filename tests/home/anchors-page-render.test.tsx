/** /anchors 앵커 관리 페이지 표시층(AnchorsPageView) 정적 렌더 — 상태만 받는다(router·fetch 없음). 범례 렌더 테스트와 같은 관례. */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AnchorsPageView, type AnchorsPageViewProps } from "@/app/anchors/anchors-client";
import type { AnchorPreview, AnchorsState } from "@/app/anchor-ui";
import type { PaletteItem } from "@/app/api/palette/route";
import { ANCHOR_HUES } from "@/anchors/palette";
import { ANCHOR_MAX } from "@/anchors/vocab";

const noop = () => {};
const stat = (id: string, name: string, position: number, over: Partial<AnchorsState["anchors"][number]> = {}) =>
  ({ id, name, slug: name.toLowerCase(), kind: "task" as const, position, hue: ANCHOR_HUES[position], count: 10, ambiguous: 0, noMaterial: false, ...over });
const proposal = { kind: "method" as const, entityId: "m1", name: "Chain of Thought", slug: "cot", residualCount: 4, linkedCount: 6 };
const state2: AnchorsState = {
  anchors: [stat("a", "Reasoning", 0, { ambiguous: 3 }), stat("b", "Agents", 1, { kind: "method", noMaterial: true, count: 0 })],
  overlaps: [{ a: "a", b: "b", sim: 0.9 }], proposals: [proposal], residualCount: 30, paperCount: 96,
};
const preview: AnchorPreview = {
  name: "Chain of Thought", kind: "method", entityId: "m1", candidateCount: 12, residualBefore: 30, residualAfter: 21,
  overlaps: [{ withId: "a", withName: "Reasoning", sim: 0.834, warn: true }], full: false, noMaterial: false,
};
const base: AnchorsPageViewProps = {
  state: state2, busy: false, msg: null, query: "", hits: null, selected: null, preview: null, previewMsg: null,
  onMove: noop, onRemove: noop, onQuery: noop, onPick: noop, onPromote: noop,
};
const render = (over: Partial<AnchorsPageViewProps> = {}) => renderToStaticMarkup(<AnchorsPageView {...base} {...over} />);
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("AnchorsPageView", () => {
  it("머리 — Anchors(앵커) N/6 + 한 줄 설명 · 잔여", () => {
    const html = render();
    expect(html).toContain(`Anchors(앵커) 2/${ANCHOR_MAX}`);
    expect(html).toContain(`앵커는 내 서재를 읽는 기준 ≤${ANCHOR_MAX} — 개념·태스크 어느 쪽이든, 순서가 곧 색`);
    expect(html).toContain("잔여 30/96편");
  });

  it(`현재 앵커 ${ANCHOR_MAX}칸 — 행(색점·엔티티 링크·종류 칩·편수·애매·▲▼·내리기) + 빈 칸 "비어 있음" · 재료 없음 · 겹침 경고 한 줄`, () => {
    const html = render();
    expect(count(html, /data-anchor-slot=/g)).toBe(ANCHOR_MAX);
    expect(count(html, /비어 있음/g)).toBe(ANCHOR_MAX - 2);
    expect(html).toContain('href="/tasks/reasoning?from=%2Fanchors"');
    expect(html).toContain('href="/concepts/agents?from=%2Fanchors"');
    expect(html).toContain(ANCHOR_HUES[0]);
    expect(html).toContain(">태스크<");
    expect(html).toContain(">개념<");
    expect(html).toContain("10편");
    expect(html).toContain("애매 3");
    expect(html).toContain("재료 없음");
    expect(count(html, /aria-label="위로" disabled/g)).toBe(1);
    expect(count(html, /aria-label="아래로" disabled/g)).toBe(1);
    expect(count(html, />내리기</g)).toBe(2);
    expect(html).toContain("⚠ Reasoning과 Agents는 거의 같은 주제입니다");
    expect(html).toContain("현재 앵커 · 색 순서");
    expect(html).toContain("▲▼로 바꾸면 앵커 색이 바뀝니다. 하늘의 자리는 인용으로 정해 따로 둡니다.");
  });

  it("대상이 사라진 앵커 — 링크·순서 버튼 없이 [삭제된 태스크]와 [내리기]", () => {
    const html = render({ state: { ...state2, anchors: [stat("g", "(삭제된 태스크)", 0, { slug: "", noMaterial: true, count: 0 })], overlaps: [] } });
    expect(html).toContain("[삭제된 태스크]");
    expect(html).not.toContain('aria-label="위로"');
    expect(html).toContain(">내리기<");
  });

  it("후보 — 검색 입력 · 승격 제안(현행 문구) · 검색 결과(이미 앵커인 것 제외) · 결과 없음", () => {
    const hits: PaletteItem[] = [
      { id: "task:reasoning", type: "task", label: "Reasoning", sub: "태스크 · 10편", href: "/tasks/reasoning", title: "Reasoning", alias: "reasoning", entityId: "t-r" },
      { id: "concept:rope", type: "concept", label: "RoPE", sub: "개념 · 3편", href: "/concepts/rope", title: "RoPE", alias: "rope", entityId: "m-rope" },
    ];
    const html = render({ query: "ro", hits });
    expect(html).toContain('value="ro"');
    expect(html).toContain("승격 제안(태스크 먼저 · 잔여에 든 비율 순 · 편수가 적으면 낮춰 셈)");
    expect(html).toContain("Chain of Thought");
    expect(html).toContain("개념 · 잔여 4/6편");
    expect(html).toContain("Chain of Thought가 걸린 논문 6편 중 4편이 어느 앵커에도 들지 않았습니다");
    expect(html).toContain("RoPE");
    expect(html).toContain("개념 · 3편");
    expect(html).not.toContain("태스크 · 10편"); // Reasoning은 이미 앵커
    expect(render({ query: "zz", hits: [] })).toContain("결과 없음");
  });

  it("미리보기 줄 — 후보 이름 + '소속 K편 · 잔여 N → M · 겹침: X 0.83 ⚠' + [올리기] 활성", () => {
    const html = render({ selected: { kind: "method", entityId: "m1", name: "Chain of Thought", slug: "cot" }, preview });
    expect(html).toContain("소속 12편 · 잔여 30 → 21 · 겹침: Reasoning 0.83 ⚠");
    expect(html).toContain('href="/concepts/cot?from=%2Fanchors"');
    expect(html).toMatch(/<button[^>]*data-anchor-promote="true"[^>]*>올리기</);
    expect(html).not.toMatch(/data-anchor-promote="true"[^>]*disabled/);
    expect(html).not.toContain("먼저 하나를 내리세요");
  });

  it("full(6개) — [올리기] 비활성 + '먼저 하나를 내리세요' · 미리보기 오류 문구", () => {
    const six = Array.from({ length: ANCHOR_MAX }, (_, i) => stat(`a${i}`, `A${i}`, i));
    const html = render({
      state: { ...state2, anchors: six, overlaps: [] },
      selected: { kind: "method", entityId: "m1", name: "Chain of Thought", slug: "cot" }, preview: { ...preview, full: true },
    });
    expect(html).toContain(`Anchors(앵커) ${ANCHOR_MAX}/${ANCHOR_MAX}`);
    expect(html).not.toContain("비어 있음");
    expect(html).toMatch(/data-anchor-promote="true"[^>]*disabled/);
    expect(html).toContain("먼저 하나를 내리세요");
    const err = render({ selected: { kind: "task", entityId: "t1", name: "X", slug: "x" }, previewMsg: "이미 앵커입니다" });
    expect(err).toContain("이미 앵커입니다");
  });

  it("점검(군집 탭에서 옮겨 온 것 — 지도 보기 구조 2026-11-18) — 하늘에서 이웃한 순서 · 거의 같은 앵커(사이 별 수) · 애매한 별(쌍마다 · 지도 링크) · 잔여 구성(지도 링크)", () => {
    const html = render({
      state: {
        ...state2,
        sky: { ids: ["b", "a"], change: null },
        review: {
          between: [{ a: "a", b: "b", papers: [{ id: "p-1", title: "Generative Agents", year: 2023 }, { id: "p-2", title: "MemGPT", year: null }] }],
          residualByTask: [
            { slug: "speaker-diarization", name: "Speaker Diarization", count: 19 },
            { slug: null, name: null, count: 25 },
            ...Array.from({ length: 12 }, (_, i) => ({ slug: `t${i}`, name: `Task ${i}`, count: 1 })),
          ],
        },
      },
    });
    expect(html).toContain("하늘에서 이웃한 순서: Agents → Reasoning → 잔여 — 서로 인용이 많은 앵커끼리 이웃합니다.");
    expect(html).toContain("거의 같은 앵커");
    expect(html).toContain("⚠ Reasoning과 Agents는 거의 같은 주제입니다 · 두 앵커 사이 별 2편 — 합칠지 살펴보세요");
    expect(html).toContain("애매한 별 2편 — 두 앵커 사이에 걸친 별");
    expect(count(html, /data-between-pair=""/g)).toBe(1);
    expect(html).toContain('href="/graph?focus=p-1&amp;from=%2Fanchors"');
    expect(html).toContain("연도 없음 · ");
    expect(html).toContain("잔여 구성 — 어느 앵커에도 들지 않은 논문 30편의 주 태스크");
    expect(html).toContain('href="/graph?task=speaker-diarization&amp;from=%2Fanchors"');
    expect(html).toContain('href="/graph?task=_misc&amp;from=%2Fanchors"'); // 주 태스크 없음 = 계보의 가상 칸
    expect(html).toContain("주 태스크 없음");
    expect(html).toContain("2개 더 보기"); // 앞 SECTION_ROW_LIMIT(12)줄 뒤로 접는다
  });

  it("하늘 순서·점검 목록이 없으면(지도 범례 응답 모양) 그 줄들을 그리지 않는다", () => {
    const html = render();
    expect(html).not.toContain("하늘에서 이웃한 순서");
    expect(html).not.toContain("애매한 별");
    expect(html).not.toContain("잔여 구성");
  });
});
