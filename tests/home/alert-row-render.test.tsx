/**
 * 경보 줄(2026-10-02 스펙 §5 요소 2 · §6) — 이상이 있을 때만 맨 위 한 줄.
 *   ① null이면 아무것도 그리지 않는다(정상일 때 조용하게) ② ● + 등급 낱말 + 무슨 일 + 링크 1개(색만으로 말하지 않는다)
 *   ③ 행동 필요 = --err · 참고 = --accent-gold 왼쪽 3px 막대 ④ 여러 건이면 "외 N건" ⑤ 40px 한 줄 · 닫기 없음
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import AlertRow, { alertLinkLabel } from "@/app/home/alert-row";
import type { HomeAlert } from "@/spotlight/alerts";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (alert: HomeAlert | null) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><AlertRow alert={alert} /></AppRouterContext.Provider>);

const failing: HomeAlert = { severity: "action", label: "실패 중", text: "개념 큐레이션 · 마지막 성공 09-26", href: "/status/jobs", more: 2 };
const info: HomeAlert = { severity: "info", label: "참고", text: "claude 한도 정지 · 14:00 자동 재개", href: "/status/jobs", more: 0 };

describe("AlertRow", () => {
  it("경보가 없으면 아무것도 그리지 않는다", () => {
    expect(render(null)).toBe("");
  });

  it("● + 등급 낱말 + 무슨 일 + 외 N건 + 링크 하나", () => {
    const html = render(failing);
    expect(html).toContain("●");
    expect(html).toContain(">실패 중</strong>");
    expect(html).toContain(" — 개념 큐레이션 · 마지막 성공 09-26");
    expect(html).toContain(" · 외 2건");
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*href="\/status\/jobs\?from=%2F"[^>]*>잡 관리 →<\/a>/);
    expect(html).not.toContain("<button"); // 닫기 없음 — 해결되면 사라진다
  });

  it("행동 필요는 --err, 참고는 --accent-gold 막대 · 외 0건이면 그 말이 없다", () => {
    expect(render(failing)).toContain("border-left:3px solid var(--err)");
    const html = render(info);
    expect(html).toContain("border-left:3px solid var(--accent-gold)");
    expect(html).not.toContain("외 ");
  });

  it("높이 40 한 줄", () => {
    expect(render(failing)).toContain("height:40px");
  });

  it("링크 낱말은 목적지 이름 — 모르는 경로도 줄은 선다", () => {
    expect(alertLinkLabel("/status/jobs")).toBe("잡 관리 →");
    expect(alertLinkLabel("/status")).toBe("운영 상태 →");
    expect(alertLinkLabel("/status?tab=x")).toBe("운영 상태 →");
    // 모르는 경로는 운영 상태 낱말로(terms 한 벌 — "자세히"는 목적지를 말하지 않는다, 리뷰 M11)
    expect(alertLinkLabel("/elsewhere")).toBe("운영 상태 →");
  });
});
