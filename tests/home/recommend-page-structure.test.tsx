/**
 * /recommend(2026-10-21 추천 스펙 §4·§6 · 브리프 G) — 구조 테스트.
 *   ① 페이지: 서버 컴포넌트 · force-dynamic · 견주기(표) 규격(CONTENT_MAX_W·PAGE_PAD·TABLE_ROW_H·숫자 열 우측 + tabular-nums) · 표 셋 · h1 terms ·
 *      [새로 뽑기] = /status/jobs [지금 실행]과 같은 부품(RunJobButton — job-row도 그것을 쓴다)
 *   ② 진입점: nav-back 허용·라벨 · ⌘K 페이지 항목 · terms
 *   ③ 클라 번들 규율: pick-actions·run-job-button은 DB·서버 모듈을 값으로 import하지 않는다
 *   ④ 측정 한 줄(measureLine) · 행동 칸(PickActions) · 버튼(RunJobButton) 렌더
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { backLabel, isInternalFrom } from "@/app/nav-back";
import { TERM, tFull } from "@/app/terms";
import { measureLine, MEASURE_BATCHES, pickMetric } from "@/recommend/measure";
import { PickActions } from "@/app/recommend/pick-actions";
import { RunJobButton } from "@/app/run-job-button";
import { FS_BADGE } from "@/app/home/home-scale";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

/** 값 import 지정자 — spotlight-page-structure와 같은 규칙(import type·전부 type 지정은 제외). */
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

describe("/recommend 페이지 구조", () => {
  const src = read("src/app/recommend/page.tsx");
  it("서버 컴포넌트 · force-dynamic · h1 = terms 한 벌", () => {
    expect(src.trimStart().startsWith('"use client"')).toBe(false);
    expect(src).toContain('export const dynamic = "force-dynamic"');
    expect(src).toContain('{tFull("recommend")}');
    expect(tFull("recommend")).toBe("Recommend(추천)");
  });
  it("견주기(표) 규격 — 본문 폭·여백·행 높이·숫자 열(우측 + tabular-nums)·home-scale 값만", () => {
    expect(src).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>');
    expect(src).toMatch(/import \{ CONTENT_MAX_W, FS, GAP, PAGE_PAD, READ_MEASURE_W, TABLE_ROW_H \} from "@\/app\/home\/home-scale"/);
    expect(src).toContain('const numCell: React.CSSProperties = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" };');
    expect(src).toContain("const headRow: React.CSSProperties = { height: TABLE_ROW_H,");
    expect(src).toContain("const bodyRow: React.CSSProperties = { height: TABLE_ROW_H,");
    expect(src).not.toMatch(/fontSize:\s*\d/);
    expect(src).not.toMatch(/marginTop:\s*\d{2}/);
  });
  it("표 셋 — 이번 묶음(자리·제목·연도·인용·지표·이유·행동) · 지난 묶음(최근 8) · 요인(관심·구조·인용 속도·중심)", () => {
    for (const h of ["이번 묶음", "지난 묶음", "요인"]) expect(src).toContain(`<h2 style={h2}>${h}</h2>`);
    for (const th of ["자리", "제목", "이유", "행동", "날짜", "트리거", "중심"]) expect(src).toContain(`<th style={cell}>${th}</th>`);
    for (const th of ["연도", "인용", "지표", "편", "수집", "무시", "미처리", "관심", "구조", "인용 속도(주)"]) expect(src).toContain(`<th style={numCell}>${th}</th>`);
    // 2묶음 E — 점수는 자리마다 뜻이 달라 한 열에 섞지 않는다: 이번 묶음 표의 점수 열은 자리별 지표(숫자 우측·tabular-nums — numCell), 점수는 title로만
    expect(src).not.toContain("<th style={numCell}>점수</th>");
    expect(src).toContain("{pickMetric(p.slot, p.components)}");
    expect(src).toContain("const HISTORY_BATCHES = 8;");
    expect(src).toContain("<PickActions row={{");
  });
  it("원천별 보기(2묶음 C — 옛 /gaps 흡수) — 지난 묶음 아래 · 절 셋(src-gap·src-reception·src-search) · 빈틈 행 id = gapAnchorId · 행마다 [+ 수집] · 칸 부품 gap-cells", () => {
    expect(src).toContain("<h2 style={h2}>원천별 보기</h2>");
    expect(src.indexOf("<h2 style={h2}>지난 묶음</h2>")).toBeLessThan(src.indexOf("<h2 style={h2}>원천별 보기</h2>"));
    const at = (id: string) => src.indexOf(`<h3 id="${id}" style={h3}>`);
    expect([at("src-gap"), at("src-reception"), at("src-search")].every((i) => i > src.indexOf("<h2 style={h2}>원천별 보기</h2>"))).toBe(true);
    expect(at("src-gap")).toBeLessThan(at("src-reception"));
    expect(at("src-reception")).toBeLessThan(at("src-search"));
    expect(src).toContain("id={gapAnchorId(g)}");
    expect(src).toContain("citationGaps(db, SOURCE_GAP_ROWS)");
    expect(src).toContain('loadSourceRows(db, "reception", SOURCE_ROWS)');
    expect(src).toContain('loadSourceRows(db, "search", SOURCE_ROWS)');
    expect(src.match(/<CollectButton /g)).toHaveLength(2); // 빈틈 표 + SourceTable(피인용·검색 공용)
    expect(src.match(/: <NoPdfMark \/>/g)).toHaveLength(2); // 수집 경로가 없으면 자리를 비우지 않고 "PDF 없음"(0071)
    expect(src).toContain('import { GapEvidence, GapTitle } from "./gap-cells";');
    expect(src).toContain("scrollMarginTop: NAV_BAR_H + GAP.inner"); // 앵커로 와도 sticky 내비 밑에 가리지 않는다
  });

  it("[새로 뽑기] = 잡 recommend 수동 회차 — /status/jobs [지금 실행]과 같은 부품(RunJobButton)", () => {
    expect(src).toContain('jobId="recommend" label="추천" text="새로 뽑기"');
    expect(read("src/app/run-job-button.tsx")).toContain("`/api/jobs/${encodeURIComponent(jobId)}/run`");
    expect(read("src/app/status/jobs/job-row.tsx")).toContain("<RunJobButton label={row.label} busy={busy != null} onClick={runNow} />");
  });
});

