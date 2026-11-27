/**
 * 전역 내비 우상단 유틸리티 자리(2026-10-20 사용자 결정) — "검색 ⌘K" 버튼 자리를 운영 상태 점으로.
 * 점 = 홈 경보 줄과 같은 판단(loadHomeAlert → navStatusOf), 링크 /status, 낱말 tKo("status") 병기.
 * ⌘K 단축키·"palette:open" 이벤트는 command-palette.tsx에 그대로(버튼이 없어도 열린다).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

vi.mock("next/navigation", () => ({ usePathname: () => "/library" }));
const loadHomeAlert = vi.fn();
vi.mock("@/spotlight/alerts", () => ({ loadHomeAlert: (...a: unknown[]) => loadHomeAlert(...a) }));

import Nav from "@/app/nav";
import { loadNavStatus, navStatusOf, resetNavStatusCache, NAV_STATUS_OK, NAV_STATUS_TTL_MS, type NavStatusTone } from "@/app/nav-status";
import { tKo } from "@/app/terms";
import type { HomeAlert } from "@/spotlight/alerts";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (tone: NavStatusTone, text: string) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <Nav inboxCount={0} statusTone={tone} statusText={text} />
    </AppRouterContext.Provider>,
  );
const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", ...p), "utf8");
const statusLink = (html: string) => html.match(/<a[^>]*href="\/status"[^>]*>.*?<\/a>/)?.[0] ?? "";

const alert = (over: Partial<HomeAlert>): HomeAlert => ({ severity: "action", label: "실패 중", text: "S2 · 마지막 성공 10-18", href: "/status/jobs", more: 0, ...over });

describe("Nav 상태 점", () => {
  it.each([
    ["ok", "var(--ok)"],
    ["warn", "var(--accent-gold)"],
    ["bad", "var(--err)"],
  ] as const)("%s → 점 색 %s · 링크 /status · 낱말 운영 상태", (tone, color) => {
    const link = statusLink(render(tone, "문구"));
    expect(link).not.toBe("");
    expect(link).toContain(`data-status-tone="${tone}"`);
    expect(link).toContain(`background:${color}`);
    // 낱말은 넓은 폭에서 보이고 600 아래에서는 점만 남는다(2026-11-27 Reflow — 이름은 aria-label·title에 그대로).
    expect(link).toContain(`<span class="gnav-status-label">${tKo("status")}</span></a>`);
    expect(link).toContain('title="문구"');
    expect(link).toContain(`aria-label="${tKo("status")} — 문구"`);
  });

  it("⌘K 버튼이 없다 — 바에 button·kbd·palette:open 없음", () => {
    const html = render("ok", NAV_STATUS_OK.text);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("⌘K");
    expect(read("app", "nav.tsx")).not.toContain('new CustomEvent("palette:open")');
  });

  it("5탭은 그대로", () => {
    const html = render("ok", NAV_STATUS_OK.text);
    for (const href of ["/", "/library", "/graph", "/inbox"]) expect(html).toContain(`href="${href}"`);
  });
});

describe("navStatusOf — 홈 경보 줄과 같은 판단", () => {
  it("경보 없음 → ok · 이상 없음", () => {
    expect(navStatusOf(null)).toEqual({ tone: "ok", text: "이상 없음" });
  });
  it("action → bad, info → warn, 문구는 홈 경보 줄 title 모양(외 N건 포함)", () => {
    expect(navStatusOf(alert({}))).toEqual({ tone: "bad", text: "실패 중 — S2 · 마지막 성공 10-18" });
    expect(navStatusOf(alert({ severity: "info", label: "참고", text: "데몬 응답이 늦습니다", more: 2 }))).toEqual({
      tone: "warn", text: "참고 — 데몬 응답이 늦습니다 · 외 2건",
    });
  });
});

describe("loadNavStatus — 60초 모듈 캐시 · 실패는 ok", () => {
  beforeEach(() => {
    resetNavStatusCache();
    loadHomeAlert.mockReset();
  });
  const db = {} as never;
  it("60초 안에는 다시 읽지 않고, 지나면 다시 읽는다", async () => {
    loadHomeAlert.mockResolvedValue(alert({}));
    const t0 = new Date("2026-10-20T00:00:00Z");
    expect((await loadNavStatus(db, t0)).tone).toBe("bad");
    loadHomeAlert.mockResolvedValue(null);
    expect((await loadNavStatus(db, new Date(t0.getTime() + NAV_STATUS_TTL_MS - 1))).tone).toBe("bad");
    expect(loadHomeAlert).toHaveBeenCalledTimes(1);
    expect((await loadNavStatus(db, new Date(t0.getTime() + NAV_STATUS_TTL_MS))).tone).toBe("ok");
    expect(loadHomeAlert).toHaveBeenCalledTimes(2);
  });
  it("로더가 던지면 ok로 조용히 — 실패는 캐시하지 않는다", async () => {
    loadHomeAlert.mockRejectedValueOnce(new Error("db down"));
    const t0 = new Date("2026-10-20T00:00:00Z");
    expect(await loadNavStatus(db, t0)).toEqual(NAV_STATUS_OK);
    loadHomeAlert.mockResolvedValue(alert({ severity: "info", label: "참고", text: "x" }));
    expect((await loadNavStatus(db, new Date(t0.getTime() + 1))).tone).toBe("warn");
  });
});

describe("배선(소스 핀)", () => {
  it("layout이 loadNavStatus 값을 Nav에 넘기고, 실패하면 ok", () => {
    const src = read("app", "layout.tsx");
    expect(src).toContain("await loadNavStatus(db, new Date()).catch(() => NAV_STATUS_OK)");
    expect(src).toContain("<Nav inboxCount={inboxCount} statusTone={status.tone} statusText={status.text} />");
  });
  it("nav.tsx(클라)는 nav-status를 type만 import한다 — 로더가 클라 번들에 실리지 않게", () => {
    const src = read("app", "nav.tsx");
    expect(src).toContain('import type { NavStatusTone } from "./nav-status";');
    expect(src).not.toMatch(/import \{[^}]*\} from "\.\/nav-status"/);
    expect(src).not.toContain("@/spotlight/alerts");
  });
  it("리더 슬림 바에는 점을 넣지 않는다(몰입 화면 예외)", () => {
    expect(read("app", "slim-nav.tsx")).not.toContain("/status");
  });
  it("팔레트는 버튼 없이도 ⌘K/Ctrl+K·palette:open으로 열린다", () => {
    const src = read("app", "command-palette.tsx");
    expect(src).toContain('(e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")');
    expect(src).toContain('window.addEventListener("palette:open", onOpen)');
  });
});
