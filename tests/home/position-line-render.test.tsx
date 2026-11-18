/**
 * 자리 줄 부품(app/position-line.tsx — 기관 스펙 §17.2·§17.3) · 논문 저자 블록(paper-author-block.tsx — §17.4 논문) · 기관 고르기 블록
 * (institution-blocks.tsx — §17.4 기관) 정적 렌더. 잡는 계약:
 *   - 줄 꼴: 이름(링크 · ?from=) · 칸 사이 ` · ` · 출처 단추(aria-expanded · 누르는 높이 44는 CSS .pl-src) · 처음엔 출처 칸이 닫혀 있다 ·
 *     호버 문구(title) 없음 · 이름 옆 기호(†·*·✓) 없음 · 출처가 없는 줄도 같은 자리(빈 칸)로 높이가 같다.
 *   - 표 꼴: 열 머리 다섯(role=columnheader) · 칸 넷 + 좁은 칸 사슬(pl-compact) · 고정 꼬리(pl-keep — 기관 이름이 먼저 줄어든다).
 *   - 출처 칸: 앞말 · "원문" · 판 링크(새 창) · 덧말.
 *   - 저자 블록: 요약 줄 · `저자 N명 모두 보기 ▾`(aria-expanded) · 접힌 줄도 문서에 있다(hidden).
 *   - 고르기: 세로 목록(role=radiogroup) · 고른 것 aria-checked · 사람 표의 처음 고르기 = 사람이 있는 첫 고르기.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ChoiceList, PositionLines, SourcePanelBox } from "@/app/position-line";
import { PaperAuthorBlockView } from "@/app/papers/[id]/paper-author-block";
import { InstitutionPaperLists, InstitutionPeople } from "@/app/institutions/institution-blocks";
import { withFrom } from "@/app/nav-back";
import type { PaperAuthorBlock, PeopleRowView, PositionLineView, SourcePanel } from "@/institutions/position-view";
import { PEOPLE_VIEWS, peopleColumns, peopleViewText } from "@/institutions/position-words";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const FROM = "/papers/adam";
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"');

const panel: SourcePanel = {
  items: [
    { parts: [{ text: "2014년 12월 판에 적힌 소속" }], quote: "University of Amsterdam", links: [] },
    { parts: [{ text: "2017년 1월 개정판에 적힌 소속" }], quote: "University of Amsterdam, OpenAI", links: [{ label: "arXiv v9 ↗", href: "https://arxiv.org/abs/1412.6980v9", external: true }] },
    { parts: [{ text: "2020년 11월 논문 " }, { text: "Score-Based Generative Modeling", href: "/papers/sde", tone: "text" }, { text: "에 적힌 소속" }], quote: "Google Brain", links: [] },
    { parts: [{ text: "2026년 11월 확인 — dpkingma.com의 문장" }], quote: "Research scientist at Anthropic.", quoteJoin: " ", links: [{ label: "↗", href: "https://dpkingma.com", external: true, aria: "dpkingma.com 열기" }] },
  ],
  notes: ["두 곳이 함께 적힘 — 이 논문만으로는 옮겼는지 알 수 없음", "Google Brain은 2023년 4월 Google DeepMind로 합쳐짐"],
};
const kingma: PositionLineView = {
  key: "k",
  cells: [
    [{ text: "Diederik P. Kingma", href: "/authors/diederik-p-kingma" }],
    [{ text: "University of Amsterdam", href: "/institutions/university-of-amsterdam", tone: "text" }],
    [{ text: "2017년엔 ", tone: "muted" }, { text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: "에도 소속 외 1곳", tone: "muted" }],
  ],
  sources: panel,
};
const ba: PositionLineView = { key: "b", cells: [[{ text: "Jimmy Ba", href: "/authors/jimmy-ba" }], [{ text: "University of Toronto", href: "/institutions/university-of-toronto", tone: "text" }]], sources: null };

describe("자리 줄 — 줄 꼴(논문 저자 블록)", () => {
  it("이름 · 그때 소속 · 다른 때 소속 한 마디 · 출처 ▾ — 링크는 ?from= · 출처는 닫힌 채 · 호버 문구·이름 옆 기호 없음", () => {
    const html = render(<PositionLines rows={[kingma, ba]} mode="line" from={FROM} idPrefix="t" label="저자" />);
    expect(textOf(html)).toContain("Diederik P. Kingma · University of Amsterdam · 2017년엔 OpenAI에도 소속 외 1곳출처 ▾");
    expect(html).toContain(`href="${withFrom("/authors/diederik-p-kingma", FROM)}"`);
    expect(html).toContain(`href="${withFrom("/institutions/openai", FROM)}"`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="t-src-k"');
    expect(html).not.toContain('role="region"'); // 출처 칸은 누른 뒤에만
    expect(html).not.toContain("title=");
    expect(textOf(html)).not.toMatch(/[†*✓]/);
    // 출처가 없는 줄(Ba)도 같은 자리 — 빈 칸(pl-src)이 단추 폭을 지킨다
    expect((html.match(/class="pl-src"/g) ?? []).length).toBe(2);
    expect((html.match(/<button/g) ?? []).length).toBe(1);
  });
  it("출처 칸 — 앞말 · \"원문\" · arXiv 판 링크(새 창 · 줄바꿈 없음) · 다른 논문 제목 링크(?from=) · 덧말", () => {
    const html = render(<SourcePanelBox id="p" label="Diederik P. Kingma 출처" panel={panel} from={FROM} />);
    const text = textOf(html);
    expect(text).toContain('2014년 12월 판에 적힌 소속 — "University of Amsterdam"');
    expect(text).toContain('2017년 1월 개정판에 적힌 소속 — "University of Amsterdam, OpenAI"');
    expect(html).toContain('href="https://arxiv.org/abs/1412.6980v9"');
    expect(html).toContain('target="_blank"');
    expect(html).toMatch(/white-space:nowrap[^>]*>arXiv v9 ↗/);
    expect(html).toContain(`href="${withFrom("/papers/sde", FROM)}"`);
    expect(text).toContain("Google Brain은 2023년 4월 Google DeepMind로 합쳐짐");
    expect(text).toContain('2026년 11월 확인 — dpkingma.com의 문장 "Research scientist at Anthropic."'); // 확인은 `…의 문장 "…" ↗`(§17.3)
    expect(html).toContain('aria-label="dpkingma.com 열기"');
    expect(html).toContain('role="region"');
  });
  it("빈 목록이면 empty만", () => {
    expect(render(<PositionLines rows={[]} mode="line" from={FROM} idPrefix="t" label="저자" empty={<p>없음</p>} />)).toBe("<p>없음</p>");
  });
});

describe("자리 줄 — 표 꼴(기관 사람 표)", () => {
  const row: PeopleRowView = {
    key: "kaiser", views: ["printed", "arrived"],
    cells: [
      [{ text: "Łukasz Kaiser", href: "/authors/lukasz-kaiser" }],
      [{ text: "2021", tone: "muted" }],
      [{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: ", 지금은 ", tone: "muted" }, { text: "Google DeepMind", tone: "text" }, { text: " (2017년)", tone: "muted", fixed: true }],
      [{ text: "—", tone: "muted" }],
    ],
    compact: [{ text: "Google Brain", tone: "text" }, { text: " 2017 → ", tone: "muted" }, { text: "OpenAI", tone: "text" }, { text: " 2021", tone: "muted" }],
    sources: panel,
  };
  it("열 머리 다섯 · 칸 넷 · 좁은 칸 사슬 · 고정 꼬리 · 출처 단추", () => {
    const html = render(<PositionLines rows={[row]} mode="table" columns={peopleColumns("OpenAI")} from="/institutions/openai" idPrefix="people" label="사람" />);
    expect((html.match(/role="columnheader"/g) ?? []).length).toBe(5);
    expect(textOf(html)).toContain("OpenAI 소속으로 적힌 해OpenAI에 오기 전OpenAI를 떠난 뒤");
    expect((html.match(/role="cell"/g) ?? []).length).toBe(6); // 칸 넷 + 사슬 + 출처
    expect(html).toContain("pl-compact");
    expect(html).toMatch(/class="pl-keep"[^>]*>.*\(2017년\)/);
    expect(textOf(html)).toContain("Google Brain 2017 → OpenAI 2021");
    expect(html).toContain('aria-label="Łukasz Kaiser 출처"');
  });
});

describe("논문 저자 블록 — 요약 두 줄 · 모두 보기 · 팀 이름만", () => {
  const block: PaperAuthorBlock = {
    total: 31, notes: [], collapsed: true, lines: [kingma, ba],
    summary: [
      [{ text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: " 31명", tone: "muted" }],
      [{ text: "이 논문 뒤 다른 기관에 소속으로 적힌 저자 8명 — ", tone: "muted" }, { text: "Anthropic", href: "/institutions/anthropic", tone: "text" }, { text: " 6명", tone: "muted" }],
    ],
  };
  it("요약 줄 · `저자 31명 모두 보기 ▾`(aria-expanded false) · 접힌 줄도 문서에 있다(hidden) · 낱말 끊김 없음(keep-all)", () => {
    const html = render(<PaperAuthorBlockView block={block} from={FROM} />);
    const text = textOf(html);
    expect(text).toContain("OpenAI 31명");
    expect(text).toContain("이 논문 뒤 다른 기관에 소속으로 적힌 저자 8명 — Anthropic 6명");
    expect(text).toContain("저자 31명 모두 보기");
    expect(html).toMatch(/aria-expanded="false" aria-controls="paper-author-lines"/);
    expect(html).toMatch(/id="paper-author-lines" hidden=""/);
    expect(text).toContain("Diederik P. Kingma");
    expect(html).toContain("word-break:keep-all");
    // 이름과 수는 한 덩이(join) — 줄은 덩이 사이에서만 바뀐다
    const joined: PaperAuthorBlock = { ...block, summary: [[{ text: "Model Evaluation and Threat Research", href: "/institutions/metr", tone: "text", join: true }, { text: "\u00a01명", tone: "muted" }]] };
    expect(render(<PaperAuthorBlockView block={joined} from={FROM} />)).toMatch(/<span style="white-space:nowrap"><a [^>]*>Model Evaluation and Threat Research<\/a><span[^>]*>\u00a01명<\/span><\/span>/);
  });
  it("저자 7명 미만(접힘 없음) — 단추 없이 줄이 바로 보인다 · 까닭 한 줄은 줄 위", () => {
    const html = render(<PaperAuthorBlockView block={{ total: 2, notes: ["논문에 적힌 소속을 아직 읽지 않음"], summary: [], collapsed: false, lines: [kingma, ba] }} from={FROM} />);
    expect(html).not.toContain("모두 보기");
    expect(html).not.toContain('hidden=""');
    expect(html.indexOf("아직 읽지 않음")).toBeLessThan(html.indexOf("Diederik P. Kingma"));
  });
});

describe("기관 고르기 블록 — 논문 목록 둘 · 사람 표 고르기 넷", () => {
  it("세로 고르기(radiogroup · aria-checked) · 둘째 목록 설명은 그 목록을 골랐을 때 한 번 · 행 두 줄(해 · 제목 / 사람)", () => {
    const own = [{ paperId: "p1", year: "2020", title: "Language Models are Few-Shot Learners", href: "/papers/p1", second: [{ text: "Tom B. Brown", href: "/authors/tom-b-brown", tone: "text" as const }, { text: " 외 30명", tone: "muted" as const }] }];
    const before = [{ paperId: "p0", year: "2014", title: "Adam", href: "/papers/p0", second: [{ text: "Diederik P. Kingma", href: "/authors/k", tone: "text" as const }, { text: " · 2017년 개정판에 OpenAI가 함께 적힘", tone: "muted" as const }] }];
    const html = render(
      <InstitutionPaperLists ownLabel="OpenAI가 소속으로 적힌 논문 1편" own={own} ownEmpty="없음" beforeLabel="저자가 OpenAI로 오기 전에 쓴 논문 1편" before={before}
        beforeNote="이 논문들에는 OpenAI가 소속으로 적혀 있지 않습니다." from="/institutions/openai" />,
    );
    expect(html).toContain('role="radiogroup"');
    expect(html).toMatch(/aria-checked="true"[^>]*>OpenAI가 소속으로 적힌 논문 1편/);
    expect(html).toMatch(/aria-checked="false"[^>]*>저자가 OpenAI로 오기 전에 쓴 논문 1편/);
    expect(html).not.toContain("이 논문들에는"); // 둘째 목록을 고르기 전
    expect(textOf(html)).toContain("2020Language Models are Few-Shot LearnersTom B. Brown 외 30명");
    expect(html).toContain("pl-paper-title"); // 두 줄까지(CSS line-clamp)
    // 둘째 목록이 없으면 고르기 없이 첫째 목록 이름만
    const only = render(<InstitutionPaperLists ownLabel="X가 소속으로 적힌 논문 1편" own={own} ownEmpty="없음" beforeLabel="" before={[]} beforeNote="" from="/institutions/x" />);
    expect(only).not.toContain('role="radiogroup"');
    expect(only).toContain("X가 소속으로 적힌 논문 1편");
  });
  it("사람 고르기 넷 — 처음 고른 것은 사람이 있는 첫 고르기(팀 이름으로만 적힌 기관은 빈 표로 열리지 않는다) · 도움말 · 흐름 요약 · 지도 링크", () => {
    const rows: PeopleRowView[] = [{ key: "y", views: ["arrived", "confirmed"], cells: [[{ text: "Yuxuan Wang", href: "/authors/y" }], [{ text: "2026년 9월 확인" }], [{ text: "Alibaba (2024년)" }], [{ text: "—" }]], sources: null }];
    const options = PEOPLE_VIEWS.map((v) => ({ key: v, text: peopleViewText(v, "Qwen Team", v === "printed" || v === "departed" ? 0 : 1) }));
    const html = render(
      <InstitutionPeople options={options} columns={peopleColumns("Qwen Team")} help="도움말" rows={rows} teamNote="팀 이름으로만" flows={[[{ text: "Qwen Team으로 오기 전에 있던 곳 — ", tone: "muted" }, { text: "Alibaba", href: "/institutions/alibaba", tone: "text" }]]}
        mapHref="/graph?mode=entity&lens=moves&ent=qwen-team" mapText="지도에서 오간 사람 보기 →" empty="해당하는 사람이 없습니다." from="/institutions/qwen-team" />,
    );
    expect(html).toMatch(/aria-checked="true"[^>]*>다른 기관에서 Qwen Team으로 온 사람 1명/);
    expect(textOf(html)).toContain("Yuxuan Wang");
    expect(textOf(html)).toContain("Qwen Team으로 오기 전에 있던 곳 — Alibaba");
    expect(html).toContain("지도에서 오간 사람 보기 →");
    expect(html).toContain(`href="${withFrom("/graph?mode=entity&lens=moves&ent=qwen-team", "/institutions/qwen-team").replace(/&/g, "&amp;")}"`);
    // 한눈 자리(코디네이터 11-18) — 흐름 요약과 지도 링크는 고르기 바로 아래, 표보다 위
    expect(html.indexOf("오기 전에 있던 곳")).toBeLessThan(html.indexOf('role="table"'));
    expect(html.indexOf("지도에서 오간 사람 보기")).toBeLessThan(html.indexOf('role="table"'));
    expect(html.indexOf('role="radiogroup"')).toBeLessThan(html.indexOf("오기 전에 있던 곳"));
  });
  it("긴 목록은 접는다 — 사람 15명 · 논문 20편 뒤로 `N명/N편 모두 보기 ▾`(aria-expanded) · 짧으면 단추 없음", () => {
    const person = (i: number): PeopleRowView => ({ key: `p${i}`, views: ["printed"], cells: [[{ text: `Person ${i}`, href: `/authors/p${i}` }], [{ text: "2020" }], [{ text: "—" }], [{ text: "—" }]], sources: null });
    const options = PEOPLE_VIEWS.map((v) => ({ key: v, text: peopleViewText(v, "OpenAI", v === "printed" ? 16 : 0) }));
    const people = render(<InstitutionPeople options={options} columns={peopleColumns("OpenAI")} help="" rows={Array.from({ length: 16 }, (_, i) => person(i))} teamNote={null} flows={[]} mapHref={null} mapText="" empty="" from="/institutions/openai" />);
    expect((people.match(/class="pl-trow"/g) ?? []).length).toBe(15);
    expect(textOf(people)).toContain("16명 모두 보기");
    expect(people).toMatch(/aria-expanded="false" aria-controls="people-rows"/);
    const few = render(<InstitutionPeople options={options} columns={peopleColumns("OpenAI")} help="" rows={Array.from({ length: 15 }, (_, i) => person(i))} teamNote={null} flows={[]} mapHref={null} mapText="" empty="" from="/institutions/openai" />);
    expect(few).not.toContain("모두 보기");
    const paper = (i: number) => ({ paperId: `x${i}`, year: "2020", title: `Paper ${i}`, href: `/papers/x${i}`, second: [{ text: "A", tone: "text" as const }] });
    const papers = render(<InstitutionPaperLists ownLabel="Google과 산하 기관이 소속으로 적힌 논문 21편" own={Array.from({ length: 21 }, (_, i) => paper(i))} ownEmpty="" beforeLabel="" before={[]} beforeNote="" from="/institutions/google" />);
    expect((papers.match(/class="pl-paper"/g) ?? []).length).toBe(20);
    expect(textOf(papers)).toContain("21편 모두 보기");
  });
  it("고르기 목록 단독 — 항목마다 button role=radio(세로 · 누르는 높이는 CSS .pl-choice)", () => {
    const html = render(<ChoiceList label="고르기" options={[{ key: "a", text: "가" }, { key: "b", text: "나" }]} value="b" onChange={() => {}} />);
    expect((html.match(/role="radio"/g) ?? []).length).toBe(2);
    expect(html).toMatch(/aria-checked="true"[^>]*>나</);
    expect(html).toContain('class="pl-choice"');
  });
});