describe("진입점", () => {
  it("nav-back — /recommend 허용·라벨 · ⌘K 페이지 항목 · terms", () => {
    expect(isInternalFrom("/recommend")).toBe(true);
    expect(backLabel("/recommend")).toBe("← Recommend");
    expect(TERM.recommend).toEqual({ en: "Recommend", ko: "추천" });
    expect(read("src/app/api/palette/route.ts")).toContain('{ label: t("recommend"), href: "/recommend",');
  });
  it("옛 /gaps 진입점 전부 /recommend로(2묶음 C) — ⌘K 인용 빈틈 · /status 지표 칸 · nav-back 허용 목록에서 /gaps 빠짐", () => {
    expect(read("src/app/api/palette/route.ts")).toContain('{ label: t("gaps"), href: "/recommend#src-gap",');
    expect(read("src/app/status/page.tsx")).toContain('href: withFrom("/recommend#src-gap", "/status")');
    expect(isInternalFrom("/gaps")).toBe(false);
    expect(backLabel("/gaps")).toBe("← Back");
  });
});

describe("클라 번들 규율", () => {
  it("pick-actions·run-job-button은 DB·서버 모듈을 값으로 import하지 않는다", () => {
    for (const rel of ["src/app/recommend/pick-actions.tsx", "src/app/run-job-button.tsx", "src/app/home/next-read-block.tsx"]) {
      const src = read(rel);
      expect(src.trimStart().startsWith('"use client"'), rel).toBe(true);
      const bad = valueImports(src).filter((m) => m.includes("drizzle") || m.startsWith("@/db") || m === "@/recommend/store" || m === "@/recommend/profile"
        || m === "@/recommend/pool" || m === "@/recommend/rank" || m.endsWith("/home-data"));
      expect(bad, rel).toEqual([]);
    }
  });
});

describe("measureLine — 측정 한 줄(스펙 §6)", () => {
  const row = (slot: "exploit" | "other_method" | "momentum", action: "collected" | "dismissed" | null) => ({ slot, action });
  it("묶음이 없으면 그 사실", () => {
    expect(measureLine([], 0)).toBe("아직 묶음이 없습니다 — [새로 뽑기]나 주기 회차(7일)가 첫 묶음을 만든다.");
  });
  it("기준(4)보다 적으면 '아직 묶음 N개' · 수집률·무시율·자리별 수집 a/b(그 자리가 없으면 —)", () => {
    const rows = [row("exploit", "collected"), row("exploit", null), row("exploit", "dismissed"), row("other_method", "collected"), row("exploit", null)];
    expect(MEASURE_BATCHES).toBe(4);
    expect(measureLine(rows, 1)).toBe("아직 묶음 1개(5편) — 수집 2편(40%) · 무시 1편(20%) · 자리별 수집 활용 1/4 · 같은 과제·다른 방법 1/1 · 흐름 —");
  });
  it("4묶음이면 '지난 4묶음'", () => {
    expect(measureLine([row("momentum", "collected")], 4)).toBe("지난 4묶음(1편) — 수집 1편(100%) · 무시 0편(0%) · 자리별 수집 활용 — · 같은 과제·다른 방법 — · 흐름 1/1");
  });
});

