/**
 * 저자 페이지 블록 컴포넌트 정적 렌더(저자 스펙 §9 8블록 중 순수 렌더 경계) — entity-lane-chips-render와 같은 기법
 * (renderToStaticMarkup + AppRouterContext 스텁). /authors/[slug]/page.tsx·/authors/page.tsx는 async 서버
 * 컴포넌트라 정적 렌더가 안 돼, 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ProfileAuthorTable } from "@/app/authors/profile-author-table";
import type { AuthorListItem } from "@/classify/lens-queries";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;
function render(el: ReactElement) {
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
}
const at = new Date("2026-09-10T03:00:00Z");

describe("ProfileAuthorTable — /authors '프로필 저자(서재 3편+)' 표", () => {
  const row: AuthorListItem = {
    authorId: "00000000-0000-4000-8000-000000000001", slug: "ilya-sutskever", name: "Ilya Sutskever",
    libraryPaperCount: 8, hIndex: 74, identityVerdict: "confirmed", verifyAttempts: 0, lastReviewedAt: at, refreshRequestedAt: null,
  };
  it("이름 → /authors/<slug>?from=/authors · 편수·h·배지 '확인됨'·마지막 갱신 시각", () => {
    const html = render(<ProfileAuthorTable rows={[row]} />);
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/authors")}"`);
    expect(html).toContain(">8<");
    expect(html).toContain(">74<");
    expect(html).toContain("확인됨");
    expect(html).not.toContain("갱신 요청됨");
  });
  it("미검증(null)은 '미검증' · 요청 중이면 '● 갱신 요청됨' 점 · attempts≥3이면 '3회 실패'", () => {
    const html = render(<ProfileAuthorTable rows={[{ ...row, identityVerdict: null, refreshRequestedAt: at, verifyAttempts: 3, lastReviewedAt: null }]} />);
    expect(html).toContain("미검증");
    expect(html).toContain("● 갱신 요청됨");
    expect(html).toContain("3회 실패");
  });
  it("0명이면 안내 한 줄만(표 없음)", () => {
    const html = render(<ProfileAuthorTable rows={[]} />);
    expect(html).toContain("아직 서재 3편+ 저자가 없습니다");
    expect(html).not.toContain("<table");
  });
});
