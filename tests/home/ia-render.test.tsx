/**
 * IA(감사 B5 항목 9 — 사용자 판정 2026-09-25): 렌즈 탭 6칸 · 운영 덱 되돌아가기 기본 목적지 /status ·
 * 서재 업로드 폼 → "업로드는 홈에서" 안내 한 줄.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import LensTabs, { LENSES } from "@/app/lens-tabs";
import { UploadAtHomeHint } from "@/app/library/upload-hint";
import { LibraryRefreshWhileProcessing, ProcessingRefresh } from "@/app/library/processing-refresh";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), "src", "app", p), "utf8");

describe("렌즈 탭 6칸", () => {
  it("Tasks·Concepts·Benchmarks·Venues·Authors·Institutions — 현재 칸만 aria-current", () => {
    expect(LENSES.map((l) => l.href)).toEqual(["/tasks", "/concepts", "/benchmarks", "/venues", "/authors", "/institutions"]);
    const html = wrap(<LensTabs current="benchmarks" />);
    for (const href of LENSES.map((l) => l.href)) expect(html).toContain(`href="${href}"`);
    expect(html.match(/aria-current="page"/g) ?? []).toHaveLength(1);
    expect(html.match(/<a[^>]*>Benchmarks</)?.[0]).toContain('aria-current="page"');
    expect(html).toContain(">Tasks<");
    expect(html).toContain(">Institutions<");
  });
  it("/benchmarks·/institutions 목록이 렌즈 탭을 단다", () => {
    expect(read("benchmarks/page.tsx")).toContain('<LensTabs current="benchmarks" />');
    expect(read("institutions/page.tsx")).toContain('<LensTabs current="institutions" />');
  });
});

describe("운영 덱 되돌아가기 기본 목적지 = /status(A93)", () => {
  it.each([
    ["reconcile/page.tsx", 'backTarget(new URLSearchParams(window.location.search).get("from"), "/status")'],
    ["venues/confirm/page.tsx", 'backTarget(new URLSearchParams(window.location.search).get("from"), "/status")'],
    ["inbox/journey-queue-client.tsx", 'backTarget(from, "/status")'],
    ["gaps/page.tsx", 'backTarget(from, "/status")'],
  ])("%s", (file, needle) => {
    expect(read(file)).toContain(needle);
  });
});

describe("서재 업로드 → 홈 독", () => {
  it("안내 한 줄이 홈으로 보낸다", () => {
    const html = wrap(<UploadAtHomeHint />);
    expect(html).toContain('href="/"');
    expect(html).toContain("업로드는");
  });
  it("서재 폼 파일이 없고 서재는 안내 한 줄을 쓴다", () => {
    expect(fs.existsSync(path.join(process.cwd(), "src", "app", "upload-form.tsx"))).toBe(false);
    expect(read("library/page.tsx")).toContain("<UploadAtHomeHint />");
  });
});

describe("서재 처리 중 폴링(감사 B5 리뷰 — 업로드 폼 삭제로 사라진 3초 새로 고침)", () => {
  it("처리 중 행이 있을 때만 폴러를 단다", () => {
    const on = LibraryRefreshWhileProcessing({ processing: true });
    expect(on && (on as React.ReactElement).type).toBe(ProcessingRefresh);
    expect(LibraryRefreshWhileProcessing({ processing: false })).toBeNull();
    // 폴러 자체는 화면에 아무것도 그리지 않는다
    expect(wrap(<LibraryRefreshWhileProcessing processing />)).toBe("");
  });
  it("서재가 처리 중 여부를 넘기고, 폴러는 언마운트 때 타이머를 지운다", () => {
    expect(read("library/page.tsx")).toContain('<LibraryRefreshWhileProcessing processing={rows.some((p) => p.status === "processing")} />');
    const src = read("library/processing-refresh.tsx");
    expect(src).toContain("setInterval(() => router.refresh(), 3000)");
    expect(src).toContain("return () => clearInterval(t)");
  });
});
