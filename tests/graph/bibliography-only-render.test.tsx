/**
 * 서지만 있는 논문(2026-11-25 — 본문 PDF가 없는 논문)의 화면 — 지도 별(속이 빈 옅은 별) · 별 카드 한 줄 · 논문 페이지 알림 · 화면 점(AnchorStar hollow) · 말 한 벌.
 * 별은 가짜 캔버스 문맥으로 그린 호출을 센다(그리기 순서·알파·고리) — 실 캔버스 없음.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { drawStar, type StarParams, type StarSprites } from "@/app/graph/star-render";
import { LIGHT_BIBLIO_K, LIGHT_RESIDUAL_RING_W } from "@/graph/fx-scale";
import { LineageCard } from "@/app/graph/lineage-card";
import { NoPdfNotice, noPdfLinks, hostOf } from "@/app/papers/[id]/no-pdf-notice";
import { AnchorStar, anchorStarStyle } from "@/app/anchor-star";
import {
  BIBLIO_ONLY, BIBLIO_ONLY_HEAD, BIBLIO_ONLY_LEGEND, BIBLIO_ONLY_NOTE_EMPTY, CARD_UPLOAD_LINK, NO_PDF_REASON_TEXT, PDF_UPLOAD_HINT, noPdfReasonLine,
} from "@/papers/no-pdf";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

/** 그린 것을 적는 가짜 2D 문맥 — drawImage(빛 칸)·arc+stroke(고리)·globalAlpha만 본다. */
function fakeCtx() {
  const log: { op: string; alpha: number; w?: number }[] = [];
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: "source-over", shadowBlur: 0, strokeStyle: "", lineWidth: 0, filter: "none",
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, beginPath() {}, ellipse() {},
    arc() {}, stroke() { log.push({ op: "stroke", alpha: ctx.globalAlpha, w: ctx.lineWidth }); },
    drawImage(..._a: unknown[]) { log.push({ op: "draw", alpha: ctx.globalAlpha }); },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}
const sprites: StarSprites = { atlas: () => ({}) as HTMLCanvasElement, spike: () => ({}) as HTMLCanvasElement };
const tw = { coreA: 1, midMul: 1, midCap: 1, midRMul: 1 };
const base: StarParams = {
  x: 0, y: 0, r: 12, gs: 1, hue: "#6f9dff", k: 1, bright: 0.4, mine: false, inside: false, caught: 0, comet: null,
  spike: "long", role: null, tw, ring: null,
};

describe("지도 별 — 서지만 있는 별은 속이 빈 옅은 별(계보·출처 같은 한 벌)", () => {
  it("보통 별: ③ → ② → 빛살(두 번) → ① 코어(채움 — drawImage) · 고리 없음", () => {
    const { ctx, log } = fakeCtx();
    drawStar(ctx, sprites, base);
    expect(log.map((l) => l.op)).toEqual(["draw", "draw", "draw", "draw", "draw"]);
  });

  it("서지만: 코어는 앵커 색 빈 고리(stroke — 두께 코어 × LIGHT_RESIDUAL_RING_W) · 빛살 없음 · 세 겹 알파 × LIGHT_BIBLIO_K", () => {
    const plain = fakeCtx();
    drawStar(plain.ctx, sprites, base);
    const { ctx, log } = fakeCtx();
    drawStar(ctx, sprites, { ...base, bodiless: true });
    expect(log.map((l) => l.op)).toEqual(["draw", "draw", "stroke"]); // ③ · ② · 고리 — 빛살·채운 코어 없음
    expect(log[0].alpha).toBeCloseTo(plain.log[0].alpha * LIGHT_BIBLIO_K, 6);
    expect(log[1].alpha).toBeCloseTo(plain.log[1].alpha * LIGHT_BIBLIO_K, 6);
    expect(log[2].alpha).toBeCloseTo(LIGHT_BIBLIO_K, 6); // 코어(고리) 알파 = k × 떨림 1
    const coreR = Math.min(12 * 0.45, 5); // LIGHT_CORE_R · LIGHT_CORE_MAX_PX
    expect(log[2].w).toBeCloseTo(coreR * LIGHT_RESIDUAL_RING_W, 6);
  });

  it("흐림·점화 비율(k)과 곱해진다 — 흐린 서지만 별은 더 옅다", () => {
    const { ctx, log } = fakeCtx();
    drawStar(ctx, sprites, { ...base, bodiless: true, k: 0.5 });
    expect(log[2].alpha).toBeCloseTo(0.5 * LIGHT_BIBLIO_K, 6);
  });
});

