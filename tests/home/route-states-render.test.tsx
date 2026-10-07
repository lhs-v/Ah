/** 라우트 단위 로딩·오류·404 화면(audit A95 · B5 항목 2) — 정적 렌더 계약. */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import Loading from "@/app/loading";
import RouteError from "@/app/error";
import NotFound from "@/app/not-found";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

describe("라우트 상태 화면", () => {
  it("loading — 한국어 한 줄·aria-busy", () => {
    const html = wrap(<Loading />);
    expect(html).toContain("불러오는 중…");
    expect(html).toContain('aria-busy="true"');
  });

  it("error — [다시 시도] 버튼 + 홈·운영 상태 링크, digest가 있으면 코드만 보인다(서버 메시지는 숨김)", () => {
    const err = Object.assign(new Error("db exploded: secret"), { digest: "abc123" });
    const html = wrap(<RouteError error={err} reset={() => {}} />);
    expect(html).toContain("다시 시도");
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/status"');
    expect(html).toContain("abc123");
    expect(html).not.toContain("secret");
  });

  it("error.tsx는 클라 컴포넌트이고 순수 import만 한다(next/link + 순수 상수 모듈 home-scale — 2묶음 5: 폭 CONTENT_MAX_W)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/error.tsx"), "utf8");
    expect(src.startsWith('"use client"')).toBe(true);
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual(["next/link", "@/app/home/home-scale"]);
  });

  it("not-found — 한국어 안내 + ⌘K 안내 + 홈·서재 링크", () => {
    const html = wrap(<NotFound />);
    expect(html).toContain("찾는 페이지가 없습니다");
    expect(html).toContain("⌘K");
    expect(html).toContain('href="/library"');
  });
});
