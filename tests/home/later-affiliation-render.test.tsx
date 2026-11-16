/**
 * 저자 소속 기록 시안(2026-11-16 — afterwards.ts · later-proto.tsx) 정적 렌더 — institution-lane-render.test.tsx와 같은 기법.
 * 잡는 계약:
 *   논문 페이지 — line: 기준 줄 바로 밑 한 줄이 통째로 펼침 버튼(aria-expanded · aria-controls="inst-panel-later") · 기관 이름만 --text ·
 *     누르는 높이 TOUCH_TARGET · 처음엔 펼친 칸이 없다 / chip: 칩 줄 끝의 테두리 없는 칩(첫 쪽 칩 뒤 · 기준 줄 앞) / 칩이 없어도 줄은 선다 /
 *     펼친 칸: 기관 페이지·저자 페이지(?from)·arXiv 판(밖 — 새 창) 링크, 이름 옆에 기호 없음.
 *   기관 페이지 — section: ⑥ 뒤 따로 선 절(머리가 세는 규칙을 밝힌다 · 10행 뒤는 접힘) / inline: ⑥ 안 낱말 꼬리표·흐린 제목(⑥ 머리 수 무변) /
 *     authors: ⑧ 들어온 사람 단위 표 / 범위 전환 링크가 시안을 싣는다.
 *   시안 막대 — 떠 있다(fixed) · "시안" 표지 · 현재 = aria-current · 누르는 높이 44 · 근거 토글 · 상태 한 마디.
 *   말 — "나중에"가 없다 · 날짜가 선다 · 이름 뒤에 †·*가 붙지 않는다. 배선 — 두 페이지의 기본 시안(line·section)과 막대.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { InstitutionLane, LaterPanelBox, type LaterLaneView } from "@/app/papers/[id]/institution-lane";
import type { PaperInstitutionChip } from "@/app/papers/[id]/paper-hub-data";
import {
  InstitutionLaterPapers, InstitutionMoves, InstitutionPapers, LATER_SECTION_ROWS, mergeLaterRows, paperScopeHref,
} from "@/app/institutions/institution-tables";
import {
  INSTITUTION_LATER_VARIANTS, LATER_REFS, LaterProtoBar, PAPER_LATER_VARIANTS, ProtoRefTag, institutionLaterStatus, paperLaterStatus,
  parseLaterVariant, protoHref,
} from "@/app/institutions/[slug]/later-proto";
import type { InstitutionLaterRowView, InstitutionLaterView, LaterPanel, PaperAfterwards } from "@/institutions/afterwards";
import type { InstitutionPaperRow } from "@/classify/lens-queries";
import { withFrom } from "@/app/nav-back";
import { TOUCH_TARGET } from "@/app/home/home-scale";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const ADAM = "1c38ee4a-4d25-4a8e-9324-ac9aa936992e";
const FROM = `/papers/${ADAM}`;
const chips: PaperInstitutionChip[] = [
  { key: "uva", slug: "university-of-amsterdam", name: "University of Amsterdam", authorCount: 1, emptyNote: null,
    authors: [{ id: "k", slug: "diederik-p-kingma", name: "Diederik P. Kingma", source: "printed", note: "University of Amsterdam", now: null, profile: null }] },
  { key: "uoft", slug: "university-of-toronto", name: "University of Toronto", authorCount: 1, emptyNote: null,
    authors: [{ id: "b", slug: "jimmy-ba", name: "Jimmy Ba", source: "printed", note: "University of Toronto", now: null, profile: null }] },
];
const panel: LaterPanel = {
  head: "첫 쪽엔 없는 기관 · 2014년 12월 v1 이후의 저자 기록",
  groups: [{
    name: "OpenAI", slug: "openai",
    persons: [{ name: "Diederik P. Kingma", slug: "diederik-p-kingma", facts: [{
      text: "2017년 1월 v9 첫 쪽 · University of Amsterdam과 함께", quote: "University of Amsterdam, OpenAI",
      links: [{ href: "https://arxiv.org/abs/1412.6980v9", label: "arXiv v9 ↗", external: true }, { href: "/papers/vae", label: "Auto-Encoding Variational Bayes →", external: false }],
    }] }],
  }],
  unfoldedNote: "기관 목록에 아직 없는 이름 1개는 세지 않음 · Alignment Research Center",
};
const later = (variant: "line" | "chip", over: Partial<LaterLaneView> = {}): LaterLaneView => ({
  variant, lead: "OpenAI", rest: "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽", panel, ...over,
});
const lane = (items: PaperInstitutionChip[], l?: LaterLaneView) =>
  render(<InstitutionLane label="기관" from={FROM} items={items} basis="논문 첫 쪽에 적힌 소속" later={l} />);

describe("논문 페이지 — line 시안(레인 밑 한 줄)", () => {
  it("기준 줄 바로 밑 한 줄 전체가 펼침 버튼 · 기관 이름만 --text · 누르는 높이 44 · 처음엔 펼친 칸 없음 · 호버 문구 없음", () => {
    const html = lane(chips, later("line"));
    expect(html).toContain('aria-controls="inst-panel-later"');
    const btn = html.slice(html.lastIndexOf("<button", html.indexOf('aria-controls="inst-panel-later"')), html.indexOf("</button>", html.indexOf('aria-controls="inst-panel-later"')));
    expect(btn).toContain('aria-expanded="false"');
    expect(btn).toContain(`min-height:${TOUCH_TARGET}px`);
    expect(btn).toContain('<span style="color:var(--text)">OpenAI</span> · 2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽');
    expect(html.indexOf("논문 첫 쪽에 적힌 소속")).toBeLessThan(html.indexOf('aria-controls="inst-panel-later"')); // 기준 줄 다음
    expect(html).not.toContain('role="region"');
    expect(html).not.toContain("title=");
    expect(html).not.toContain("시안 근거"); // 근거는 켰을 때만
    expect(lane(chips, later("line", { refs: LATER_REFS.line }))).toContain(`시안 근거 ${LATER_REFS.line}`);
  });
  it("칩이 없는 논문도 줄은 선다 · 시안이 없으면 지금 레인 그대로(빈 레인 생략)", () => {
    expect(lane([], later("line"))).toContain('aria-controls="inst-panel-later"');
    expect(lane([])).toBe("");
    expect(lane(chips)).not.toContain("inst-panel-later");
  });
});

describe("논문 페이지 — chip 시안(칩 줄 끝)", () => {
  it("첫 쪽 칩 뒤·기준 줄 앞의 테두리 없는 칩이 같은 펼친 칸을 연다", () => {
    const html = lane(chips, later("chip"));
    const at = html.indexOf('aria-controls="inst-panel-later"');
    expect(at).toBeGreaterThan(html.indexOf("University of Toronto"));
    expect(at).toBeLessThan(html.indexOf("논문 첫 쪽에 적힌 소속"));
    const btn = html.slice(html.lastIndexOf("<button", at), html.indexOf("</button>", at));
    expect(btn).toContain("border:1px solid transparent");
    expect(btn).toContain('<span style="color:var(--text)">OpenAI</span>');
    expect(html.match(/<button/g)).toHaveLength(3);
  });
});

describe("논문 페이지 — 펼친 칸(저자 기록)", () => {
  it("기관 페이지·저자 페이지는 ?from · arXiv 판은 새 창 · 다른 논문은 서재 링크 · 인쇄 원문은 따옴표 · 못 접은 이름 수", () => {
    const html = render(<LaterPanelBox id="inst-panel-later" panel={panel} from={FROM} />);
    expect(html).toContain('role="region"');
    expect(html).toContain("첫 쪽엔 없는 기관 · 2014년 12월 v1 이후의 저자 기록");
    expect(html).toContain(`href="${withFrom("/institutions/openai", FROM)}"`);
    expect(html).toContain(`href="${withFrom("/authors/diederik-p-kingma", FROM)}"`);
    expect(html).toContain('href="https://arxiv.org/abs/1412.6980v9" target="_blank" rel="noreferrer"');
    expect(html).toContain(`href="${withFrom("/papers/vae", FROM)}"`);
    expect(html).toContain("&quot;University of Amsterdam, OpenAI&quot;");
    expect(html).toContain("기관 목록에 아직 없는 이름 1개는 세지 않음");
    expect(html).toMatch(/>Diederik P\. Kingma<\/a><span/); // 이름 뒤에 바로 기호가 붙지 않는다
  });
});

// ── 기관 페이지 ──────────────────────────────────────────────────────────────────────────────
const BACK = "/institutions/openai";
const laterRow = (paperId: string, year: string, date: string, title: string, over: Partial<InstitutionLaterRowView> = {}): InstitutionLaterRowView => ({
  paperId, title, year, date, persons: [{ slug: "diederik-p-kingma", short: "Kingma", rest: "2017년 1월 v9에 OpenAI" }], more: 0, ...over,
});
const own = (id: string, year: string | null, title: string): InstitutionPaperRow => ({ id, title, year, via: "author_affiliation", authors: [], authorCount: 2 });
const view = (rows: InstitutionLaterRowView[]): InstitutionLaterView => ({
  title: `OpenAI로 오기 전 저자가 쓴 논문 ${rows.length}편`,
  head: `OpenAI로 오기 전 저자가 쓴 논문 ${rows.length}편 · 첫 쪽엔 OpenAI 없음`,
  arrivalsHead: "OpenAI로 온 저자 1명 · 그 기록 날짜 전에 쓴 서재 논문",
  recordLabel: "OpenAI 기록",
  rows,
  arrivals: [{ slug: "diederik-p-kingma", name: "Diederik P. Kingma", record: "2017년 1월 Adam v9 첫 쪽", more: 1, papers: [
    { paperId: ADAM, title: "Adam: A Method for Stochastic Optimization", year: "2014" }, { paperId: "vae", title: "Auto-Encoding Variational Bayes", year: "2013" },
  ] }],
});

describe("기관 페이지 — section 시안(⑥ 뒤 따로 선 절)", () => {
  it("머리가 세는 규칙을 밝힌다 · 행 = 해 · 제목(→ 논문) · 사람(→ 저자) 꼬리 · 이 기관 편수에 세지 않는다는 한 줄", () => {
    const html = render(<InstitutionLaterPapers view={view([laterRow(ADAM, "2014", "2014-12-22", "Adam: A Method for Stochastic Optimization")])} backPath={BACK} />);
    expect(html).toContain('id="later-papers"');
    expect(html).toContain("OpenAI로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 OpenAI 없음");
    expect(html).toContain("이 기관 편수·궤적·순위에 세지 않습니다");
    expect(html).toContain(`href="${withFrom(`/papers/${ADAM}`, BACK)}"`);
    expect(html).toContain(`href="${withFrom("/authors/diederik-p-kingma", BACK)}"`);
    expect(html).toMatch(/>Kingma<\/a>, 2017년 1월 v9에 OpenAI/); // 사용자 예시 행 꼴 · 이름 옆 기호 없음
    expect(html).not.toContain("저자 기록"); // 꼬리표는 inline 시안의 몫
    expect(html).not.toContain("<details");
  });
  it(`앞 ${LATER_SECTION_ROWS}행 뒤는 접는다(그 외 n편 — 누르는 높이 44)`, () => {
    const rows = Array.from({ length: LATER_SECTION_ROWS + 2 }, (_, i) => laterRow(`p${i}`, "2014", "2014-01-01", `Paper ${i}`));
    const html = render(<InstitutionLaterPapers view={view(rows)} backPath={BACK} />);
    expect(html).toContain("그 외 2편");
    expect(html.indexOf("Paper 9")).toBeLessThan(html.indexOf("<details"));
    expect(html.indexOf("Paper 10")).toBeGreaterThan(html.indexOf("<details"));
    expect(html).toContain(`min-height:${TOUCH_TARGET}px`);
  });
  it("⑥ 머리 곁말은 같은 페이지 링크(#later-papers)만 — ⑥ 편수는 그대로", () => {
    const html = render(<InstitutionPapers papers={[own("o1", "2018", "Own")]} backPath={BACK} laterJump={{ text: "OpenAI로 오기 전 저자가 쓴 논문 1편 ↓", href: "#later-papers" }} />);
    expect(html).toContain("연도별 서재 논문 1편");
    expect(html).toContain('href="#later-papers"');
  });
});

describe("기관 페이지 — inline 시안(⑥ 안 꼬리표)", () => {
  it("해 자리에 끼우되 머리 수는 이 기관 논문만 · 낱말 꼬리표 · 흐린 제목 · 머리 곁말이 세지 않음을 밝힌다", () => {
    const html = render(<InstitutionPapers
      papers={[own("o1", "2013", "Own 2013"), own("o2", "2018", "Own 2018"), own("o3", null, "Own undated")]}
      backPath={BACK}
      later={{ rows: [laterRow(ADAM, "2014", "2014-12-22", "Adam")] }}
    />);
    expect(html).toContain("연도별 서재 논문 3편");
    expect(html).toContain("저자 기록으로 이어진 1편은 세지 않음");
    expect(html.indexOf("Own 2013")).toBeLessThan(html.indexOf(">Adam<"));
    expect(html.indexOf(">Adam<")).toBeLessThan(html.indexOf("Own 2018"));
    const row = html.slice(html.lastIndexOf("<div", html.indexOf("저자 기록</span>")), html.indexOf("</div>", html.indexOf(">Adam<")));
    expect(row).toContain("저자 기록");
    expect(row).toMatch(/color:var\(--muted\)[^"]*"[^>]*>Adam</);
  });
  it("mergeLaterRows — 같은 해면 이 기관 논문 뒤 · 해 없는 행 앞 · 끼운 행끼리는 날짜 오름", () => {
    const merged = mergeLaterRows(
      [own("a", "2014", "A"), own("b", "2016", "B"), own("z", null, "Z")],
      [laterRow("l2", "2014", "2014-12-01", "L2"), laterRow("l1", "2014", "2014-02-01", "L1"), laterRow("l3", "2020", "2020-01-01", "L3")],
    );
    expect(merged.map((m) => (m.kind === "own" ? m.row.id : m.row.paperId))).toEqual(["a", "l1", "l2", "b", "l3", "z"]);
  });
});

describe("기관 페이지 — authors 시안(⑧ 들어온 사람 단위)", () => {
  it("유입 표 아래 사람 행 — 저자(→ 저자 페이지) · 기록(날짜·근거) · 첫 논문은 보이고 나머지는 접힘", () => {
    const html = render(<InstitutionMoves movesIn={[]} movesOut={[]} backPath={BACK} slug="openai" arrivals={{ head: view([]).arrivalsHead, rows: view([]).arrivals, recordLabel: "OpenAI 기록" }} />);
    expect(html).toContain("OpenAI로 온 저자 1명 · 그 기록 날짜 전에 쓴 서재 논문");
    expect(html).toContain("OpenAI 기록");
    expect(html).toContain("2017년 1월 Adam v9 첫 쪽 외 1건");
    expect(html.indexOf("2014 Adam: A Method for Stochastic Optimization")).toBeLessThan(html.indexOf("<details"));
    expect(html).toContain("외 1편");
    expect(html.indexOf("유입 없음")).toBeLessThan(html.indexOf("OpenAI로 온 저자"));
    expect(html.indexOf("OpenAI로 온 저자")).toBeLessThan(html.indexOf("유출 없음"));
    expect(render(<InstitutionMoves movesIn={[]} movesOut={[]} backPath={BACK} slug="openai" />)).not.toContain("OpenAI로 온 저자");
  });
  it("범위 전환 링크가 보던 시안을 싣는다(없으면 전과 같은 주소)", () => {
    expect(paperScopeHref("google", "direct", null, { later: "inline", refs: "1" })).toBe("/institutions/google?scope=direct&later=inline&refs=1#papers");
    expect(paperScopeHref("google", "family", null, { later: "authors" })).toBe("/institutions/google?later=authors#papers");
    expect(paperScopeHref("google", "family")).toBe("/institutions/google#papers");
  });
});

describe("시안 막대 · 고르기", () => {
  it("떠 있는 막대 — 시안 표지 · 현재 = aria-current · 누르는 높이 44 · 근거 토글 · 상태 한 마디", () => {
    const html = render(<LaterProtoBar
      title="저자 소속 기록"
      options={PAPER_LATER_VARIANTS.map((v) => ({ key: v, label: v, href: protoHref(FROM, { from: "/library" }, { later: v }) }))}
      current="line" refsOn={false} refsHref={protoHref(FROM, { later: "chip" }, { refs: "1" })} status="이 논문 1곳"
    />);
    expect(html).toContain('aria-label="시안 고르기"');
    expect(html).toContain("position:fixed");
    expect(html).toContain("시안 · 저자 소속 기록");
    expect(html.match(/min-height:44px/g)).toHaveLength(PAPER_LATER_VARIANTS.length + 1);
    expect(html).toMatch(/aria-current="page"[^>]*>line</);
    expect(html).toContain(`href="${FROM}?from=%2Flibrary&amp;later=chip"`);
    expect(html).toContain(`href="${FROM}?later=chip&amp;refs=1"`);
    expect(html).toContain(">근거<");
    expect(html).toContain("이 논문 1곳");
  });
  it("?later= 해석 — 모르는 값·없음은 기본 · protoHref는 null이면 지운다 · 근거 꼬리표는 값이 있을 때만", () => {
    expect(parseLaterVariant(undefined, PAPER_LATER_VARIANTS, "line")).toBe("line");
    expect(parseLaterVariant("chip", PAPER_LATER_VARIANTS, "line")).toBe("chip");
    expect(parseLaterVariant(["head", "off"], PAPER_LATER_VARIANTS, "line")).toBe("head");
    expect(parseLaterVariant("section", PAPER_LATER_VARIANTS, "line")).toBe("line");
    expect(parseLaterVariant("inline", INSTITUTION_LATER_VARIANTS, "section")).toBe("inline");
    expect(protoHref("/institutions/openai", { refs: "1", scope: "direct" }, { refs: null })).toBe("/institutions/openai?scope=direct");
    expect(render(<ProtoRefTag text={null} />)).toBe("");
    expect(render(<ProtoRefTag text="13·14" />)).toContain("시안 근거 13·14");
  });
  it("상태 한 마디 — 따지지 않은 까닭을 말한다", () => {
    const v = (over: Partial<PaperAfterwards>): PaperAfterwards => ({ paperId: "p", paperDate: null, skipped: null, groups: [], verifiedOnly: [], unfolded: [], ...over });
    expect(paperLaterStatus(null)).toBe("기록을 읽지 못함");
    expect(paperLaterStatus(v({ skipped: "no_reading" }))).toBe("첫 쪽 읽기 전 · 따지지 않음");
    expect(paperLaterStatus(v({ unfolded: ["Ohm Chip"] }))).toBe("해당 없음 · 목록에 없는 이름 1개");
    expect(paperLaterStatus(v({}))).toBe("이 논문엔 해당 없음");
    expect(institutionLaterStatus({ institutionId: "i", name: "OpenAI", familyWide: false, rows: [], arrivals: [], verifiedOnly: [] })).toBe("이 기관엔 해당 없음");
  });
});

describe("말 · 배선", () => {
  it("그려진 말에 \"나중에\"가 없고 날짜가 서며 이름 뒤에 †·*가 붙지 않는다", () => {
    const htmls = [
      lane(chips, later("line")), lane(chips, later("chip")), render(<LaterPanelBox id="x" panel={panel} from={FROM} />),
      render(<InstitutionLaterPapers view={view([laterRow(ADAM, "2014", "2014-12-22", "Adam")])} backPath={BACK} />),
    ];
    for (const html of htmls) {
      expect(html).not.toContain("나중에");
      expect(html).toMatch(/\d{4}년/);
      expect(html).not.toMatch(/(Kingma|Jimmy Ba)(<\/a>)?\s*[†*‡]/);
    }
  });
  it("논문 페이지: 기본 line · 레인에 later · 머리 꼬리는 head 시안만 · 막대 / 기관 페이지: 기본 section · 세 자리 · 막대", () => {
    const paperPage = fs.readFileSync(path.join(process.cwd(), "src", "app", "papers", "[id]", "page.tsx"), "utf8");
    expect(paperPage).toContain('parseLaterVariant(searchParams.later, PAPER_LATER_VARIANTS, "line")');
    expect(paperPage).toContain("later={laterLane}");
    expect(paperPage).toContain('laterVariant === "head" ? paperLaterHead(afterwards)');
    expect(paperPage).toContain("<LaterProtoBar");
    const instPage = fs.readFileSync(path.join(process.cwd(), "src", "app", "institutions", "[slug]", "page.tsx"), "utf8");
    expect(instPage).toContain('parseLaterVariant(searchParams.later, INSTITUTION_LATER_VARIANTS, "section")');
    expect(instPage).toContain('laterVariant === "section" && (');
    expect(instPage).toContain('laterVariant === "inline"');
    expect(instPage).toContain('laterVariant === "authors"');
    expect(instPage).toContain("<LaterProtoBar");
    // 세지 않는다 — 머리·궤적·⑥ 편수의 재료는 그대로 detail에서 온다
    expect(instPage).toContain("<InstitutionHeader detail={detail} />");
    expect(instPage).toContain("<TrajectoryBars trajectory={detail.trajectory}");
  });
});