describe("별 카드 — 서지만 있는 논문 한 줄", () => {
  const node = { id: "p-acm", title: "The Information Visualizer", hue: "#6f9dff" };
  const noop = () => {};
  const wrap = (el: React.ReactElement) => renderToStaticMarkup(el);

  it("`서지만 있는 논문 · 까닭 · PDF 올리기 →`(논문 페이지로) — 까닭마다 그 한 마디", () => {
    for (const reason of ["no_open_pdf", "blocked", "gone"] as const) {
      const html = wrap(<LineageCard node={node} extra={null} onClose={noop} noPdf={reason} />).replace(/<!-- -->/g, "");
      expect(html).toContain("data-no-pdf");
      expect(html).toContain(`>${BIBLIO_ONLY}</span> · ${NO_PDF_REASON_TEXT[reason]} · `);
      expect(html).toContain(`>${CARD_UPLOAD_LINK}</a>`);
      expect(html).toMatch(/href="\/papers\/p-acm\?from=/);
      expect(html).toContain(`title="${PDF_UPLOAD_HINT}"`);
    }
  });

  it("본문이 있는 별·폴드 peek에는 줄이 없다(peek은 별 모양이 말한다 — half부터)", () => {
    expect(wrap(<LineageCard node={node} extra={null} onClose={noop} />)).not.toContain("data-no-pdf");
    expect(wrap(<LineageCard variant="sheet" sheetStage="peek" node={node} extra={null} onClose={noop} noPdf="blocked" />)).not.toContain("data-no-pdf");
    expect(wrap(<LineageCard variant="sheet" sheetStage="half" node={node} extra={null} onClose={noop} noPdf="blocked" />)).toContain("data-no-pdf");
  });
});

describe("논문 페이지 알림 — 머리 · 까닭(확인한 날) · PDF를 구할 곳 · 올리는 칸", () => {
  const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
  const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>).replace(/<!-- -->/g, "");
  const AT = new Date(Date.UTC(2026, 10, 25, 3, 0)); // vitest TZ=UTC

  it("막힌 공개 PDF — 그 주소 열기(호스트) · DOI · 브라우저에서 받아 올리면 된다는 말 · 올리는 칸(한 문장)", () => {
    const html = render(<NoPdfNotice paperId="p1" reason="blocked" at={AT} openAccessPdfUrl="https://dl.acm.org/doi/pdf/10.1145/108844.108874" doi="10.1145/108844.108874" />);
    expect(html).toContain(BIBLIO_ONLY_HEAD);
    expect(html).toContain("공개 PDF를 받지 못함 — 사이트가 자동 내려받기에 PDF를 주지 않음(2026년 11월 25일 확인)");
    expect(html).toContain('href="https://dl.acm.org/doi/pdf/10.1145/108844.108874"');
    expect(html).toContain(">공개 PDF 주소 열기(dl.acm.org) ↗</a>");
    expect(html).toContain('href="https://doi.org/10.1145/108844.108874"');
    expect(html).toContain(">DOI 10.1145/108844.108874 ↗</a>");
    expect(html).toContain("브라우저에서 받은 PDF를 아래에 올리면 됩니다.");
    expect(html).toContain(PDF_UPLOAD_HINT);
    expect(html).toContain('type="file"');
  });

  it("공개 PDF가 없는 까닭에는 주소 링크가 없다(DOI만) · DOI도 없으면 링크 줄이 없다", () => {
    expect(noPdfLinks({ reason: "no_open_pdf", openAccessPdfUrl: "https://x.org/a.pdf", doi: "10.1/x" }).map((l) => l.key)).toEqual(["doi"]);
    expect(noPdfLinks({ reason: "gone", openAccessPdfUrl: "https://www.example.edu/a.pdf", doi: null }).map((l) => l.text)).toEqual(["공개 PDF 주소 열기(example.edu) ↗"]);
    const html = render(<NoPdfNotice paperId="p1" reason="no_open_pdf" at={null} openAccessPdfUrl={null} doi={null} />);
    expect(html).toContain(NO_PDF_REASON_TEXT.no_open_pdf);
    expect(html).not.toContain("↗");
    expect(hostOf("not a url")).toBeNull();
  });

  it("말 한 벌(용어집 §17.1) — 까닭 줄 · 노트 빈 상태 · 범례", () => {
    expect(noPdfReasonLine("gone", "2026년 11월 25일")).toBe("공개 PDF를 받지 못함 — 알려진 주소에 파일이 없음(2026년 11월 25일 확인)");
    expect(noPdfReasonLine("no_open_pdf", null)).toBe("공개 PDF 없음 — arXiv에 없고 공개된 PDF 주소도 알려지지 않음");
    expect(BIBLIO_ONLY_NOTE_EMPTY).toBe("정리 노트 없음 — 본문(PDF)이 없어 만들지 않았습니다. PDF를 올리면 만듭니다.");
    expect(BIBLIO_ONLY_LEGEND).toBe("속이 빈 옅은 별 = 서지만 있는 논문(본문 PDF 없음)");
  });
});

