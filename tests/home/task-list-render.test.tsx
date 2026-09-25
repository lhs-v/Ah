/**
 * /tasks 목록 본문(앵커 절 공용 부품 — 2026-09-25): 칩 줄·레일·sticky 절 머리·절당 12행·?sort=recent·?all=1(1편 태스크도 행으로).
 * page.tsx는 async라 본문을 동기 컴포넌트로 내렸고(concept-list-body와 같은 판단) 여기가 그 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { TaskListBody } from "@/app/tasks/task-list-body";
import type { TaskTreeArea, TaskTreeItem } from "@/classify/lens-queries";
import type { SectionView } from "@/app/anchor-sections";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { SECTION_ROW_LIMIT } from "@/anchors/vocab";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const task = (slug: string, count: number, lastYear: number | null = null, topTitle: string | null = null): TaskTreeItem => ({
  taskId: slug, slug, name: slug.toUpperCase(), count, topTitle, lastYear,
});

const anchors = [
  { id: "a0", name: "Reinforcement Learning", hue: ANCHOR_HUES[0] },
  { id: "a1", name: "Vision", hue: ANCHOR_HUES[1] }, // 소속 논문 없음 — 절도 없다
];
const tree: TaskTreeArea[] = [
  {
    key: "a0", anchorId: "a0", name: "Reinforcement Learning", hue: ANCHOR_HUES[0], count: 6,
    tasks: [task("old-big", 5, 2018, "Big Paper"), task("new-small", 2, 2025), task("lonely", 1, 2024)],
  },
  {
    key: RESIDUAL_ANCHOR.key, anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, count: 2,
    tasks: [task("seg", 2, 2020)],
  },
];

const render = (t: TaskTreeArea[], over: Partial<SectionView> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <TaskListBody tree={t} anchors={anchors} view={{ anchor: null, sort: "papers", all: false, ...over }} />
    </AppRouterContext.Provider>,
  );
const bodyOf = (html: string) => html.slice(html.indexOf("<section"), html.indexOf('class="anchor-rail-side"'));
const chip = (html: string, href: string) => {
  const i = html.indexOf(`href="${href}"`);
  return i < 0 ? "" : html.slice(html.lastIndexOf("<a", i), html.indexOf("</a>", i));
};

describe("TaskListBody", () => {
  it("절 머리(sticky·색점·이름·'태스크 N · M편') → 태스크 행(이름·편수·대표작) · 잔여 절은 꼬리", () => {
    const html = bodyOf(render(tree));
    expect(html).toContain("position:sticky");
    expect(html).toContain(`background:${ANCHOR_HUES[0]}`);
    expect(html).toContain("태스크 3 · 6편");
    expect(html).toContain('href="/tasks/old-big"');
    expect(html).toContain("Big Paper");
    expect(html.indexOf("Reinforcement Learning")).toBeLessThan(html.indexOf(`>${RESIDUAL_ANCHOR.name}<`));
  });

  it("칩 = 전체 → 앵커(position 순 — 태스크 0인 앵커는 흐리게) → 잔여 · 공통 칩은 없다", () => {
    const html = render(tree);
    expect(chip(html, "/tasks")).toContain(">4<"); // 태스크 3 + 1
    expect(chip(html, "/tasks?anchor=a0")).toContain(">3<");
    expect(chip(html, "/tasks?anchor=a1")).toContain("opacity:0.45");
    expect(chip(html, `/tasks?anchor=${RESIDUAL_ANCHOR.key}`)).toContain(">1<");
    expect(html).not.toContain("anchor=common");
    expect(html).toContain("태스크 4개"); // 요약(레일 + 좁은 화면 한 줄)
  });

  it("기본 = 2편 이상 행 + 1편 태스크 접힘 줄 · ?all=1이면 1편도 행으로", () => {
    const html = bodyOf(render(tree));
    expect(html).toContain("1편 태스크 1개");
    expect(html).toMatch(/<details[^>]*>.*href="\/tasks\/lonely"/s);
    const all = bodyOf(render(tree, { all: true }));
    expect(all).not.toContain("1편 태스크");
    expect(all).toMatch(/href="\/tasks\/lonely"[^>]*><div[^>]*><span[^>]*>LONELY<\/span><span[^>]*>1편</);
  });

  it("?sort=recent — 최근 연도 내림(편수순과 순서가 뒤집힌다)", () => {
    const byPapers = bodyOf(render(tree));
    expect(byPapers.indexOf("OLD-BIG")).toBeLessThan(byPapers.indexOf("NEW-SMALL"));
    const recent = bodyOf(render(tree, { sort: "recent", all: true }));
    expect(recent.indexOf("NEW-SMALL")).toBeLessThan(recent.indexOf("LONELY"));
    expect(recent.indexOf("LONELY")).toBeLessThan(recent.indexOf("OLD-BIG"));
  });

  it("?anchor= 필터면 그 절만 · 모르는 값이면 안내 + 칩 줄은 남는다(되돌아갈 길)", () => {
    const only = bodyOf(render(tree, { anchor: RESIDUAL_ANCHOR.key }));
    expect(only).toContain('href="/tasks/seg"');
    expect(only).not.toContain("OLD-BIG");
    const nope = render(tree, { anchor: "nope" });
    expect(nope).toContain("해당 앵커에 태스크가 없습니다");
    expect(nope).toContain('href="/tasks?anchor=a0"');
    expect(nope).toContain('href="/tasks"');
  });

  it(`절당 ${SECTION_ROW_LIMIT}행을 넘으면 '더 보기 N ▸'`, () => {
    const many: TaskTreeArea[] = [{ ...tree[0], tasks: Array.from({ length: SECTION_ROW_LIMIT + 3 }, (_, i) => task(`t${i}`, 2)) }];
    expect(bodyOf(render(many))).toContain("더 보기 3 ▸");
  });

  it("태스크 0이면 빈 안내만(레일 없음)", () => {
    const html = render([]);
    expect(html).toContain("아직 태스크에 걸린 논문이 없습니다");
    expect(html).not.toContain("anchor-rail");
  });
});
