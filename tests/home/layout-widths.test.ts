/**
 * 레이아웃 통일 1묶음(2026-10-07 — 목적 기반 레이아웃 표 2판): 폭·레일·분기는 home-scale 한 벌이고 다른 화면이 import한다.
 * "같은 일 = 같은 값"(닐슨 휴리스틱 4). 여기서 잡는 것은 **소스에 옛 리터럴(900·1164·1200·224)이 되살아나지 않는가**와
 * **상수 보간을 쓰는가**다 — 렌더 테스트(anchor-sections-render·rail-render)가 값을 대조하고, 이 파일은 글자를 대조한다.
 *   렌즈 6면(AnchorRailMain railCss) · /anchors(main 폭·2열 분기) · src/anchors/vocab.ts(치수 은퇴)
 * 2묶음: 깊이 읽기 화면(틀 864·글 열 640·본문 15/1.7). 3묶음: 견주기(표) 화면(/status/jobs·/recommend(옛 /gaps)·/spotlight — 행 TABLE_ROW_H 32·숫자 열 우측)과
 * 상태 화면 /status(글자·간격·모서리까지 — 옛 '1rem'·20·10·22·12.5·radius 8 없음).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as vocab from "@/anchors/vocab";
import { FS, FS_READ, READ_MEASURE_W } from "@/app/home/home-scale";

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
    expect(text).toMatch(/import \{ FS, FS_BADGE, TWO_COL_MIN_W \} from "@\/app\/home\/home-scale"/);
  });
});

describe("서재 /library — 폭 CONTENT_MAX_W · 여백 PAGE_PAD(옛 900·'1rem')", () => {
  it("main이 home-scale 이름으로 적혀 있다", () => {
    const text = src("app", "library", "page.tsx");
    expect(code(text)).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, PAGE_PAD \} from "\.\.\/home\/home-scale"/); // 행 글자(FS·FS_BADGE)는 클라 목록(library-list)이 쓴다(11-26)
    expect(code(text)).not.toContain("maxWidth: 900");
  });
});

describe("/status — 폭 CONTENT_MAX_W(옛 900) · 3묶음: 여백·간격·글자·모서리까지 홈 표 값(옛 '1rem'·20·10·22·15·12.5·12·10·14·radius 8)", () => {
  const text = src("app", "status", "page.tsx");
  const body = code(text);
  // 2026-10-19 한 화면: 본문 렌더는 status-view.tsx(StatusBody — 정적 렌더 테스트 tests/home/status-view-render.test.tsx), page.tsx는 읽기·조립·머리.
  const view = src("app", "status", "status-view.tsx");
  const viewBody = code(view);
  it("status/page.tsx main 폭·여백·블록 간격", () => {
    expect(body).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, FS, GAP, PAGE_PAD \} from "@\/app\/home\/home-scale"/);
  });
  it("타일 격자 = 넓은 칸에서 흐름 수의 열(--st-cols = STREAM_KEYS.length) · 좁은 칸은 3열·2열로 접힘(2026-11-26 — 460에서 칸 60px라 흐름 이름이 잘렸다) · 수치 FS[2] · 카드 RADIUS · 절 제목 SECTION_H2 넷(+ SectionHead 셋)", () => {
    expect(viewBody).toContain('const TILE_COLS = { "--st-cols": STREAM_KEYS.length } as React.CSSProperties;');
    expect(viewBody).toContain('<div className="st-tiles" style={TILE_COLS}>');
    expect(viewBody).toContain('className="st-tiles" style={{ ...TILE_COLS, marginTop: GAP.inner }}');
    expect(viewBody).toContain("fontSize: FS[2], fontWeight: 600, fontVariantNumeric: \"tabular-nums\"");
    expect(viewBody).toContain("borderRadius: RADIUS");
    expect(viewBody.match(/<h2 style=\{SECTION_H2\}/g)).toHaveLength(4);
    expect(view).toMatch(/import \{ EntityFeedSection, RUN_PREVIEW_ROWS, SECTION_H2, SectionHead, clip \} from "\.\/entity-feed"/);
    const css = src("app", "globals.css");
    expect(css).toContain(".st-queue { container-type: inline-size; }");
    expect(css).toMatch(/\.st-tiles \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 8px; \}/);
    expect(css).toContain("@container (min-width: 600px) { .st-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); } }");
    expect(css).toContain("@container (min-width: 1000px) { .st-tiles { grid-template-columns: repeat(var(--st-cols), minmax(0, 1fr)); } }");
  });
  it("실행 이력 줄 = CSS 한 벌(.st-run) — 넓은 칸은 한 줄 표(언제 152 · 무엇 80 · 결과 STATUS_COL_W · 소요 60 · 요약), 600 아래는 두 줄(2026-11-26 — 고정 칸 합 452 > 460 화면 칸 428, 페이지가 478로 넓어졌다)", () => {
    expect(viewBody).toContain('<div className="st-run st-head">');
    expect(viewBody).toContain('<div className="st-run">');
    expect(viewBody).toContain('const RUN_VARS = { "--st-status-w": `${STATUS_COL_W}px` } as React.CSSProperties;');
    expect(viewBody).toContain('<div className="st-runs" style={RUN_VARS}>');
    expect(viewBody).not.toContain("LINE_ROW");
    const css = src("app", "globals.css");
    for (const rule of [".st-when { flex: 0 0 152px;", ".st-label { flex: 0 0 80px;", ".st-status { flex: 0 0 var(--st-status-w);", ".st-dur { flex: 0 0 60px;"]) expect(css).toContain(rule);
    expect(css).toMatch(/@container \(max-width: 599px\) \{\n  \.st-run\.st-head \{ display: none; \}\n  \.st-run \{ display: grid;/);
  });
  it("옛 리터럴이 없다 — '1rem'·gap 20·gap 10·22·12.5·fontSize 15/12/10/14·radius 8·두 줄 시각 84px · 접힘(details·VISIBLE_RUNS)", () => {
    for (const b of [body, viewBody]) {
      for (const bad of ['"1rem"', "gap: 20", "gap: 10", "fontSize: 22", "12.5", "fontSize: 15", "fontSize: 12", "fontSize: 10", "fontSize: 14", "borderRadius: 8", "84px", "0.45rem", "<details", "VISIBLE_RUNS"]) {
        expect({ bad, has: b.includes(bad) }).toEqual({ bad, has: false });
      }
    }
  });
  it("entity-feed.tsx — SECTION_H2는 FS_BADGE·자간 0.8·대문자 · 옛 줄 상수(LINE_ROW·TIME_COL_W·timeCell·compactTimeCell)는 걷었다(2026-11-26 — 줄 꼴은 globals.css .cl-*·.st-run)", () => {
    const feed = src("app", "status", "entity-feed.tsx");
    const fb = code(feed);
    expect(fb).toContain("fontSize: FS_BADGE, fontWeight: 600, letterSpacing: 0.8, textTransform: \"uppercase\"");
    for (const gone of ["LINE_ROW", "TIME_COL_W", "timeCell", "compactTimeCell"]) expect({ gone, has: fb.includes(gone) }).toEqual({ gone, has: false });
    expect(feed).toMatch(/import \{ FS, FS_BADGE, GAP \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["fontSize: 15", "fontSize: 12", "fontSize: 10", "84px", "0.45rem"]) expect({ bad, has: fb.includes(bad) }).toEqual({ bad, has: false });
  });
  it("db-admin.tsx — 글자 FS[0]/FS_BADGE·모서리 RADIUS·간격 GAP.inner(옛 12·11·radius 8·6·gap 6·10 없음; 입력·버튼의 rem 안쪽 여백은 컨트롤 치수라 그대로)", () => {
    const text = src("app", "status", "db-admin.tsx");
    const body = code(text);
    expect(text).toMatch(/import \{ FS, FS_BADGE, GAP, RADIUS \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["fontSize: 12", "fontSize: 11", "fontSize: 13", "borderRadius: 8", "borderRadius: 6", "gap: 6", "gap: 10", "marginTop: 10"]) {
      expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
    }
  });
});

// ── 3묶음(2026-10-07): 견주기(표) 화면 — 본문 CONTENT_MAX_W·여백 PAGE_PAD·행 TABLE_ROW_H 32·숫자 열 우측 + tabular-nums ──
describe("/status/jobs — main 1000·'1rem'·20 → CONTENT_MAX_W·PAGE_PAD·GAP.block · 잡 표·이력 표 행 TABLE_ROW_H · 숫자 열 NUM_CELL", () => {
  it("page.tsx main", () => {
    const text = src("app", "status", "jobs", "page.tsx");
    const body = code(text);
    // 아래 여백 VARIANT_BAR_RESERVE = 고정 시안 막대(?kinds= · ?model=)가 마지막 줄을 가리지 않게(2026-12-06 — 시안을 고른 뒤 막대와 함께 걷는다)
    expect(body).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, paddingBottom: VARIANT_BAR_RESERVE, display: "flex", flexDirection: "column", gap: GAP.block }}>');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, FS, GAP, PAGE_PAD, VARIANT_BAR_RESERVE \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["maxWidth: 1000", '"1rem"', "gap: 20"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
  it("jobs-table·job-row — 머리·행이 minHeight TABLE_ROW_H·좌우 GAP.inner(옛 '0.3rem 0.4rem'), 주기/상한 칸 NUM_CELL, HIT = CHIP_MIN_H", () => {
    const table = code(src("app", "status", "jobs", "jobs-table.tsx"));
    const row = code(src("app", "status", "jobs", "job-row.tsx"));
    for (const b of [table, row]) {
      expect(b).toContain("gap: GAP.inner, alignItems: \"center\", minHeight: TABLE_ROW_H, padding: `0 ${GAP.inner}px`");
      expect(b).not.toContain("0.3rem"); // 펼침(details) 안의 gap 8·10 등은 예외 행이라 여기서 세지 않는다(4묶음)
    }
    expect(table).not.toContain("gap: 8");
    expect(table).toContain("style={JOB_NUM_HEADERS.has(h) ? NUM_CELL : undefined}");
    expect(row).toContain("<span style={{ ...NUM_CELL, fontSize: FS[0], color: \"var(--muted)\" }}>{row.cadence}</span>");
    expect(row).toContain("const HIT = CHIP_MIN_H;");
    expect(src("app", "status", "jobs", "job-row.tsx")).toMatch(/import \{ CHIP_MIN_H, FS, FS_BADGE, GAP, TABLE_ROW_H \} from "@\/app\/home\/home-scale"/);
  });
  it("history-table — 시각 열 152 한 줄 병기(옛 84 두 줄·10px 없음) · 상태 열 STATUS_COL_W(2026-10-19 '중단(프로세스 종료)') · 행 rowBase(TABLE_ROW_H·GAP.inner) · 소요 NUM_CELL · minWidth 720 + 상태 열 증분(옛 640)", () => {
    const text = src("app", "status", "jobs", "history-table.tsx");
    const body = code(text);
    expect(body).toContain("const GRID = `96px 152px 60px ${STATUS_COL_W}px minmax(160px, 1fr) 128px`;");
    expect(body).toContain("const MIN_W = 720 + (STATUS_COL_W - 64);");
    expect(body).toContain("gap: GAP.inner, alignItems: \"center\", minHeight: TABLE_ROW_H, padding: `0 ${GAP.inner}px`");
    expect(body).toContain("<span style={NUM_CELL}>소요</span>");
    expect(body).toContain("{fmtWhen(started, props.now)} · {fmtAbs(started)}");
    expect(text).toMatch(/import \{ FS, FS_BADGE, GAP, TABLE_ROW_H \} from "@\/app\/home\/home-scale"/);
    // 잡 필터 select의 "0.2rem 0.4rem"은 컨트롤 안쪽 여백(4묶음) — 행 여백 "0.3rem 0.4rem"·"0.4rem"만 없음을 본다.
    for (const bad of ["84px", "fontSize: 10", "minWidth: 640", "0.3rem", 'padding: "0.4rem"', "gap: 8"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
  it("labels.ts — NUM_CELL은 우측 + tabular-nums 한 벌, JOB_GRID 값은 유지(열 순서 = 중요도 주석)", () => {
    const body = code(src("app", "status", "jobs", "labels.ts"));
    expect(body).toContain('export const NUM_CELL = { textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;');
    expect(body).toContain('export const JOB_GRID = "minmax(150px, 1.3fr) 64px 88px minmax(170px, 2fr) 104px 184px";');
    expect(src("app", "status", "jobs", "labels.ts")).toContain("열 순서 = 중요도(NN/g data tables");
  });
});

// 옛 /gaps(인용 빈틈)는 2026-10-21 추천 2묶음 C에서 /recommend "원천별 보기"로 흡수됐다 — 그 표의 칸 문법이 거기서 이어진다.
describe("/recommend 원천별 보기(옛 /gaps) — CONTENT_MAX_W·PAGE_PAD · 표 행 TABLE_ROW_H · 칸 GAP.inner 기반 · 숫자 열 우측 · 제목 칸 READ_MEASURE_W", () => {
  const text = src("app", "recommend", "page.tsx");
  const body = code(text);
  it("main·import", () => {
    expect(body).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, FS, GAP, PAGE_PAD, READ_MEASURE_W, TABLE_ROW_H \} from "@\/app\/home\/home-scale"/);
  });
  it("칸 문법 한 벌 — cell·numCell·titleCell·headRow·bodyRow · 원천 표(빈틈 + SourceTable 피인용·검색 공용)가 같은 이름을 쓴다", () => {
    expect(body).toContain("const cell: React.CSSProperties = { padding: `${GAP.inner / 2}px ${GAP.inner}px` };");
    expect(body).toContain('const numCell: React.CSSProperties = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" };');
    expect(body).toContain("const titleCell: React.CSSProperties = { ...cell, maxWidth: READ_MEASURE_W };");
    expect(body).toContain("const headRow: React.CSSProperties = { height: TABLE_ROW_H,");
    expect(body).toContain("const bodyRow: React.CSSProperties = { height: TABLE_ROW_H,");
    expect(body.match(/<th style=\{numCell\}>#<\/th>/g)).toHaveLength(2); // SourceTable + 빈틈 표
    expect(body.match(/<th style=\{numCell\}>인용수<\/th>/g)).toHaveLength(2);
    expect(body.match(/<td style=\{titleCell\}>/g)).toHaveLength(2);
    expect(body).toContain("scrollMarginTop: NAV_BAR_H + GAP.inner");
  });
  it("옛 리터럴이 없다 — 800·'1rem'·380·'4px 8px'·'6px 8px'", () => {
    for (const bad of ["maxWidth: 800", '"1rem"', "380", '"4px 8px"', '"6px 8px"', "NAV_BAR_H + 8"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
});

describe("/spotlight — main 여백 PAGE_PAD(옛 '1rem'); 표 행은 두 줄 LIST_ROW_H 48 그대로", () => {
  it("page.tsx main·import", () => {
    const text = src("app", "spotlight", "page.tsx");
    const body = code(text);
    expect(body).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.inner }}>');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, FS, GAP, PAGE_PAD \} from "@\/app\/home\/home-scale"/);
    expect(body).not.toContain('"1rem"');
    expect(code(src("app", "spotlight", "spotlight-table.tsx"))).toContain("height: LIST_ROW_H");
  });
});

// ── 2묶음(2026-10-07): 깊이 읽기 화면 — 틀 READ_FRAME_W 864 · 글 열 READ_MEASURE_W 640 · 본문 FS_READ 15·READ_LINE_H 1.7 ──
describe("엔티티 상세 5면 — 틀 READ_FRAME_W·PAGE_PAD(옛 860·'1rem') · 글 열 READ_MEASURE_W(옛 760)", () => {
  it.each([["authors"], ["benchmarks"], ["concepts"], ["tasks"], ["institutions"]])("%s/[slug]/page.tsx", (dir) => {
    const text = src("app", dir, "[slug]", "page.tsx");
    const body = code(text);
    expect(body).toContain('<main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>');
    // 4묶음: 글자 단 FS(태스크는 배지 FS_BADGE도)가 같은 import 줄에 붙었다. 기관(2026-11-16 자리 줄 — §17.4)은 블록 간격 GAP·관리 접힘의 누르는 높이 TOUCH_TARGET도.
    expect(text).toMatch(/import \{ FS, (FS_BADGE, )?(GAP, )?PAGE_PAD, READ_FRAME_W(, READ_MEASURE_W)?(, TOUCH_TARGET)? \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["maxWidth: 860", "maxWidth: 760", '"1rem"']) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
  it("정의 본문 컨테이너(benchmarks·tasks page·concept-wiki)와 '달라진 것' 문단(authors·institutions)은 READ_MEASURE_W", () => {
    for (const f of [
      ["benchmarks", "[slug]", "page.tsx"], ["tasks", "[slug]", "page.tsx"], ["concepts", "concept-wiki.tsx"],
    ]) {
      // 저자 소개 전문은 2단계(기관 스펙 §17.4 저자)부터 `▸ 관리` 안 절 제목 아래라 위 여백이 없다 — 글 열 폭만 본다
      expect({ f, has: /<div style=\{\{ (marginTop: 16, )?maxWidth: READ_MEASURE_W \}\}>/.test(code(src("app", ...f))) }).toEqual({ f, has: true });
    }
    for (const dir of ["authors", "institutions"]) {
      expect({ dir, has: code(src("app", dir, "[slug]", "page.tsx")).includes('margin: "8px 0 0", maxWidth: READ_MEASURE_W }}>마지막 갱신에서 달라진 것') }).toEqual({ dir, has: true });
    }
    expect(code(src("app", "concepts", "concept-wiki.tsx"))).not.toContain("760");
    // 저자·기관 소개는 머리 끝 소개 칸(app/entity-leads.tsx — 2026-11-27)으로 옮겼다: 한 칸이라 글 열 READ_MEASURE_W로 묶는다(2026-12-06 멈춤 — 내 서재에서 칸이 걷혀 두 칸 분기는 없다).
    expect(code(src("app", "entity-leads.tsx"))).toContain("maxWidth: READ_MEASURE_W");
  });
  it("글 열에 앉는 부품(section-editor 편집 칸·entity-refresh-button 블록)도 READ_MEASURE_W — 옛 760 없음", () => {
    for (const f of ["section-editor.tsx", "entity-refresh-button.tsx"]) {
      const body = code(src("app", f));
      expect({ f, has: body.includes("maxWidth: READ_MEASURE_W") }).toEqual({ f, has: true });
      expect({ f, old: body.includes("760") }).toEqual({ f, old: false });
    }
  });
  it("entity-sections-view: 절·메타 줄·배너·CWC 접이식이 READ_MEASURE_W 넷 · 배너 글자 FS_READ·READ_LINE_H · 옛 760·12.5 없음", () => {
    const text = src("app", "entity-sections-view.tsx");
    const body = code(text);
    expect(body.match(/maxWidth: READ_MEASURE_W/g)).toHaveLength(4);
    expect(body).toContain("fontSize: FS_READ, lineHeight: READ_LINE_H");
    expect(text).toMatch(/import \{ FS, FS_BADGE, FS_READ, READ_LINE_H, READ_MEASURE_W \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["760", "12.5"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
  it("lens-markdown(ConceptMarkdown·TaskMarkdown — 소비처는 상세 5면뿐): 본문 FS_READ·READ_LINE_H 둘 · 옛 14/1.6 없음", () => {
    const text = src("app", "lens-markdown.tsx");
    const body = code(text);
    expect(body.match(/fontSize: FS_READ, lineHeight: READ_LINE_H/g)).toHaveLength(2);
    expect(text).toMatch(/import \{ FS_READ, READ_LINE_H \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["fontSize: 14", "1.6"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
  });
});

// /review(기억 회수) 읽기 틀 핀은 2026-10-20 화면 은퇴와 함께 걷었다(삭제 계약은 tests/jobs/retired-names.test.ts).

describe("리더 /papers/[id] — 세로 스택 분기 TWO_COL_MIN_W(옛 900)", () => {
  it("reader-shell의 미디어 쿼리가 분기 − 1(홈·인박스 min-width 960과 같은 경계)로 적혀 있다", () => {
    const text = src("app", "papers", "[id]", "reader-shell.tsx");
    expect(code(text)).toContain("@media (max-width: ${TWO_COL_MIN_W - 1}px) {");
    expect(text).toMatch(/import \{ FS, FS_BADGE, READ_FRAME_W, TWO_COL_MIN_W \} from "@\/app\/home\/home-scale"/);
    expect(code(text)).not.toContain("900px");
  });
  it("원문 칸이 없으면(서지만 있는 논문 — 2026-11-25) 정보 탭은 읽기 틀 폭(READ_FRAME_W)으로 가운데 — 화면 전폭으로 늘지 않는다", () => {
    const text = src("app", "papers", "[id]", "reader-shell.tsx");
    expect(code(text)).toContain('...(reader ? {} : { maxWidth: READ_FRAME_W, margin: "0 auto", width: "100%" }),');
  });
});

describe("공용 loading·error·not-found — 폭 CONTENT_MAX_W·PAGE_PAD(옛 860·'1rem'; 목록 화면 전환에 폭이 튀지 않게)", () => {
  it.each([["loading"], ["error"], ["not-found"]])("%s.tsx main 폭", (name) => {
    const text = src("app", `${name}.tsx`);
    expect(code(text)).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}');
    expect(text).toMatch(/import \{ CONTENT_MAX_W, FS, PAGE_PAD \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["860", '"1rem"']) expect({ bad, has: code(text).includes(bad) }).toEqual({ bad, has: false });
  });
});

describe("논문 페이지 노트 열 — 글 문단만 640(CSS 리터럴 ↔ READ_MEASURE_W) · 본문 FS_READ·READ_LINE_H · md 제목 세 단 17/15/13", () => {
  const css = fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n"); // 작업 트리 CRLF
  const block = css.slice(css.indexOf(".note-view p, .note-view ul"), css.indexOf("pre code.language-mermaid"));
  it("globals.css: 문단 요소(p·ul·ol·blockquote·h1~h4)에만 max-width 640 — 표·코드는 밖으로 나가도 된다", () => {
    expect(block).toContain(`.note-view p, .note-view ul, .note-view ol, .note-view blockquote,\n.note-view h1, .note-view h2, .note-view h3, .note-view h4 { max-width: ${READ_MEASURE_W}px; }`);
    expect(block).not.toMatch(/\.note-view table \{[^}]*max-width: 640/);
    expect(block).not.toMatch(/\.note-view pre \{[^}]*max-width/);
  });
  it("globals.css: 표 글자 FS_READ · 코드 블록 FS[0] · h1~h4 = FS[1]/FS_READ/FS[0]/FS[0] · 코드 0.92em 그대로 · 옛 13.5·12.5·14 없음", () => {
    expect(block).toMatch(new RegExp(`\\.note-view table \\{[^}]*font-size: ${FS_READ}px;`));
    expect(block).toMatch(new RegExp(`\\.note-view pre \\{[^}]*font-size: ${FS[0]}px;`));
    expect(block).toContain(`.note-view h1 { font-size: ${FS[1]}px;`);
    expect(block).toContain(`.note-view h2 { font-size: ${FS_READ}px;`);
    expect(block).toContain(`.note-view h3 { font-size: ${FS[0]}px;`);
    expect(block).toContain(`.note-view h4 { font-size: ${FS[0]}px;`);
    expect(block).toContain(".note-view code { font-size: 0.92em; }");
    for (const bad of ["13.5px", "12.5px", "font-size: 14px"]) expect({ bad, has: block.includes(bad) }).toEqual({ bad, has: false });
  });
  it("note-view.tsx: 본문·리드 요약은 FS_READ·READ_LINE_H, 절 라벨은 FS[1] — 옛 14.5·15.5·1.75 리터럴 없음", () => {
    const text = src("app", "papers", "[id]", "note-view.tsx");
    const body = code(text);
    expect(body.match(/fontSize: FS_READ, lineHeight: READ_LINE_H/g)).toHaveLength(2);
    expect(body).toContain('role="heading" aria-level={3} style={{ fontSize: FS[1], fontWeight: 700');
    expect(text).toMatch(/import \{ FS, FS_BADGE, FS_READ, READ_LINE_H \} from "@\/app\/home\/home-scale"/);
    for (const bad of ["14.5", "15.5", "1.75"]) expect({ bad, has: body.includes(bad) }).toEqual({ bad, has: false });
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