describe("화면 점 — AnchorStar hollow(서재 목록·범례 견본)", () => {
  it("앵커 색 빈 고리 + 옅음 · 보통 점은 채운 별 · 잔여는 원래 빈 고리", () => {
    const hollow = anchorStarStyle("#6f9dff", 7, true);
    expect(hollow.background).toBe("transparent");
    expect(String(hollow.border)).toMatch(/solid/);
    expect(hollow.opacity).toBe(0.7);
    expect(anchorStarStyle("#6f9dff", 7).background).toMatch(/radial-gradient/);
    expect(renderToStaticMarkup(<AnchorStar hue="#6f9dff" size={7} hollow />)).toContain("background:transparent");
  });
});

describe("자리 — 서재 목록 표지 · 논문 페이지 · 인박스(소스 구조 — 서버 컴포넌트는 DB 없이 그리지 않는다)", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

  it("서재 목록 — 한 술어(isBibliographyOnly)로 앵커 점을 속이 빈 옅은 별로 · 표지 `서지만 있는 논문`(title = 본문 없음 + 까닭·날)", () => {
    // 2026-11-26: 서버 재료(library-data — 술어·까닭 문구)와 클라 목록(library-list — 별·표지)으로 나뉘었다
    const data = read("src/app/library/library-data.ts");
    expect(data).toContain("isBibliographyOnly(p) && p.noPdfReason != null");
    expect(data).toContain("`본문(PDF) 없음 — ${noPdfReasonLine(");
    const list = read("src/app/library/library-list.tsx");
    expect(list).toContain("<AnchorStar hue={chip.hue} size={7} hollow={r.noPdf != null} />");
    expect(list).toContain("{BIBLIO_ONLY}");
    expect(list).toContain("title={r.noPdf}");
  });

  it("논문 페이지 — 원문 칸 없음(reader={!biblioOnly}) · 머리 알림 NoPdfNotice · 노트 빈 상태 · 옛 AttachPdf 칸은 까닭 없는 PDF 없음에만", () => {
    const src = read("src/app/papers/[id]/page.tsx");
    expect(src).toContain("const biblioOnly = isBibliographyOnly(paper);");
    expect(src).toContain("reader={!biblioOnly}");
    expect(src).toContain("<NoPdfNotice paperId={id} reason={paper.noPdfReason} at={paper.noPdfAt} openAccessPdfUrl={paper.openAccessPdfUrl} doi={paper.doi} />");
    expect(src).toContain("{BIBLIO_ONLY_NOTE_EMPTY}");
    expect(src).toContain("{!paper.pdfPath && !biblioOnly && <AttachPdf paperId={id} />}");
  });

  it("인박스 수집 복구 — 옛 회색 목록(서재 밖 논문)은 걷었다", () => {
    expect(read("src/app/inbox/page.tsx")).not.toMatch(/OutsideLibrary|outside-library/);
    expect(read("src/inbox/load-repair.ts")).not.toMatch(/listOutsideCaptures|outside:/);
    expect(read("src/capture/ledger.ts")).not.toMatch(/OUTSIDE_LIBRARY_CAPTURE|listOutsideCaptures|outsideKeyOf/);
  });

  it("지도 — 별 그리기에 서지만 표지(bodiless) · 범례 줄(있을 때만) · 별 카드 한 줄", () => {
    const src = read("src/app/graph/graph3-client.tsx");
    expect(src).toContain("bodiless: n.noPdf != null,");
    expect(src).toContain("{bibliographyOnly > 0 && <LegendRow kind=\"hollow\"");
    expect(src).toContain("noPdf={cardNoPdf}");
  });
});
