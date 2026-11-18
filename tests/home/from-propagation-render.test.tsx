/**
 * ?from= 발신 목록(audit A90·A92·B5 항목 1) — nav-back 규약의 발신부 렌더 계약.
 * 논문 허브 안의 논문→논문 링크(참고문헌·관계 탭)·엔티티 칩·앵커 범례·앵커 토글이 복귀처를 싣는다.
 * 수신 목록(개념·태스크·벤치마크 상세)은 nav-back.test.ts의 "수신 목록"이 소스로 잡는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { EntityLaneChips } from "@/app/papers/[id]/entity-lane-chips";
import { ReferencesTab } from "@/app/papers/[id]/references-tab";
import { RelationsTab } from "@/app/papers/[id]/relations-tab";
import { AnchorLegendView } from "@/app/graph/anchor-legend";
import { AnchorToggle } from "@/app/anchor-toggle";
import { anchorToggleProps } from "@/app/anchor-ui";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import type { ReferenceRow } from "@/citations/references-view";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const FROM_P1 = "from=%2Fpapers%2Fp1";

describe("?from 발신 — 논문 허브", () => {
  it("엔티티 칩은 from을 받으면 칩 href에 싣고, 안 받으면 원래 href 그대로", () => {
    const items = [{ key: "t1", slug: "qa", name: "QA", title: "QA" }];
    expect(wrap(<EntityLaneChips label="태스크" href={ENTITY_PAGE_HREF.task} variant="solid" items={items} from="/papers/p1" />))
      .toContain(`href="/tasks/qa?${FROM_P1}"`);
    expect(wrap(<EntityLaneChips label="태스크" href={ENTITY_PAGE_HREF.task} variant="solid" items={items} />))
      .toContain('href="/tasks/qa"');
  });

  it("참고문헌 탭의 보유 논문 링크가 이 논문으로 복귀처를 싣는다", () => {
    const row: ReferenceRow = {
      citedS2Id: null, citedArxivId: null, citedTitle: "Attention", citedYear: 2017, citedAuthors: [],
      citedCitationCount: null, citedOpenAccessPdfUrl: null, state: "in_corpus", corpusPaperId: "p2",
      tier: null, grade: 0, mentionCount: 0, influential: false, sections: [], source: "s2",
    };
    expect(wrap(<ReferencesTab rows={[row]} fromPath="/papers/p1" />)).toContain(`href="/papers/p2?${FROM_P1}"`);
  });

  it("관계 탭의 논문 링크·지도 점화가 이 논문으로 복귀처를 싣는다", () => {
    const rel = { paperId: "p3", title: "BERT", year: 2018, context: null, tier: null, grade: 0, influential: false, mentionCount: 0, sections: [] };
    const html = wrap(<RelationsTab paperId="p1" relations={{ origins: [rel], impacts: [] }} />);
    expect(html).toContain(`href="/papers/p3?${FROM_P1}"`);
    expect(html).toContain(`href="/graph?focus=p1&amp;${FROM_P1}"`);
  });
});

describe("?from 발신 — 앵커 범례·토글", () => {
  it("범례의 앵커·제안 링크가 지도 경로를 싣는다", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <AnchorLegendView
        state={{
          anchors: [{ id: "a", name: "Reasoning", slug: "reasoning", kind: "task", position: 0, hue: "#6f9dff", count: 3, ambiguous: 0, noMaterial: false }],
          overlaps: [], proposals: [{ kind: "method", entityId: "m1", name: "CoT", slug: "cot", residualCount: 2, linkedCount: 4 }], residualCount: 1, paperCount: 4,
        }}
        busy={false} msg={null} onMove={noop} onRemove={noop} onPromote={noop} from="/graph?mode=cluster"
      />,
    );
    expect(html).toContain('href="/tasks/reasoning?from=%2Fgraph%3Fmode%3Dcluster"');
    expect(html).toContain('href="/concepts/cot?from=%2Fgraph%3Fmode%3Dcluster"');
  });

  it("앵커 토글의 full 안내 — '앵커 관리 열기 →'가 엔티티 경로를 싣는다", () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, kind: "task" as const, entityId: `e${i}` }));
    const html = wrap(<AnchorToggle {...anchorToggleProps(rows, "method", "m9", "/concepts/cot")} />);
    expect(html).toContain("앵커 관리 열기 →");
    expect(html).toContain('href="/anchors?from=%2Fconcepts%2Fcot"');
    expect(html).not.toContain("/graph 열기");
  });
});