describe("pickMetric — 자리별 지표 한 칸(2묶음 E)", () => {
  const c = { interest: 0.5612, taskAffinity: 0.4123, methodAffinity: 0.1199, velocity: 15.46, pctStructural: 0.718, pctVelocity: 0.852 };
  it("활용 '관심 · 구조 pct' · 다른 방법 '과제 / 방법 · 속도 pct' · 흐름 '속도 +N/주 · 관심'", () => {
    expect(pickMetric("exploit", c)).toBe("관심 0.56 · 구조 pct 72");
    expect(pickMetric("other_method", c)).toBe("과제 0.41 / 방법 0.12 · 속도 pct 85");
    expect(pickMetric("momentum", c)).toBe("속도 +15.5/주 · 관심 0.56");
  });
  it("칸이 생기기 전 행(백분위 없음)·속도 없음은 '—' — 지어내지 않는다 · 음의 속도는 부호 그대로", () => {
    const old = { interest: 0.3, taskAffinity: 0.2, methodAffinity: 0, velocity: null };
    expect(pickMetric("exploit", old)).toBe("관심 0.30 · 구조 pct —");
    expect(pickMetric("other_method", old)).toBe("과제 0.20 / 방법 0.00 · 속도 pct —");
    expect(pickMetric("momentum", old)).toBe("속도 — · 관심 0.30");
    expect(pickMetric("momentum", { ...old, velocity: -2.04 })).toBe("속도 -2.0/주 · 관심 0.30");
  });
});

describe("PickActions · RunJobButton 렌더", () => {
  const base = { id: "00000000-0000-4000-8000-000000000001", s2Id: "S", arxivId: "2501.00001", openAccessPdfUrl: null, title: "T", action: null, paperId: null };
  it("미처리 3갈래 — arXiv → [+ 수집] · 공개 PDF만 → [+ 수집] · 둘 다 없음 → 'PDF 없음'(배지 글자·muted·이유 title) · [관심 없음]은 늘", () => {
    const h = wrap(<PickActions row={base} />);
    expect(h).toContain("+ 수집");
    expect(h).not.toContain("PDF 없음");
    expect(h).toContain(">관심 없음<");
    const oaOnly = wrap(<PickActions row={{ ...base, arxivId: null, openAccessPdfUrl: "https://x.org/p.pdf" }} />);
    expect(oaOnly).toContain("+ 수집");
    expect(oaOnly).not.toContain("PDF 없음");
    const none = wrap(<PickActions row={{ ...base, arxivId: null }} />);
    expect(none).not.toContain("+ 수집");
    expect(none).toContain(`title="arXiv에도 공개 PDF에도 없어 본문을 받을 수 없다 — S2 페이지에서 직접 확인"`);
    expect(none).toContain(`font-size:${FS_BADGE}px;color:var(--muted)`);
    expect(none).toContain(">PDF 없음<");
    expect(none).toContain(">관심 없음<");
  });
  it("처리됨 — 수집함(논문 열기, ?from=/recommend) · 관심 없음(버튼 없음)", () => {
    const c = wrap(<PickActions row={{ ...base, action: "collected", paperId: "p1" }} />);
    expect(c).toContain('href="/papers/p1?from=%2Frecommend"');
    expect(c).toContain("수집함 · 논문 열기 →");
    const d = wrap(<PickActions row={{ ...base, action: "dismissed" }} />);
    expect(d).toContain(">관심 없음<");
    expect(d).not.toContain("<button");
  });
  it("RunJobButton — aria-label = 잡 이름 + 글자 · 기본 글자 '지금 실행'", () => {
    const h = renderToStaticMarkup(<RunJobButton label="추천" text="새로 뽑기" busy={false} onClick={() => {}} />);
    expect(h).toContain('aria-label="추천 새로 뽑기"');
    expect(h).toContain(">새로 뽑기<");
    expect(renderToStaticMarkup(<RunJobButton label="정리 노트" busy onClick={() => {}} />)).toContain(">지금 실행<");
  });
});
