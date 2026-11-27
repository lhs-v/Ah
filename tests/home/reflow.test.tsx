/**
 * 가로 넘침 없음(2026-11-27 — 사용자 "특정 부분으로 맞추는 방식이 맞는지는 모르겠어 UX 지식에 관련 개선 법이 있지 않나?").
 * 기준은 기기 폭이 아니라 WCAG 2.1 SC 1.4.10 Reflow — 320 CSS px 이상 어느 폭에서도 가로로 넘치지 않는다.
 * 실측(헤드리스 Chrome, 320~1024 훑기): 폭 100%인 폼 칸이 안쪽 여백·테두리만큼(18px) 부모보다 넓어 홈이 어느 좁은 폭에서나 2px 넘쳤다.
 * 고침은 한 자리 — 폼 칸은 테두리까지 포함해 폭을 잰다(box-sizing: border-box). 단추·고르기 칸은 브라우저 기본값이 이미 그렇다.
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NAV_TABS } from "@/app/nav-tabs";
import { tKo } from "@/app/terms";

vi.mock("next/navigation", () => ({ usePathname: () => "/library" }));
import Nav from "@/app/nav";
import { JOURNAL_CSS } from "@/app/graph/journal/journal-ui";

const css = fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");

describe("Reflow — 폼 칸은 테두리까지 포함해 폭을 잰다", () => {
  it("globals.css에 폼 칸 box-sizing 한 줄이 있다", () => {
    expect(css).toMatch(/\ninput, textarea, select, button \{ box-sizing: border-box; \}/);
  });
});

// 전역 메뉴(5탭 + 운영 상태)는 412 이하 폰에서 줄이 화면보다 넓어 페이지를 최대 61px 넓혔다(실측 360: 433px 줄).
// 근거: WCAG 1.4.10 Reflow(320px까지 가로 스크롤 없음) · NN/g 유틸리티 내비(운영 상태는 주목적이 아니다 — 좁으면 점만) ·
// 줄이 끝내 모자라면(320 · 글자 크게) 페이지가 아니라 탭 줄이 바 안에서 밀린다(가로 스크롤 띠).
describe("Reflow — 전역 메뉴는 페이지를 넓히지 않는다", () => {
  const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <Nav inboxCount={3} statusTone="ok" statusText="이상 없음" />
    </AppRouterContext.Provider>,
  );
  it("탭 다섯은 한 줄(.gnav-tabs) 안에, 운영 상태는 줄 밖(.gnav-status) — 낱말은 .gnav-status-label", () => {
    expect(html).toMatch(/^<nav class="gnav"/);
    const tabs = html.match(/<div class="gnav-tabs">(.*?)<\/div>/)?.[1] ?? "";
    expect((tabs.match(/class="gnav-tab"/g) ?? []).length).toBe(NAV_TABS.length);
    for (const t of NAV_TABS) expect(tabs).toContain(`href="${t.href}"`);
    expect(tabs).not.toContain('href="/status"');
    expect(html).toMatch(/<a class="gnav-status"[^>]*href="\/status"/);
    expect(html).toContain(`<span class="gnav-status-label">${tKo("status")}</span>`);
  });
  it("여백·간격은 CSS 한 자리 — 인라인에 padding을 두지 않는다(미디어 질의가 이긴다)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "app", "nav.tsx"), "utf8");
    expect(src).not.toContain('padding: "6px 12px"');
    expect(src).not.toContain('padding: "4px 10px"');
  });
  it("CSS — 탭 줄은 남는 폭만 쓰고 모자라면 바 안에서 밀린다 · 600 아래는 간격을 줄이고 운영 상태는 점만", () => {
    expect(css).toContain(".gnav { padding: 6px 12px; }");
    expect(css).toContain(".gnav-tabs { display: flex; align-items: center; gap: 4px; min-width: 0; overflow-x: auto; scrollbar-width: none; padding: 2px 0; }");
    expect(css).toContain(".gnav-tab { padding: 4px 10px; }");
    expect(css).toContain(".gnav-status { flex: none; }");
    expect(css).toMatch(/@media \(max-width: 599px\) \{\n  \.gnav \{ padding: 6px 8px; \}\n  \.gnav-tabs \{ gap: 2px; \}\n  \.gnav-tab \{ padding: 4px 6px; \}\n  \.gnav-status \{ min-width: 32px; justify-content: center; \}\n  \.gnav-status-label \{ display: none; \}\n\}/);
  });
});

const src = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", ...p), "utf8");

// 서재 줄(실측 320~460): 둘째 줄의 단추(읽기 큐·지도 상태)가 줄 밖 536px에 놓였다 — 줄이 content-visibility(그림 담기)라 페이지는 안 넓어지고
// 단추가 잘려 안 보였다(넘침보다 나쁘다). 칸이 모자라면 다음 줄로 접는다(메타 칸은 flex:1 = 남는 폭만 — 넓은 화면은 그대로).
describe("Reflow — 서재 줄은 모자라면 접는다", () => {
  it(".lib-l2는 flex-wrap(줄 간격 2px · 칸 간격 6px)", () => {
    expect(src("app", "library", "library-list.tsx")).toContain(".lib-l2{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;margin-top:3px;min-width:0}");
  });
});

// 리더 슬림 바(실측 320): 뒤로·탭 셋·⌘K·제목·"지도에서 점화 →" 한 줄이 6px 넘쳤다 — 전역 메뉴와 같은 방식(간격은 CSS 한 자리 · 600 아래는 좁게 ·
// 탭 묶음은 모자라면 그 안에서 밀린다).
describe("Reflow — 리더 슬림 바", () => {
  it("간격·여백은 CSS(.reader-slim-bar) — 인라인에 두지 않는다 · 600 아래는 8px", () => {
    const shell = src("app", "papers", "[id]", "reader-shell.tsx");
    expect(shell).not.toMatch(/className="reader-slim-bar"\s+style=\{\{[^}]*gap: 12/);
    expect(css).toContain(".reader-slim-bar { gap: 12px; padding: 0 12px; }");
    expect(css).toMatch(/@media \(max-width: 599px\) \{\n  \.reader-slim-bar \{ gap: 8px; padding: 0 8px; \}\n\}/);
  });
  it("탭 묶음(.slim-tabs)은 줄어들 수 있고 모자라면 그 안에서 밀린다", () => {
    expect(src("app", "slim-nav.tsx")).toContain('className="slim-tabs"');
    expect(css).toContain(".slim-tabs { display: inline-flex; align-items: center; gap: 2px; flex: 0 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; }");
  });
});

// 관측 일지(실측 320·360): 날짜·기호·질문(240px 고정) 칸 뒤 별 칸이 0이 돼 "다시 본 N"이 62px 밖으로 밀렸다 — 칸 폭 600 아래면 별 줄을
// 질문 아래로 접는다(칸 질의 — 서재 렌즈 목록과 같은 "넓은/좁은 열 변수" 방식).
describe("Reflow — 관측 일지 줄은 좁은 칸에서 두 줄로", () => {
  it("JOURNAL_CSS — 목록이 칸 질의 컨테이너 · 줄 칸은 변수 · 600 아래 별 줄은 셋째 칸부터 끝까지", () => {
    expect(JOURNAL_CSS).toContain(".jr-list { container-type: inline-size; }");
    expect(JOURNAL_CSS).toContain(".jr-sum { display: grid; grid-template-columns: var(--jr-cols); }");
    expect(JOURNAL_CSS).toMatch(/@container \(max-width: 599px\) \{\n  \.jr-sum \{ grid-template-columns: var\(--jr-cols-n\); \}\n  \.jr-sum > \.jr-stars \{ grid-column: 3 \/ -1; \}\n\}/);
  });
  it("journal-scroll — summary .jr-sum + 두 변수 · 별 줄 .jr-stars · 계보 줄 3 / -1 · 목록 .jr-list", () => {
    const j = src("app", "graph", "journal", "journal-scroll.tsx");
    expect(j).toContain('className="jr-sum"');
    expect(j).toContain('"--jr-cols": `${DATE_W}px ${GLYPH_W}px ${LABEL_W}px minmax(0, 1fr)`');
    expect(j).toContain('"--jr-cols-n": `${DATE_W}px ${GLYPH_W}px minmax(0, 1fr)`');
    expect(j).toContain('className="jr-stars"');
    expect(j).toContain('gridColumn: "3 / -1"');
    expect(j).not.toContain('gridColumn: "3 / 5"');
    expect(j).not.toContain("gridTemplateColumns");
    expect(j).toContain('className="jr-list"');
  });
});

// 고정 최대 폭으로 자르는 글(실측 개념 상세 320~412: 출처 논문 링크 maxWidth 420이 화면보다 넓어 103px 넘쳤다) — 최대 폭은 부모 폭을 넘지 않는다.
describe("Reflow — 말줄임 링크의 최대 폭은 부모 폭까지", () => {
  it.each([
    ["entity-sections-view.tsx", 'maxWidth: "min(420px, 100%)"'],
    ["entity-sections-view.tsx", 'maxWidth: "min(260px, 100%)"'],
    ["papers/[id]/note-anchor-chips.tsx", 'maxWidth: "min(320px, 100%)"'],
  ])("%s — %s", (file, needle) => {
    const f = src("app", ...file.split("/"));
    expect(f).toContain(needle);
    expect(f).not.toMatch(/maxWidth: (420|260|320),/);
  });
});

// 기관 목록(실측 320: 47px · 360: 6px): 이름 링크는 말줄임인데 옆의 "…산하"·"산하 N곳" 표기가 nowrap만이라 칸 밖으로 나갔다 — 같은 말줄임 규칙.
describe("Reflow — 기관 목록 덧말도 말줄임", () => {
  it("덧말 둘은 subNote 한 벌(nowrap + 말줄임 + 칸 폭까지)", () => {
    const f = src("app", "institutions", "institution-list-body.tsx");
    expect(f).toContain('const subNote: CSSProperties = { ...muted, fontSize: FS_BADGE, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, maxWidth: "100%" };');
    expect(f.match(/style=\{subNote\}/g)).toHaveLength(2);
  });
});

// 저자 신원 이력 줄(실측 320): 날짜 140 · 판정 72 · 주체 56 고정 칸 뒤 내용이 0이 되고 "되돌리기"가 화면 밖(322~350px)으로 밀려 세로로 깨졌다 —
// 모자라면 접는다(내용 칸 최소 120 → 넓은 화면은 한 줄 그대로, 좁으면 내용·단추가 다음 줄).
describe("Reflow — 저자 신원 이력 줄은 모자라면 접는다", () => {
  it("줄은 flex-wrap · 내용 칸은 flex 1 1 120px", () => {
    const f = src("app", "authors", "author-identity-block.tsx");
    expect(f).toContain('<div key={r.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", columnGap: 8, rowGap: 2, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>');
    expect(f).toContain('flex: "1 1 120px", minWidth: 0, whiteSpace: "nowrap"');
  });
});
