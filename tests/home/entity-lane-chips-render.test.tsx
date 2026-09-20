/**
 * 허브 헤더 레인 칩(EntityLaneChips) 정적 렌더 — entity-feed-render.test.tsx와 같은 기법
 * (renderToStaticMarkup + AppRouterContext 스텁, 신규 의존성 0). papers/[id]/page.tsx는 async 서버
 * 컴포넌트라 정적 렌더가 안 돼, 레인을 컴포넌트로 분리한 경계(E-Task 4 · 스펙 §5)가 곧 테스트
 * 경계다. 여기서 잡는 계약 셋:
 *   ① 3레인 동형 — 라벨·칩 텍스트·href가 props 한 벌로 선다. href는 ENTITY_PAGE_HREF 파생
 *      (하드코딩 3벌 제거의 증명 — 테스트가 테이블을 직접 꽂아 배선까지 못박는다).
 *   ② 빈 레인은 블록 자체 생략 — 라벨조차 없다(JSX 가드는 렌더까지 봐야 닫힌다).
 *   ③ task 칩 비대칭의 표면화 — title은 호출부 소유 필드라 컴포넌트가 접미를 만들지도 지우지도
 *      않고(분야 레인엔 "· 분야"가 없고 개념·벤치마크엔 "· 개념"류가 있는 건 호출부의 몫),
 *      교차분야 색점(dot)도 항목 필드로만 선다 — 숨은 kind 분기 금지(E-Task 1 리뷰 확정).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { EntityLaneChips, type LaneChipItem } from "@/app/papers/[id]/entity-lane-chips";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

function render(props: {
  label: string;
  href: (slug: string) => string;
  variant: "solid" | "dashed";
  items: LaneChipItem[];
}) {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <EntityLaneChips {...props} />
    </AppRouterContext.Provider>,
  );
}

describe("EntityLaneChips", () => {
  it("분야 레인 — 라벨·칩 텍스트·/tasks/<slug> href(ENTITY_PAGE_HREF.task)·실선 문법", () => {
    const html = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t1", slug: "language-modelling", name: "Language Modelling", title: "Language Modelling" }],
    });
    expect(html).toContain("분야");
    expect(html).toContain("Language Modelling");
    expect(html).toContain('href="/tasks/language-modelling"');
    // 실선 pill 문법(1px solid) — 개념·벤치마크의 점선과 구분되는 task 레인 시각.
    expect(html).toContain("1px solid var(--border)");
    expect(html).not.toContain("1px dashed");
  });

  it("개념·벤치마크 레인 — 목적지(href 빌더)만 다른 완전 동형(점선 문법)", () => {
    const concept = render({
      label: "개념",
      href: ENTITY_PAGE_HREF.method,
      variant: "dashed",
      items: [{ key: "m1", slug: "softmax", name: "Softmax", title: "Softmax · 개념" }],
    });
    const bench = render({
      label: "벤치마크",
      href: ENTITY_PAGE_HREF.benchmark,
      variant: "dashed",
      items: [{ key: "b1", slug: "aime-2024", name: "AIME 2024", title: "AIME 2024 · 벤치마크" }],
    });
    expect(concept).toContain('href="/concepts/softmax"');
    expect(bench).toContain('href="/benchmarks/aime-2024"');
    expect(concept).toContain("1px dashed var(--border)");
    expect(bench).toContain("1px dashed var(--border)");
    // 동형의 실증: 두 렌더는 라벨·항목·href를 서로 치환하면 문자열까지 일치해야 한다.
    expect(concept.replaceAll("개념", "벤치마크").replaceAll("/concepts/softmax", "/benchmarks/aime-2024")
      .replaceAll("Softmax", "AIME 2024")).toBe(bench);
  });

  it("title은 호출부 소유 — 컴포넌트는 접미를 만들지도 지우지도 않는다(task 비대칭의 표면화)", () => {
    // 교차분야 title(page.tsx가 조립 — "· 분야" 접미 없음)이 그대로 title·aria-label로 선다.
    const cross = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t1", slug: "speech", name: "Speech", title: "Speech · 음성 분야(교차)", dot: "#f59e0b" }],
    });
    expect(cross).toContain('title="Speech · 음성 분야(교차)"');
    expect(cross).toContain('aria-label="Speech · 음성 분야(교차)"');
    // 평시 task 칩: title=이름 그대로 — 개념 레인처럼 "· 개념"류 접미가 덧붙으면 여기서 빨갛다.
    const plain = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t2", slug: "speech", name: "Speech", title: "Speech" }],
    });
    expect(plain).toContain('title="Speech"');
    expect(plain).not.toContain("Speech ·");
  });

  it("교차분야 색점은 dot 필드로만 — 없는 항목엔 색점 자체가 없다", () => {
    const withDot = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t1", slug: "speech", name: "Speech", title: "Speech · 음성 분야(교차)", dot: "#f59e0b" }],
    });
    // 색점 시그니처(7px 원)와 hue — page.tsx의 crossDomain 분기가 항목 필드로 표면화된 결과.
    expect(withDot).toContain("width:7px");
    expect(withDot).toContain("#f59e0b");
    const without = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t2", slug: "speech", name: "Speech", title: "Speech" }],
    });
    expect(without).not.toContain("width:7px");
  });

  it("근거 배지는 badge 필드로만 — 없는 항목엔 배지가 없다(주 태스크 칩 전용 신호)", () => {
    const withBadge = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t1", slug: "speech", name: "Speech", title: "Speech", badge: "자동 · 노트 근거" }],
    });
    expect(withBadge).toContain("자동 · 노트 근거");
    const without = render({
      label: "분야",
      href: ENTITY_PAGE_HREF.task,
      variant: "solid",
      items: [{ key: "t2", slug: "speech", name: "Speech", title: "Speech" }],
    });
    expect(without).not.toContain("근거");
  });

  it("빈 레인은 블록 자체가 없다 — 라벨조차 렌더되지 않는다", () => {
    expect(render({ label: "개념", href: ENTITY_PAGE_HREF.method, variant: "dashed", items: [] })).toBe("");
  });
});
