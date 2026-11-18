/**
 * 사람 미리보기(출처 보이기 B — app/person-card.tsx · app/papers/[id]/paper-author-block.tsx · 기관 스펙 §17.3·§17.8) 정적 렌더. 잡는 계약:
 *   - 논문 저자 블록이 B로 그린다: `이름 · 그때 소속 · 길` · 이름은 저자 페이지 링크 · 길이 단추(aria-expanded · aria-controls · aria-haspopup=dialog ·
 *     점선 밑줄 .pc-tap) · 확인 달은 괄호 `→ OpenAI 2021 (2026년 11월 확인)` · 그때 소속과 같은 계열의 확인은 `OpenAI (2026년 11월 확인)`(`·` 없이) ·
 *     길이 없는 사람은 단추 없음 · 알약(`출처 ▾`) 없음 · 처음엔 카드가 닫혀 있다 · 블록 끝 합쳐진 기관 덧말 한 번(기관이 주어) · `지금은` 없음.
 *   - 사람 카드 = 제목 · 닫기 · 소속 이력 줄 + 근거 한 줄(외 N건) · 덧말 · 합쳐진 기관 덧말 · 도움말 · `저자 페이지`(?from=). 뜬 칸은 role=dialog.
 *   - 실DB 꼴 무대 — 출처 없는 확인은 줄 · 카드 어디에도 없다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { CardPop, PersonCardBody, TrailText, type CardHost } from "@/app/person-card";
import { PaperAuthorBlockView } from "@/app/papers/[id]/paper-author-block";
import { withFrom } from "@/app/nav-back";
import { loadPaperAuthorBlock, type PaperAuthorBlock, type PaperAuthorRow, type PersonCard } from "@/institutions/position-view";
import { createTestDb } from "../helpers/db";
import { READ, stage } from "../institutions/person-card-stage";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const FROM = "/papers/attention";
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/ /g, " ");
const BRAIN = { name: "Google Brain", into: "Google DeepMind", since: "2023-04-20" };

const kaiserCard: PersonCard = {
  name: "Łukasz Kaiser", authorHref: "/authors/lukasz-kaiser", notes: [], merged: [BRAIN],
  lines: [
    {
      key: "0", cells: [[{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }], [{ text: "2017", tone: "muted" }]],
      source: { parts: [{ text: "2017년 6월 논문 " }, { text: "Attention is All you Need", href: "/papers/attention", tone: "text" }, { text: "에 적힌 소속" }], quote: "Google Brain", links: [] },
      more: 0, notes: [],
    },
    {
      key: "1", cells: [[{ text: "OpenAI", href: "/institutions/openai", tone: "text" }], [{ text: "2021 · 2026년 11월 확인", tone: "muted" }]],
      source: { parts: [{ text: "2026년 11월 확인 — forum.openai.com의 문장" }], quote: "Lukasz is a deep learning researcher at OpenAI.", quoteJoin: " ", links: [{ label: "↗", href: "https://forum.openai.com/x", external: true, aria: "forum.openai.com 열기" }] },
      more: 1, notes: [],
    },
  ],
};
const brainThen = [{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" as const }];
const kaiser: PaperAuthorRow = {
  key: "kaiser", name: [{ text: "Łukasz Kaiser", href: "/authors/lukasz-kaiser" }], then: brainThen,
  trail: [{ name: "OpenAI", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }], trailMore: 0, card: kaiserCard,
};
const vaswani: PaperAuthorRow = { key: "vaswani", name: [{ text: "Ashish Vaswani", href: "/authors/ashish-vaswani" }], then: brainThen, trail: [], trailMore: 0, card: null };
const chen: PaperAuthorRow = {
  key: "chen", name: [{ text: "Mark Chen", href: "/authors/mark-chen" }], then: [{ text: "OpenAI", href: "/institutions/openai", tone: "text" }],
  trail: [{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: true }], trailMore: 0, card: { ...kaiserCard, name: "Mark Chen", authorHref: "/authors/mark-chen", merged: [] },
};
const block = (rows: PaperAuthorRow[], collapsed = false): PaperAuthorBlock => ({
  total: collapsed ? 8 : rows.length, notes: [], collapsed, rows, merged: [BRAIN],
  summary: collapsed ? [
    [{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: " 4명", tone: "muted" }],
    [{ text: "지금 소속이 확인된 저자 2명 — ", tone: "muted" }, { text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: " 2명", tone: "muted" }, { text: " (2026년 11월 확인)", tone: "muted" }],
  ] : [],
});

describe("논문 저자 블록 — B 사람 미리보기가 기본", () => {
  it("이름(링크) · 그때 소속(그때 이름만) · 길이 단추 `→ OpenAI 2021 (2026년 11월 확인)` · 길이 없는 사람은 단추 없음 · 알약·`지금은` 없음 · 카드는 닫힌 채", () => {
    const html = render(<PaperAuthorBlockView block={block([vaswani, kaiser])} from={FROM} />);
    const text = textOf(html);
    expect(text).toContain("Łukasz Kaiser · Google Brain · → OpenAI 2021 (2026년 11월 확인)");
    expect(text).toContain("Ashish Vaswani · Google Brain");
    expect(html).toMatch(/<button id="paper-author-tap-kaiser" type="button" class="pc-tap" aria-expanded="false" aria-controls="paper-author-card-kaiser" aria-haspopup="dialog">/);
    expect((html.match(/<button/g) ?? []).length).toBe(1);
    expect(html).not.toContain('role="dialog"'); // 카드는 누른 뒤에만
    expect(text).not.toContain("출처 ▾");
    expect(text).not.toContain("지금은");
    expect(html).not.toContain("title=");
    expect(html).toContain(`href="${withFrom("/authors/lukasz-kaiser", FROM)}"`); // 이름은 그대로 저자 페이지
    expect(html).toContain(`href="${withFrom("/institutions/google-deepmind", FROM)}"`); // 그때 이름은 지금 그 기관 페이지로
  });
  it("블록 끝 합쳐진 기관 덧말 한 번 — 기관이 주어 · 절대 날짜(사람 줄에는 합쳐진 곳의 이름이 없다)", () => {
    const html = render(<PaperAuthorBlockView block={block([vaswani, kaiser])} from={FROM} />);
    const text = textOf(html);
    expect((text.match(/Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다\./g) ?? []).length).toBe(1);
    expect(text.indexOf("합쳐졌습니다")).toBeGreaterThan(text.indexOf("Łukasz Kaiser"));
    expect(text.replace("Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다.", "")).not.toContain("Google DeepMind");
    expect(html).toContain('class="pc-merge"');
    // 합쳐진 기관이 없으면 덧말도 없다
    expect(render(<PaperAuthorBlockView block={{ ...block([vaswani]), merged: [] }} from={FROM} />)).not.toContain("pc-merge");
  });
  it("그때 소속과 같은 계열의 확인은 이름 없이 그때 소속 바로 뒤 — `Mark Chen · OpenAI (2026년 11월 확인)`(`·` 없이)", () => {
    const text = textOf(render(<PaperAuthorBlockView block={block([chen])} from={FROM} />));
    expect(text).toContain("Mark Chen · OpenAI (2026년 11월 확인)");
    expect(text).not.toContain("OpenAI · (2026년");
  });
  it("저자 7명 이상 — 요약 줄(지금 소속이 확인된 저자 줄까지) · `저자 8명 모두 보기` · 접힌 줄은 hidden(문서에는 있다)", () => {
    const html = render(<PaperAuthorBlockView block={block([vaswani, kaiser], true)} from={FROM} />);
    const text = textOf(html);
    expect(text).toContain("지금 소속이 확인된 저자 2명 — OpenAI 2명 (2026년 11월 확인)");
    expect(text).toContain("저자 8명 모두 보기");
    expect(html).toMatch(/id="paper-author-lines" hidden=""/);
    expect(text).toContain("Łukasz Kaiser");
  });
  it("사람이 없는 팀 이름 논문(S2 목록이 팀 이름뿐 — 저자 스펙 §17.7)도 요약 한 줄이 선다 · 줄도 펼침도 없다 — 요약도 덧말도 없으면 블록이 없다", () => {
    const teamOnly: PaperAuthorBlock = { total: 0, notes: [], collapsed: false, rows: [], merged: [], summary: [[{ text: "논문에는 팀 이름 Qwen Team만 적힘", tone: "muted" }]] };
    const text = textOf(render(<PaperAuthorBlockView block={teamOnly} from={FROM} />));
    expect(text).toBe("논문에는 팀 이름 Qwen Team만 적힘");
    expect(render(<PaperAuthorBlockView block={{ ...teamOnly, summary: [] }} from={FROM} />)).toBe("");
  });
});

describe("길 · 사람 카드", () => {
  it("길 꼴 — 함께 적힘 · 이어 화살 · 외 N곳 · 확인 달은 괄호 · 같은 계열의 첫 점은 이름 없이", () => {
    expect(textOf(render(<TrailText trail={[
      { name: "OpenAI", year: "2017", check: null, coListed: true, sameAsThen: false },
      { name: "Google Brain", year: "2020", check: null, coListed: false, sameAsThen: false },
    ]} more={1} />))).toBe("→ OpenAI 2017(함께 적힘) → Google Brain 2020 외 1곳");
    expect(textOf(render(<TrailText trail={[{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: true }]} more={0} />))).toBe("(2026년 11월 확인)");
    expect(textOf(render(<TrailText trail={[{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: false }]} more={0} />))).toBe("→ OpenAI (2026년 11월 확인)");
    expect(textOf(render(<TrailText trail={[{ name: "OpenAI", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }]} more={0} />))).toBe("→ OpenAI 2021 (2026년 11월 확인)");
  });
  it("사람 카드 — 제목 · 닫기 · 소속 이력 줄 + 근거 한 줄(외 N건) · 합쳐진 기관 덧말 한 번 · 도움말 · `저자 페이지`(?from=)", () => {
    const html = render(<PersonCardBody card={kaiserCard} from={FROM} onClose={() => {}} />);
    const text = textOf(html);
    expect(text).toContain("Łukasz Kaiser의 소속 이력닫기");
    expect(text).toContain('Google Brain · 20172017년 6월 논문 Attention is All you Need에 적힌 소속 — "Google Brain"');
    expect(text).toContain('OpenAI · 2021 · 2026년 11월 확인2026년 11월 확인 — forum.openai.com의 문장 "Lukasz is a deep learning researcher at OpenAI."  ↗ · 외 1건');
    expect((text.match(/Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다\./g) ?? []).length).toBe(1);
    expect(text).not.toContain("지금은");
    expect(text).toContain("일한 기간이 아닙니다.");
    expect(html).toContain(`href="${withFrom("/authors/lukasz-kaiser", FROM)}"`);
    expect(text).toMatch(/저자 페이지$/);
    expect(html).toContain('aria-label="forum.openai.com 열기"');
  });
  it("뜬 칸 — 열린 줄에서만(role=dialog · 이름은 제목) · 닫힌 줄은 아무것도 그리지 않는다", () => {
    const host = (open: string | null): CardHost => ({
      open, sheet: false, ids: (key) => ({ tap: `t-tap-${key}`, pop: `t-card-${key}` }), toggle: () => {}, close: () => {},
    });
    const html = render(<CardPop host={host("kaiser")} cardKey="kaiser" card={kaiserCard} from={FROM} />);
    expect(html).toMatch(/<div id="t-card-kaiser" role="dialog" aria-label="Łukasz Kaiser의 소속 이력" class="pc-pop"/);
    expect(render(<CardPop host={host(null)} cardKey="kaiser" card={kaiserCard} from={FROM} />)).toBe("");
    expect(render(<CardPop host={host("kaiser")} cardKey="kaiser" card={null} from={FROM} />)).toBe("");
  });
});

describe("실DB 꼴 무대 — 출처 없는 확인은 어디에도 없다 · 출처 있는 확인은 선다 · `지금은` 없음", () => {
  it("Attention · GPT-3 — 줄 · 카드에 Essential AI · Sakana AI · Safe Superintelligence가 없다 · Shazeer는 길과 카드에 OpenAI 확인", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    for (const paper of [s.attention, s.gpt]) {
      const b = await loadPaperAuthorBlock(db, paper, READ);
      const text = textOf(render(<PaperAuthorBlockView block={b} from={FROM} />));
      expect(text).not.toMatch(/Essential AI|Sakana AI|Safe Superintelligence|출처 페이지 기록 없음|지금은|출처 ▾/);
      for (const r of b.rows) {
        if (r.card) expect(textOf(render(<PersonCardBody card={r.card} from={FROM} onClose={() => {}} />))).not.toMatch(/Essential AI|Sakana AI|Safe Superintelligence|지금은/);
      }
    }
    const att = await loadPaperAuthorBlock(db, s.attention, READ);
    const text = textOf(render(<PaperAuthorBlockView block={att} from={FROM} />));
    expect(text).toContain("Noam Shazeer · Google Brain · → OpenAI (2026년 11월 확인)");
    expect(text).toContain("Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다.");
    const shazeer = att.rows.find((r) => r.key === s.shazeer)!;
    expect(textOf(render(<PersonCardBody card={shazeer.card!} from={FROM} onClose={() => {}} />)))
      .toContain('2026년 11월 확인 — noamshazeer.example의 문장 "Noam Shazeer is a computer scientist at OpenAI."');
  });
});
