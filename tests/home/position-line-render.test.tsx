/**
 * 자리 줄 부품(app/position-line.tsx · app/position-parts.tsx — 기관 스펙 §17.2·§17.3) · 기관 고르기 블록(institution-blocks.tsx — §17.4 기관)
 * 정적 렌더. 잡는 계약(출처 보이기 B — 2026-11-18):
 *   - 줄 꼴(저자 소속 이력): 기관 이름(링크 · ?from=) · 그 뒤(해 · 함께 적힌 기관)가 누르는 곳(단추 .pc-tap · aria-expanded · aria-controls — 안에
 *     링크 없음) · 처음엔 펼친 칸이 닫혀 있다 · 출처가 없는 줄은 단추 없음 · 회사 머리 줄 · 알약(`출처 ▾`) · 호버 문구(title) · 이름 옆 기호 없음.
 *   - 표 꼴(기관 사람 표): 열 머리 넷(`출처` 열 없음) · 이름 칸 + 사슬 한 칸(aria-colspan 3 — 적힌 해 · 오기 전 · 떠난 뒤 + 좁은 칸 사슬)이 사람 카드를
 *     여는 단추(aria-haspopup=dialog) · 고정 꼬리(pl-keep) · 빈칸은 밑줄 밖(pl-empty) · 카드는 닫힌 채.
 *   - 출처 줄(한 꼴): 앞말 · "원문" · 판 링크(새 창) · 확인 페이지 `↗`(aria) · 덧말 — 그 자리에서 펴는 칸(SourceList)도 같은 줄.
 *   - 합쳐진 기관 덧말: 블록 끝 한 번(기관이 주어) · 기관 사람 표는 지금 보이는 줄의 그때 이름만.
 *   - 저자 머리 줄(NowLine): 괄호 확인 달이 누르는 곳 · 출처가 없으면 단추 없음.
 *   - 고르기: 세로 목록(role=radiogroup) · 고른 것 aria-checked · 사람 표의 처음 고르기 = 사람이 있는 첫 고르기.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ChoiceList, NowLine, PositionLines } from "@/app/position-line";
import { MergeNote, SourceList } from "@/app/position-parts";
import { InstitutionPaperLists, InstitutionPeople } from "@/app/institutions/institution-blocks";
import { withFrom } from "@/app/nav-back";
import type { PeopleRowView, PersonCard, PositionLineView, SourcePanel } from "@/institutions/position-view";
import { PEOPLE_VIEWS, peopleColumns, peopleViewText } from "@/institutions/position-words";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const FROM = "/authors/diederik-p-kingma";
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/ /g, " ");
const BRAIN = { name: "Google Brain", into: "Google DeepMind", since: "2023-04-20" };

const panel: SourcePanel = {
  items: [
    { parts: [{ text: "2014년 12월 논문 " }, { text: "Adam", href: "/papers/adam", tone: "text" }, { text: "에 적힌 소속" }], quote: "University of Amsterdam", links: [] },
    { parts: [{ text: "2017년 1월 논문 " }, { text: "Adam", href: "/papers/adam", tone: "text" }, { text: "의 개정판에 적힌 소속" }], quote: "University of Amsterdam, OpenAI", links: [{ label: "arXiv v9 ↗", href: "https://arxiv.org/abs/1412.6980v9", external: true }] },
    { parts: [{ text: "2026년 11월 확인 — dpkingma.com의 문장" }], quote: "Research scientist at Anthropic.", quoteJoin: " ", links: [{ label: "↗", href: "https://dpkingma.com", external: true, aria: "dpkingma.com 열기" }], tail: "페이지에 적힌 날짜 2026년 8월" },
  ],
  notes: ["두 곳이 함께 적힘 — 이 논문만으로는 옮겼는지 알 수 없음"],
};
// 저자 소속 이력(줄 꼴) — 기관 이름으로 시작 · 그 뒤가 누르는 곳
const uva: PositionLineView = {
  key: "0:uva",
  cells: [
    [{ text: "University of Amsterdam", href: "/institutions/university-of-amsterdam", tone: "text" }],
    [{ text: "2014–2017", tone: "muted", unit: true }],
    [{ text: "2017년엔 ", tone: "muted" }, { text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: "에도 소속", tone: "muted" }],
  ],
  sources: panel, merged: [],
};
const brain: PositionLineView = {
  key: "1:brain", cells: [[{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }], [{ text: "2020", tone: "muted", unit: true }]],
  sources: null, merged: [BRAIN],
};
const head: PositionLineView = { key: "2:head", cells: [[{ text: "Google", href: "/institutions/google", tone: "text" }]], sources: null, role: "head" };

describe("자리 줄 — 줄 꼴(저자 소속 이력 · 그 자리에서 펴는 출처)", () => {
  it("기관 이름(링크) · 그 뒤가 누르는 곳(aria-expanded · aria-controls · 안에 링크 없음) · 닫힌 채 · 출처가 없는 줄은 단추 없음 · 알약·호버 문구·이름 옆 기호 없음", () => {
    const html = render(<PositionLines rows={[uva, brain, head]} mode="line" from={FROM} idPrefix="history" label="소속 이력" />);
    const text = textOf(html);
    expect(text).toContain("University of Amsterdam · 2014–2017 · 2017년엔 OpenAI에도 소속");
    expect(text).toContain("Google Brain · 2020");
    expect(html).toContain(`href="${withFrom("/institutions/university-of-amsterdam", FROM)}"`);
    expect(html).toMatch(/<button id="history-tap-0:uva" type="button" class="pl-rest pc-tap" aria-expanded="false" aria-controls="history-src-0:uva">/);
    // 단추 안은 글뿐(링크를 두지 않는다) — 함께 적힌 기관 OpenAI는 여기선 글
    const button = html.slice(html.indexOf('<button id="history-tap-0:uva"'), html.indexOf("</button>"));
    expect(button).not.toContain("<a ");
    expect(button).toContain("OpenAI");
    expect((html.match(/<button/g) ?? []).length).toBe(1); // 출처가 없는 줄(Google Brain) · 회사 머리 줄은 단추 없음
    expect(html).not.toContain('role="region"'); // 펼친 칸은 누른 뒤에만
    expect(html).toContain("pl-head");
    expect(text).not.toContain("출처 ▾");
    expect(text).not.toContain("지금은");
    expect(html).not.toContain("title=");
    expect(text).not.toMatch(/[†*✓]/);
  });
  it("빈 목록이면 empty만", () => {
    expect(render(<PositionLines rows={[]} mode="line" from={FROM} idPrefix="t" label="소속 이력" empty={<p>없음</p>} />)).toBe("<p>없음</p>");
  });
});

describe("출처 줄 · 그 자리에서 펴는 칸 · 합쳐진 기관 덧말", () => {
  it("펼친 칸 — 출처 줄마다 앞말 · \"원문\" · arXiv 판 링크(새 창 · 줄바꿈 없음) · 다른 논문 제목 링크(?from=) · 확인 페이지 ↗(aria) · 덧말", () => {
    const html = render(<SourceList id="p" label="University of Amsterdam 출처" panel={panel} from={FROM} />);
    const text = textOf(html);
    expect(text).toContain('2014년 12월 논문 Adam에 적힌 소속 — "University of Amsterdam"');
    expect(text).toContain('2017년 1월 논문 Adam의 개정판에 적힌 소속 — "University of Amsterdam, OpenAI"');
    expect(html).toContain('href="https://arxiv.org/abs/1412.6980v9"');
    expect(html).toContain('target="_blank"');
    expect(html).toMatch(/white-space:nowrap[^>]*>arXiv v9 ↗/);
    expect(html).toContain(`href="${withFrom("/papers/adam", FROM)}"`);
    expect(text).toContain('2026년 11월 확인 — dpkingma.com의 문장 "Research scientist at Anthropic."'); // 확인은 `…의 문장 "…" ↗`(§17.3)
    expect(text).toContain("페이지에 적힌 날짜 2026년 8월");
    expect(html).toContain('aria-label="dpkingma.com 열기"');
    expect(html).toMatch(/<div id="p" role="region" aria-label="University of Amsterdam 출처"/);
    expect(text).toContain("두 곳이 함께 적힘 — 이 논문만으로는 옮겼는지 알 수 없음");
  });
  it("합쳐진 기관 덧말 — 기관이 주어인 한 문장(합쳐진 곳과 날마다) · 사실이 없으면 그리지 않는다", () => {
    const html = render(<MergeNote facts={[BRAIN, { name: "DeepMind", into: "Google DeepMind", since: "2023-04-20" }]} />);
    expect(textOf(html)).toBe("Google Brain과 DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다.");
    expect(render(<MergeNote facts={[]} />)).toBe("");
  });
  it("저자 머리 줄 — 괄호 확인 달이 누르는 곳(링크 뒤 빈칸은 따로) · 확인이 없으면 문장 전체 · 출처가 없으면 단추 없음", () => {
    const checked = render(
      <NowLine segs={[{ text: "지금 소속: ", tone: "text" }, { text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: " (2026년 11월 확인)", tone: "muted" }]}
        sources={panel} from={FROM} id="now-affiliation" label="지금 소속" />,
    );
    expect(textOf(checked)).toBe("지금 소속: OpenAI (2026년 11월 확인)");
    expect(checked).toMatch(/<button id="now-affiliation-tap-now" type="button" class="pl-rest pc-tap" aria-expanded="false" aria-controls="now-affiliation-src-now"><span class="pl-cell"><span [^>]*>\(2026년 11월 확인\)<\/span><\/span><\/button>/);
    const none = render(<NowLine segs={[{ text: "지금 소속: 확인된 기록 없음", tone: "text" }]} sources={panel} from={FROM} id="n" label="지금 소속" />);
    expect(none).toMatch(/<button[^>]*class="pl-rest pc-tap"[^>]*>.*지금 소속: 확인된 기록 없음/);
    expect(render(<NowLine segs={[{ text: "지금 소속: 확인된 기록 없음", tone: "text" }]} sources={null} from={FROM} id="n" label="지금 소속" />)).not.toContain("<button");
  });
});

const card: PersonCard = { name: "Łukasz Kaiser", authorHref: "/authors/lukasz-kaiser", lines: [], notes: [], merged: [BRAIN] };

describe("자리 줄 — 표 꼴(기관 사람 표 · 사슬을 누르면 사람 카드)", () => {
  const row: PeopleRowView = {
    key: "kaiser", views: ["printed", "arrived"],
    cells: [
      [{ text: "Łukasz Kaiser", href: "/authors/lukasz-kaiser" }],
      [{ text: "2021", tone: "muted" }],
      [{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: " (2017년)", tone: "muted", fixed: true }],
      [{ text: "—", tone: "muted" }],
    ],
    compact: [{ text: "Google Brain", tone: "text" }, { text: " 2017 → ", tone: "muted" }, { text: "OpenAI", tone: "text" }, { text: " 2021", tone: "muted" }],
    card, merged: [BRAIN],
  };
  it("열 머리 넷(출처 열 없음) · 이름 칸 + 사슬 한 칸(aria-colspan 3)이 사람 카드 단추 · 좁은 칸 사슬 · 고정 꼬리 · 빈칸은 밑줄 밖 · `지금은` 없음", () => {
    const html = render(<PositionLines rows={[row]} mode="table" columns={peopleColumns("OpenAI")} from="/institutions/openai" idPrefix="people" label="사람" />);
    expect((html.match(/role="columnheader"/g) ?? []).length).toBe(4);
    expect(textOf(html)).toContain("사람OpenAI 소속으로 적힌 해OpenAI에 오기 전OpenAI를 떠난 뒤");
    expect(textOf(html)).not.toContain("출처");
    expect((html.match(/role="cell"/g) ?? []).length).toBe(2);
    expect(html).toMatch(/<span role="cell" aria-colspan="3" class="pl-chain"><button id="people-tap-kaiser" type="button" class="pc-tap pl-chain-in" aria-expanded="false" aria-controls="people-card-kaiser" aria-haspopup="dialog">/);
    expect(html).toContain("pl-compact");
    expect(html).toMatch(/class="pl-keep"[^>]*>.*\(2017년\)/);
    expect(html).toContain("pl-c pl-c3 pl-empty");
    expect(textOf(html)).toContain("Google Brain 2017 → OpenAI 2021");
    expect(textOf(html)).not.toContain("지금은");
    expect(html).not.toContain('role="dialog"'); // 카드는 누른 뒤에만
    const chain = html.slice(html.indexOf('<button id="people-tap-kaiser"'), html.indexOf("</button>"));
    expect(chain).not.toContain("<a "); // 단추 안에 링크를 두지 않는다
    // 카드가 없는 사람은 사슬이 글로만
    expect(render(<PositionLines rows={[{ ...row, card: null }]} mode="table" columns={peopleColumns("OpenAI")} from="/x" idPrefix="people" label="사람" />)).not.toContain("<button");
  });
});

describe("기관 고르기 블록 — 논문 목록 둘 · 사람 표 고르기 넷 · 표 끝 합쳐진 기관 덧말", () => {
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
    const only = render(<InstitutionPaperLists ownLabel="X가 소속으로 적힌 논문 1편" own={own} ownEmpty="없음" beforeLabel="" before={[]} beforeNote="" from="/institutions/x" />);
    expect(only).not.toContain('role="radiogroup"');
    expect(only).toContain("X가 소속으로 적힌 논문 1편");
  });
  it("사람 고르기 넷 — 처음 고른 것은 사람이 있는 첫 고르기 · 흐름 요약 · 지도 링크(표 위) · 표 끝 합쳐진 기관 덧말은 보이는 줄의 것만", () => {
    const rows: PeopleRowView[] = [
      { key: "y", views: ["arrived", "confirmed"], cells: [[{ text: "Yuxuan Wang", href: "/authors/y" }], [{ text: "2026년 9월 확인" }], [{ text: "Alibaba (2024년)" }], [{ text: "—" }]], card, merged: [] },
      { key: "j", views: ["printed"], cells: [[{ text: "Jan Leike", href: "/authors/j" }], [{ text: "2021" }], [{ text: "DeepMind (2017년)" }], [{ text: "—" }]], card, merged: [{ name: "DeepMind", into: "Google DeepMind", since: "2023-04-20" }] },
    ];
    const options = PEOPLE_VIEWS.map((v) => ({ key: v, text: peopleViewText(v, "Qwen Team", v === "departed" ? 0 : 1) }));
    const html = render(
      <InstitutionPeople options={options} columns={peopleColumns("Qwen Team")} help="도움말" rows={rows} teamNote="팀 이름으로만" flows={[[{ text: "Qwen Team으로 오기 전에 있던 곳 — ", tone: "muted" }, { text: "Alibaba", href: "/institutions/alibaba", tone: "text" }]]}
        mapHref="/graph?mode=entity&lens=moves&ent=qwen-team" mapText="지도에서 오간 사람 보기 →" empty="해당하는 사람이 없습니다." from="/institutions/qwen-team" />,
    );
    expect(html).toMatch(/aria-checked="true"[^>]*>논문에 Qwen Team 소속으로 적힌 사람 1명/);
    expect(textOf(html)).toContain("Jan Leike");
    expect(textOf(html)).not.toContain("Yuxuan Wang"); // 고른 것(논문에 적힌 사람) 밖
    expect(textOf(html)).toContain("Qwen Team으로 오기 전에 있던 곳 — Alibaba");
    expect(html).toContain(`href="${withFrom("/graph?mode=entity&lens=moves&ent=qwen-team", "/institutions/qwen-team").replace(/&/g, "&amp;")}"`);
    // 한눈 자리(코디네이터 11-18) — 흐름 요약과 지도 링크는 고르기 바로 아래, 표보다 위
    expect(html.indexOf("오기 전에 있던 곳")).toBeLessThan(html.indexOf('role="table"'));
    expect(html.indexOf("지도에서 오간 사람 보기")).toBeLessThan(html.indexOf('role="table"'));
    expect(html.indexOf('role="radiogroup"')).toBeLessThan(html.indexOf("오기 전에 있던 곳"));
    // 표 끝 덧말 한 번 — 표 아래 · 팀 이름 덧말 위 · 사람 칸에는 `DeepMind`뿐
    const text = textOf(html);
    expect((text.match(/DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다\./g) ?? []).length).toBe(1);
    expect(html.indexOf("합쳐졌습니다")).toBeGreaterThan(html.indexOf('role="table"'));
    expect(html.indexOf("합쳐졌습니다")).toBeLessThan(html.indexOf("팀 이름으로만"));
    expect(text).not.toContain("지금은");
    // 다른 고르기(사람이 있는 첫 고르기가 "온 사람"인 기관)에선 그 줄의 사실만 — 합쳐진 기관이 없으면 덧말도 없다
    const arrivedOnly = render(
      <InstitutionPeople options={options} columns={peopleColumns("Qwen Team")} help="" rows={[rows[0]]} teamNote={null} flows={[]} mapHref={null} mapText="" empty="" from="/institutions/qwen-team" />,
    );
    expect(arrivedOnly).toMatch(/aria-checked="true"[^>]*>다른 기관에서 Qwen Team으로 온 사람 1명/);
    expect(arrivedOnly).not.toContain("합쳐졌습니다");
  });
  it("긴 목록은 접는다 — 사람 15명 · 논문 20편 뒤로 `N명/N편 모두 보기 ▾`(aria-expanded) · 짧으면 단추 없음", () => {
    const person = (i: number): PeopleRowView => ({ key: `p${i}`, views: ["printed"], cells: [[{ text: `Person ${i}`, href: `/authors/p${i}` }], [{ text: "2020" }], [{ text: "—" }], [{ text: "—" }]], card: null });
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
