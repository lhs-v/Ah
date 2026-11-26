/**
 * 논문 페이지 탭 어휘(2026-11-26 — 인용 맥락 쓰임 점검 ③): 탭 바 · `?tab=` 바로 가기 · 탭 열람 기록 · 홈 인용 카드 목적지가 한 벌을 쓴다.
 * 기본 탭(개요)은 주소에 적지 않는다 — `/papers/<id>`가 곧 개요다.
 */
import { describe, it, expect } from "vitest";
import { DEFAULT_PAPER_TAB, PAPER_TABS, isPaperTab, paperTabHref, parsePaperTab, withPaperTab } from "@/papers/tabs";

describe("논문 탭 어휘", () => {
  it("탭 다섯 — 개요가 기본", () => {
    expect(PAPER_TABS).toEqual(["overview", "relations", "references", "citedBy", "highlights"]);
    expect(DEFAULT_PAPER_TAB).toBe("overview");
    expect(isPaperTab("citedBy")).toBe(true);
    expect(isPaperTab("cited")).toBe(false);
    expect(isPaperTab(undefined)).toBe(false);
  });

  it("parsePaperTab — ?tab= 값(여러 개면 첫째) · 모르는 값·없음은 개요", () => {
    expect(parsePaperTab("citedBy")).toBe("citedBy");
    expect(parsePaperTab(["references", "citedBy"])).toBe("references");
    for (const v of [undefined, "", "nope", "CitedBy", []]) expect(parsePaperTab(v as string | string[] | undefined)).toBe("overview");
  });

  it("paperTabHref — 기본 탭은 ?tab= 없이", () => {
    expect(paperTabHref("p1", "citedBy")).toBe("/papers/p1?tab=citedBy");
    expect(paperTabHref("p1", "overview")).toBe("/papers/p1");
  });

  it("withPaperTab — 다른 매개변수(from 등)는 그대로 두고 tab만 바꾼다 · 기본 탭이면 지운다 · 남는 게 없으면 빈 문자열", () => {
    expect(withPaperTab("", "citedBy")).toBe("?tab=citedBy");
    expect(withPaperTab("?from=%2Fgraph%3Fx%3D1&tab=references", "citedBy")).toBe("?from=%2Fgraph%3Fx%3D1&tab=citedBy");
    expect(withPaperTab("?tab=citedBy&from=%2F", "overview")).toBe("?from=%2F");
    expect(withPaperTab("?tab=citedBy", "overview")).toBe("");
    expect(withPaperTab("", "overview")).toBe("");
  });
});
