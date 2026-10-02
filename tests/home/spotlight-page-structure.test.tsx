/**
 * /spotlight — 점수 내역 화면(스펙 §7 · SP13 "가중치를 학습하지 않으니 사람이 보고 조정한다").
 * ① 페이지 구조: 서버 컴포넌트 · force-dynamic · 로더 넷(점수 카드·방문·조절·숨긴 카드) · 제목 terms 한 벌 · 진입점(⌘K·백링크).
 * ② 클라 번들 규율: spotlight-table.tsx의 값 import는 순수 모듈뿐 · fetch는 apiCall만.
 * ③ 렌더: 홈 목록 행과 같은 모양(48px · 시각 칸 56 · 3px 앵커 막대 · 가 본 행 흐림) · 요인 내역(요인 이름과 값이 짝지은 칩 두 줄)
 *    · 조절 되돌리기 · 숨긴 카드 복구 · 기록 초기화 · 빈 상태(막다른 화면 금지 — 잡 관리 링크).
 * (DOM 없는 node 환경 — 펼침·버튼 동작은 렌더 결과와 소스로 본다. 요청은 tests/api/spotlight-routes.test.ts가 본다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  FactorBreakdown, SpotlightTable, factorLine, fmtFactor, fmtScore, type SpotlightRow,
} from "@/app/spotlight/spotlight-table";
import { withFrom } from "@/app/nav-back";
import { fmtDate } from "@/app/format-time";
import { RESIDUAL_HUE, hueForPosition } from "@/anchors/palette";
import type { CardView } from "@/spotlight/types";

const ROOT = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const amp = (s: string) => s.replace(/&/g, "&amp;");

/** 값 import 지정자 — status-jobs-structure.test.ts와 같은 규칙(import type·전부 type 지정은 제외). */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces && braces[1].split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
    out.push(m[2]);
  }
  return out;
}

const NOW = Date.parse("2026-10-02T12:00:00Z");
const view = (over: Partial<CardView>): CardView => ({
  id: "11111111-1111-4111-8111-111111111111", kind: "citation_surge", family: "world", kindLabel: "인용 급증", glyph: "↗", auto: false,
  subject: "Attention Is All You Need", payload: "100 → 180", delta: { text: "+80", tone: "up" }, reason: "서재 3편이 인용",
  href: "/papers/p1", anchor: { name: "Reasoning", hue: hueForPosition(0) },
  occurredAt: new Date(NOW - 2 * 86_400_000).toISOString(), visited: false, dwellMs: 6000,
  ...over,
});
const row = (v: CardView, over: Partial<SpotlightRow> = {}): SpotlightRow => ({
  view: v,
  factors: { kind: 0.9, magnitude: 1.3, rarity: 0.71, distance: 1, verify: 1 },
  baseScore: 0.8307, live: { freshness: 0.5, seen: 1, pref: 1, novelty: 1 },
  score: 0.4154, feedScore: 0.4154, seenCount: 0,
  ...over,
});
const NO_RECORDS = { seen: 0, clicked: 0, visited: 0 };

