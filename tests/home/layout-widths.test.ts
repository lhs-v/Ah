/**
 * 레이아웃 통일 1묶음(2026-10-07 — 목적 기반 레이아웃 표 2판): 폭·레일·분기는 home-scale 한 벌이고 다른 화면이 import한다.
 * "같은 일 = 같은 값"(닐슨 휴리스틱 4). 여기서 잡는 것은 **소스에 옛 리터럴(900·1164·1200·224)이 되살아나지 않는가**와
 * **상수 보간을 쓰는가**다 — 렌더 테스트(anchor-sections-render·rail-render)가 값을 대조하고, 이 파일은 글자를 대조한다.
 *   렌즈 6면(AnchorRailMain railCss) · /anchors(main 폭·2열 분기) · src/anchors/vocab.ts(치수 은퇴)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as vocab from "@/anchors/vocab";

const src = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", ...p), "utf8");
/** 주석·빈 줄을 뺀 코드 줄 — 주석에 적힌 옛 값("옛 900 폐지")은 세지 않는다. */
const codeLines = (text: string) =>
  text.split("\n").filter((l) => {
    const t = l.trim();
    return t !== "" && !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*") && !t.startsWith("{/*");
  });
const code = (text: string) => codeLines(text).join("\n");

describe("렌즈 레일 CSS(anchor-sections.tsx railCss) — 상수 보간, 리터럴 없음", () => {
  const text = src("app", "anchor-sections.tsx");
  const rail = code(text.slice(text.indexOf("const railCss"), text.indexOf("export function AnchorRailMain")));
  it("본문 폭·분기·레일 폭·간격·sticky top이 home-scale 이름으로 적혀 있다", () => {
    expect(rail).toContain("max-width: ${CONTENT_MAX_W}px");
    expect(rail).toContain("@media (min-width: ${TWO_COL_MIN_W}px)");
    expect(rail).toContain("grid-template-columns: ${RAIL_W}px minmax(0, 1fr); column-gap: ${GAP.column}px;");
    expect(rail).toContain("top: ${NAV_BAR_H + PAGE_PAD}px");
  });
  it("옛 값 1200·24·900·1164과 옛 이름 MAIN_W·RAIL_GAP이 없다 · 폭은 한 번만(미디어 쿼리 안에서 다시 적지 않는다)", () => {
    for (const bad of ["1200", "1164", "900", "24px", "MAIN_W", "RAIL_GAP"]) expect({ bad, has: rail.includes(bad) }).toEqual({ bad, has: false });
    expect(rail.match(/max-width:/g)).toHaveLength(1);
  });
  it("import는 home-scale에서 — vocab은 행 수(SECTION_ROW_LIMIT)만", () => {
    expect(text).toMatch(/import \{ [^}]*\bRAIL_W\b[^}]* \} from "@\/app\/home\/home-scale"/);
    expect(text).toMatch(/import \{ ANCHOR_MAX, SECTION_ROW_LIMIT \} from "@\/anchors\/vocab"/);
  });
});

describe("/anchors — 폭 CONTENT_MAX_W · 2열 분기 TWO_COL_MIN_W", () => {
  it("page.tsx main 폭", () => {
    expect(code(src("app", "anchors", "page.tsx"))).toContain('maxWidth: CONTENT_MAX_W, margin: "0 auto"');
  });
  it("anchors-client.tsx gridCss 분기", () => {
    const text = code(src("app", "anchors", "anchors-client.tsx"));
    expect(text).toContain("@media (min-width: ${TWO_COL_MIN_W}px) { .anchors-grid");
    expect(text).not.toContain("MAIN_W");
    expect(text).toMatch(/import \{ TWO_COL_MIN_W \} from "@\/app\/home\/home-scale"/);
  });
});

describe("서재 /library — 폭 CONTENT_MAX_W · 여백 PAGE_PAD(옛 900·'1rem')", () => {
  it("main이 home-scale 이름으로 적혀 있다", () => {
    const text = src("app", "library", "page.tsx");
    expect(code(text)).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, PAGE_PAD \} from "\.\.\/home\/home-scale"/);
    expect(code(text)).not.toContain("maxWidth: 900");
  });
});

describe("/status — 폭만 CONTENT_MAX_W(옛 900; 글자·간격 리터럴은 다음 묶음)", () => {
  it("status/page.tsx main 폭", () => {
    const text = src("app", "status", "page.tsx");
    expect(code(text)).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto"');
    expect(text).toMatch(/import \{ CONTENT_MAX_W \} from "@\/app\/home\/home-scale"/);
  });
});

// ── 2묶음(2026-10-07): 깊이 읽기 화면 — 틀 READ_FRAME_W 864 · 글 열 READ_MEASURE_W 640 · 본문 FS_READ 15·READ_LINE_H 1.7 ──
describe("/review — 읽기 틀(1묶음의 1120에서 864로) · 인용문·메모·해설 글 열 · 인용 본문 글자", () => {
  const text = src("app", "review", "page.tsx");
  const body = code(text);
  it("main은 READ_FRAME_W·PAGE_PAD, 글 열은 READ_MEASURE_W 셋(인용문·메모·해설), 인용 본문은 FS_READ·READ_LINE_H", () => {
    expect(body).toContain('<main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>');
    expect(body.match(/maxWidth: READ_MEASURE_W/g)).toHaveLength(3);
    expect(body).toContain("fontSize: FS_READ, lineHeight: READ_LINE_H");
    expect(text).toMatch(/import \{ FS_READ, PAGE_PAD, READ_FRAME_W, READ_LINE_H, READ_MEASURE_W \} from "@\/app\/home\/home-scale"/);
  });
  it("옛 값(1120 상수·860·'1rem'·15/1.65 리터럴)이 없다", () => {
    for (const bad of ["CONTENT_MAX_W", "860", '"1rem"', "fontSize: 15,", "1.65"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
});

describe("리더 /papers/[id] — 세로 스택 분기 TWO_COL_MIN_W(옛 900)", () => {
  it("reader-shell의 미디어 쿼리가 분기 − 1(홈·인박스 min-width 960과 같은 경계)로 적혀 있다", () => {
    const text = src("app", "papers", "[id]", "reader-shell.tsx");
    expect(code(text)).toContain("@media (max-width: ${TWO_COL_MIN_W - 1}px) {");
    expect(text).toMatch(/import \{ TWO_COL_MIN_W \} from "@\/app\/home\/home-scale"/);
    expect(code(text)).not.toContain("900px");
  });
});

describe("src/anchors/vocab.ts — 치수(MAIN_W·RAIL_W·RAIL_GAP)는 은퇴, home-scale이 정본", () => {
  it("vocab에 치수 export가 없다", () => {
    for (const k of ["MAIN_W", "RAIL_W", "RAIL_GAP"]) expect({ k, present: k in vocab }).toEqual({ k, present: false });
    expect(vocab.SECTION_ROW_LIMIT).toBe(12);
  });
  it("src 어디에도 vocab에서 치수를 import하는 곳이 없다", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.match(/\.tsx?$/) ? [path.join(dir, d.name)] : []));
    const hits = walk(path.join(process.cwd(), "src")).filter((f) => /import \{[^}]*\b(MAIN_W|RAIL_W|RAIL_GAP)\b[^}]*\} from "[^"]*anchors\/vocab"/.test(fs.readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