describe("/spotlight 페이지 구조", () => {
  const src = read("src/app/spotlight/page.tsx");
  it("서버 컴포넌트 · force-dynamic · 로더 둘(점수 카드+조절·방문 한 스냅숏 · 전 상태 카드) · 제목은 terms 한 벌 · 표는 SpotlightTable", () => {
    expect(src.trimStart().startsWith('"use client"')).toBe(false);
    expect(src).toContain('export const dynamic = "force-dynamic"');
    expect(src).toContain("loadScoredWithContext(db, now)");
    // 조절·방문을 따로 다시 읽지 않는다(M1 — 같은 표 두 번).
    expect(src).not.toContain("loadVisits(");
    expect(src).not.toContain("loadPrefs(");
    expect(src).toContain("listCards(db, { statuses: [...CARD_STATUSES] })");
    expect(src).toContain("toCardViews(db, ranked, visits)");
    expect(src).toContain('tFull("spotlight")');
    expect(src).toContain("<SpotlightTable");
    expect(src).not.toContain("localeCompare");
  });
  it("숨긴 카드는 종류 → 대상 이름순(R36 — updated_at은 잡이 덮어써 '최근에 숨긴 순서'가 아니다)", () => {
    expect(src).not.toContain("updatedAt");
    expect(src).toContain("cmpStr(a.subject, b.subject)");
  });
  it("숨긴 카드 줄은 덱·목록과 같은 판정(renderableText — R44)으로 깨진 장을 뺀다 · 기록 수는 전 상태 카드로(초기화 범위)", () => {
    expect(src).toContain("renderableText(c)");
    expect(src).not.toContain(" cardText(");
    expect(src).toContain("recordCountsOf(everyCard, visits)");
  });
  it("카드 0장이면 머리 문단(조작 안내)을 그리지 않는다 — 빈 상태 한 줄만", () => {
    expect(src).toMatch(/rows\.length > 0 && \(\s*<p/);
  });
  it("⌘K 페이지 항목", () => {
    expect(read("src/app/api/palette/route.ts")).toContain('href: "/spotlight"');
  });
});

describe("spotlight-table 클라 번들 규율", () => {
  it('"use client" · 값 import는 순수 모듈뿐 · 쓰기는 apiCall로 feedback·reset', () => {
    const t = read("src/app/spotlight/spotlight-table.tsx");
    expect(t.trimStart().startsWith('"use client"')).toBe(true);
    const allowed = new Set([
      "react", "next/navigation", "next/link", "@/app/api-call", "@/app/format-time", "@/app/nav-back",
      "@/app/home/home-scale", "@/anchors/palette",
    ]);
    expect(valueImports(t).filter((s) => !allowed.has(s))).toEqual([]);
    expect(t).not.toMatch(/\bfetch\(/);
    expect(t).toContain("/api/spotlight/reset");
    expect(t).toContain("/api/spotlight/feedback");
    expect(t).toContain("window.confirm(");
  });
});

describe("요인 내역 — 스펙 §7 '종류 0.9 × 크기 1.3 × … = 기본 0.xx' 그리고 '× 신선도 … = 0.xx'", () => {
  it("factorLine — 기본 다섯(잡) 한 줄 · 요청 시 넷 한 줄, 우변은 저장·계산된 점수", () => {
    expect(factorLine(row(view({})))).toEqual({
      base: "종류 0.9 × 크기 1.3 × 드묾 0.71 × 거리 1.0 × 확인 1.0 = 기본 0.83",
      live: "× 신선도 0.5 × 본 횟수 1.0 × 내 조절 1.0 × 안 가본 곳 1.0 = 0.42",
    });
  });
  it("fmtFactor — 소수 둘째 자리, 끝 0 하나만 뗀다(1.0 · 0.5 · 1.15 · 0.25 — 자릿수가 들쭉날쭉하지 않게)", () => {
    expect([1, 0.5, 1.15, 0.25, 0.7071, 1.3].map(fmtFactor)).toEqual(["1.0", "0.5", "1.15", "0.25", "0.71", "1.3"]);
  });
  it("fmtScore — 소수 둘째 자리 고정 · 0이 아닌데 0.01 미만이면 '<0.01'(0.00은 '점수 없음'으로 읽힌다)", () => {
    expect([0.4154, 1, 0.004, 0].map(fmtScore)).toEqual(["0.42", "1.00", "<0.01", "0.00"]);
  });
  it("FactorBreakdown — 요인 이름과 값이 한 칩에 짝지어 서고, 1.0(영향 없음)은 흐리게 · 메타 줄은 빈 근거 조각을 비운다", () => {
    const html = wrap(
      <FactorBreakdown row={row(view({ reason: "" }), { live: { freshness: 0.5, seen: 1, pref: 1, novelty: 1.15 } })} onAction={() => {}} />,
    );
    for (const label of ["종류", "크기", "드묾", "거리", "확인", "신선도", "본 횟수", "내 조절", "안 가본 곳"]) {
      expect(html).toContain(`>${label}</span>`);
    }
    expect(html).toContain(">기본</span>");
    expect(html).toContain("color:var(--muted);font-weight:400\">1.0<"); // 영향 없는 요인
    expect(html).toContain("color:var(--text);font-weight:600\">1.15<"); // 움직인 요인
    expect(html).toContain("Reasoning");
    // 메타 조각 = 앵커 · 노출 · 목록 점수 — 근거가 빈 문자열이면 그 자리도 구분점도 없다(구분점 2개).
    expect(html.match(/<span aria-hidden="true">·<\/span>/g)?.length).toBe(2);
    const withReason = wrap(<FactorBreakdown row={row(view({}))} />);
    expect(withReason).toContain("서재 3편이 인용");
    expect(withReason.match(/<span aria-hidden="true">·<\/span>/g)?.length).toBe(3);
    expect(withReason).not.toContain("이 종류 덜 보기"); // 조작은 onAction을 준 자리(표)에서만
    expect(html).toContain(">이 종류 덜 보기<");
    expect(html).toContain(">이 카드 그만 보기<");
  });
});

describe("SpotlightTable 렌더", () => {
  it("행 — 홈 목록 행 모양(48px · 시각 56 · 3px 앵커 막대) · 링크에 ?from=/spotlight · 행 id = 카드 id · 내역은 접혀 있다", () => {
    const v = view({});
    const html = wrap(<SpotlightTable rows={[row(v)]} prefs={[]} hidden={[]} records={NO_RECORDS} now={NOW} />);
    expect(html).toContain(`id="${v.id}"`);
    expect(html).toContain("height:48px");
    expect(html).toContain("width:56px");
    expect(html).toContain("width:3px");
    expect(html).toContain(`background:${hueForPosition(0)}`);
    expect(html).toContain(`href="${amp(withFrom("/papers/p1", "/spotlight"))}"`);
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("2일 전");
    expect(html).toContain("인용 급증");
    expect(html).toContain("+80");
    expect(html).toContain(">0.42<"); // 행 오른쪽 점수(펼침 버튼)
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('id="factors-'); // 펼치기 전에는 내역 칸이 없다(점수 버튼의 title에만 글자판)
  });
  it("가 본 행은 흐리게(--muted 400) · 앵커 없음은 잔여 회색 막대 · 7일 넘으면 날짜", () => {
    const old = new Date(NOW - 10 * 86_400_000);
    const html = wrap(
      <SpotlightTable rows={[row(view({ visited: true, anchor: null, occurredAt: old.toISOString() }))]} prefs={[]} hidden={[]} records={NO_RECORDS} now={NOW} />,
    );
    expect(html).toContain("color:var(--muted);font-weight:400");
    expect(html).toContain(`background:${RESIDUAL_HUE}`);
    expect(html).toContain(fmtDate(old));
    expect(html).not.toContain("잔여");
  });
  it("조절 — 종류 낱말 × 배수 · 그 종류 카드 수 + [되돌리기] · 숨긴 카드 — [복구] · 기록 수 + [기록 초기화]", () => {
    const html = wrap(
      <SpotlightTable
        rows={[]}
        prefs={[{ kind: "concept_merge", label: "개념 병합", glyph: "◆", multiplier: 0.5, cards: 3 }]}
        hidden={[{ id: "h1", kindLabel: "수집 후보", glyph: "○", subject: "Outside Paper" }]}
        records={{ seen: 12, clicked: 2, visited: 5 }}
        now={NOW}
      />,
    );
    expect(html).toContain("개념 병합");
    expect(html).toContain("×0.5");
    expect(html).toContain("카드 3장");
    expect(html).toContain(">되돌리기<");
    expect(html).toContain("Outside Paper");
    expect(html).toContain(">복구<");
    expect(html).toContain("노출 12회");
    expect(html).toContain("방문 5곳");
    expect(html).toContain(">기록 초기화<");
  });
  it("빈 상태 — 카드 0장은 한 줄 + 잡 관리 링크(막다른 화면 금지) · 조절·숨김 0건도 한 줄 · 지울 기록이 없으면 초기화 버튼 대신 한 줄", () => {
    const html = wrap(<SpotlightTable rows={[]} prefs={[]} hidden={[]} records={NO_RECORDS} now={NOW} />);
    expect(html).toContain("아직 카드가 없습니다");
    expect(html).toContain(`href="${amp(withFrom("/status/jobs", "/spotlight"))}"`);
    expect(html).toContain("조절한 종류가 없습니다");
    expect(html).toContain("숨긴 카드가 없습니다");
    expect(html).toContain("지울 기록이 없습니다");
    expect(html).not.toContain(">기록 초기화<");
  });
});
