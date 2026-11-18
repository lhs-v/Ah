/**
 * 출처 보이기 시안(app/papers/[id]/source-variants.tsx — 기관 스펙 §17.1 "출처 보이기 시안에서 더한 말") 정적 렌더. 잡는 계약:
 *   - A 말 속 출처: 덧말 전체가 단추(aria-expanded · aria-controls) · 근거 종류가 글 안에 · 처음엔 작은 칸이 닫혀 있다 · 알약(`출처 ▾`) 없음 ·
 *     작은 칸 = 기관(링크) · "원문" · 때와 종류 · host ↗ · 페이지에 적힌 날짜.
 *   - B 사람 미리보기: 이름은 저자 페이지 링크 · 길이 단추(`→ OpenAI 2021 · 2026년 11월 확인` · 그때 소속과 같은 계열이면 이름 없이) · 카드 = 소속 이력
 *     + 줄마다 근거 한 줄 + `외 N건` + 닫기 + `저자 페이지`(?from=).
 *   - C 각주: 덧말 뒤 위첨자 숫자(이름 옆에는 없다) · 블록 아래 `출처` 번호 목록(한 줄 꼴 `개정판(arXiv v9)` · ↗ aria) · 합쳐진 기관 덧말은 끝에 한 번.
 *   - 셋 공통: 요약 셋째 줄 · 접힌 줄(hidden) · 호버 문구(title) 없음 · 출처 없는 확인은 어떤 시안의 글에도 없다(실DB 꼴 무대).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import {
  ClaimPopBody, EvidenceLine, PersonCardBody, SourceVariantBlock, TrailText,
} from "@/app/papers/[id]/source-variants";
import { withFrom } from "@/app/nav-back";
import { loadPaperAuthorBlock, type PaperAuthorBlock, type SourceRow } from "@/institutions/position-view";
import { createTestDb } from "../helpers/db";
import { READ, stage } from "../institutions/source-variants-stage";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const FROM = "/papers/attention";
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/ /g, " ");

const kaiser: SourceRow = {
  key: "kaiser",
  name: [{ text: "Łukasz Kaiser", href: "/authors/lukasz-kaiser" }],
  then: [{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: ", 지금은 ", tone: "muted" }, { text: "Google DeepMind", tone: "text" }],
  thenWords: [{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: ", 2023년 4월부터 ", tone: "muted" }, { text: "Google DeepMind", tone: "text" }],
  claims: [
    {
      kind: "later",
      segs: [{ text: "2021년엔 ", tone: "muted" }, { text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: " 소속", tone: "muted" }],
      words: [{ text: "2021년 논문엔 ", tone: "muted" }, { text: "OpenAI", tone: "text" }, { text: " 소속", tone: "muted" }],
      place: { text: "OpenAI", href: "/institutions/openai", tone: "text" },
      evidence: [{
        kind: "paper", head: [{ text: "2021년 7월 논문 " }, { text: "Evaluating Large Language Models Trained on Code", href: "/papers/codex", tone: "text" }, { text: "에 적힌 소속" }],
        line: [{ text: "2021년 7월 논문 " }, { text: "Evaluating Large Language Models Trained on Code", href: "/papers/codex", tone: "text" }, { text: "에 적힌 소속" }],
        quoteJoin: " — ", quote: "OpenAI", link: null, version: null,
      }],
      notes: [],
    },
    {
      kind: "now",
      segs: [{ text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: " (2026년 11월 확인)", tone: "muted" }],
      words: [{ text: "OpenAI", tone: "text" }, { text: " (2026년 11월 forum.openai.com에서 확인)", tone: "muted" }],
      place: { text: "OpenAI", href: "/institutions/openai", tone: "text" },
      evidence: [{
        kind: "check", head: [{ text: "2026년 11월 확인" }], line: [{ text: "2026년 11월 확인 — forum.openai.com의 문장" }], quoteJoin: " ",
        quote: "Lukasz is a deep learning researcher at OpenAI.", link: { label: "forum.openai.com", href: "https://forum.openai.com/x" }, version: null,
        tail: "페이지에 적힌 날짜 2025년 10월",
      }],
      notes: [],
    },
  ],
  trail: [{ name: "OpenAI", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }],
  trailMore: 0,
  card: {
    title: "Łukasz Kaiser의 소속 이력", help: "해는 Łukasz Kaiser가 논문·개정판·각주에 그 기관 소속으로 적힌 첫 해와 마지막 해입니다. 일한 기간이 아닙니다.",
    authorHref: "/authors/lukasz-kaiser",
    lines: [
      {
        key: "0", cells: [[{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: ", 지금은 ", tone: "muted" }, { text: "Google DeepMind", tone: "text" }], [{ text: "2017", tone: "muted" }]],
        source: { parts: [{ text: "2017년 6월 논문 " }, { text: "Attention is All you Need", href: "/papers/attention", tone: "text" }, { text: "에 적힌 소속" }], quote: "Google Brain", links: [] },
        more: 0, notes: ["Google Brain은 2023년 4월 Google DeepMind로 합쳐짐"],
      },
      {
        key: "1", cells: [[{ text: "OpenAI", href: "/institutions/openai", tone: "text" }], [{ text: "2021 · 2026년 11월 확인", tone: "muted" }]],
        source: { parts: [{ text: "2026년 11월 확인 — forum.openai.com의 문장" }], quote: "Lukasz is a deep learning researcher at OpenAI.", quoteJoin: " ", links: [{ label: "↗", href: "https://forum.openai.com/x", external: true, aria: "forum.openai.com 열기" }] },
        more: 1, notes: [],
      },
    ],
  },
  merged: ["Google Brain은 2023년 4월 Google DeepMind로 합쳐짐"],
};
const vaswani: SourceRow = {
  key: "vaswani", name: [{ text: "Ashish Vaswani", href: "/authors/ashish-vaswani" }],
  then: kaiser.then, thenWords: kaiser.thenWords, claims: [], trail: [], trailMore: 0, card: null, merged: kaiser.merged,
};
const block = (rows: SourceRow[], collapsed = false): PaperAuthorBlock => ({
  total: collapsed ? 8 : rows.length, notes: [], collapsed, lines: [],
  summary: collapsed ? [[{ text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" }, { text: " 4명", tone: "muted" }]] : [],
  variants: {
    rows,
    nowSummary: collapsed ? [{ text: "지금 소속이 확인된 저자 2명 — ", tone: "muted" }, { text: "OpenAI", href: "/institutions/openai", tone: "text" }, { text: " 2명", tone: "muted" }, { text: " (2026년 11월 확인)", tone: "muted" }] : null,
  },
});

describe("A 말 속 출처", () => {
  it("덧말 전체가 단추(근거 종류가 글 안에) · 닫힌 채 · 알약 없음 · 합쳐진 기관은 날짜를 말 안에 · 호버 문구 없음", () => {
    const html = render(<SourceVariantBlock block={block([vaswani, kaiser])} variant="words" from={FROM} />);
    const text = textOf(html);
    expect(text).toContain("Łukasz Kaiser · Google Brain, 2023년 4월부터 Google DeepMind · 2021년 논문엔 OpenAI 소속 · OpenAI (2026년 11월 forum.openai.com에서 확인)");
    expect(text).toContain("Ashish Vaswani · Google Brain, 2023년 4월부터 Google DeepMind");
    expect((html.match(/<button[^>]*class="sv-tap"/g) ?? []).length).toBe(2);
    expect(html).toMatch(/<button id="sv-tap-kaiser:1" type="button" class="sv-tap" aria-expanded="false" aria-controls="sv-pop-kaiser:1">/);
    expect(html).not.toContain('role="dialog"'); // 작은 칸은 누른 뒤에만
    expect(text).not.toContain("출처 ▾");
    expect(html).not.toContain("title=");
    expect(html).toContain(`href="${withFrom("/authors/lukasz-kaiser", FROM)}"`); // 이름은 그대로 저자 페이지
  });
  it("작은 칸 — 기관(링크) · \"원문\" 먼저 · 때와 종류 · host ↗(새 창) · 페이지에 적힌 날짜", () => {
    const html = render(<ClaimPopBody claim={kaiser.claims[1]} from={FROM} />);
    const text = textOf(html);
    expect(text).toBe('OpenAI"Lukasz is a deep learning researcher at OpenAI."2026년 11월 확인 · forum.openai.com ↗ · 페이지에 적힌 날짜 2025년 10월');
    expect(html).toContain(`href="${withFrom("/institutions/openai", FROM)}"`);
    expect(html).toMatch(/href="https:\/\/forum\.openai\.com\/x" target="_blank" rel="noopener noreferrer"/);
    const paper = textOf(render(<ClaimPopBody claim={kaiser.claims[0]} from={FROM} />));
    expect(paper).toBe('OpenAI"OpenAI"2021년 7월 논문 Evaluating Large Language Models Trained on Code에 적힌 소속');
  });
});

describe("B 사람 미리보기", () => {
  it("이름(링크) · 그때 소속 · 길이 단추 — `→ OpenAI 2021 · 2026년 11월 확인` · 길이 없는 사람은 단추 없음", () => {
    const html = render(<SourceVariantBlock block={block([vaswani, kaiser])} variant="card" from={FROM} />);
    const text = textOf(html);
    expect(text).toContain("Łukasz Kaiser · Google Brain, 지금은 Google DeepMind · → OpenAI 2021 · 2026년 11월 확인");
    expect(text).toContain("Ashish Vaswani · Google Brain, 지금은 Google DeepMind");
    expect(html).toMatch(/<button id="sv-trail-kaiser" type="button" class="sv-tap" aria-expanded="false" aria-controls="sv-card-kaiser" aria-haspopup="dialog">/);
    expect((html.match(/<button/g) ?? []).length).toBe(1);
  });
  it("길 꼴 — 함께 적힘 · 이어 화살 · 외 N곳 · 그때 소속과 같은 계열이면 이름 없이 확인 달만", () => {
    expect(textOf(render(<TrailText trail={[
      { name: "OpenAI", year: "2017", check: null, coListed: true, sameAsThen: false },
      { name: "Google Brain", year: "2020", check: null, coListed: false, sameAsThen: false },
    ]} more={1} />))).toBe("→ OpenAI 2017(함께 적힘) → Google Brain 2020 외 1곳");
    expect(textOf(render(<TrailText trail={[{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: true }]} more={0} />))).toBe("2026년 11월 확인");
    expect(textOf(render(<TrailText trail={[{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: false }]} more={0} />))).toBe("→ OpenAI 2026년 11월 확인");
  });
  it("사람 카드 — 제목 · 닫기 · 소속 이력 줄 + 근거 한 줄(외 N건) · 덧말 · 도움말 · `저자 페이지`(?from=)", () => {
    const html = render(<PersonCardBody card={kaiser.card!} from={FROM} onClose={() => {}} />);
    const text = textOf(html);
    expect(text).toContain("Łukasz Kaiser의 소속 이력닫기");
    expect(text).toContain('Google Brain, 지금은 Google DeepMind · 20172017년 6월 논문 Attention is All you Need에 적힌 소속 — "Google Brain"');
    expect(text).toContain('OpenAI · 2021 · 2026년 11월 확인2026년 11월 확인 — forum.openai.com의 문장 "Lukasz is a deep learning researcher at OpenAI."  ↗ · 외 1건');
    expect(text).toContain("Google Brain은 2023년 4월 Google DeepMind로 합쳐짐");
    expect(text).toContain("일한 기간이 아닙니다.");
    expect(html).toContain(`href="${withFrom("/authors/lukasz-kaiser", FROM)}"`);
    expect(text).toMatch(/저자 페이지$/);
    expect(html).toContain('aria-label="forum.openai.com 열기"');
  });
});

describe("C 각주", () => {
  it("덧말 뒤 위첨자 숫자(이름 옆엔 없다) · 블록 아래 `출처` 목록 · 합쳐진 기관 덧말은 끝에 한 번", () => {
    const html = render(<SourceVariantBlock block={block([vaswani, kaiser])} variant="notes" from={FROM} />);
    const text = textOf(html);
    expect(text).toContain("Łukasz Kaiser · Google Brain, 지금은 Google DeepMind · 2021년엔 OpenAI 소속1 · OpenAI (2026년 11월 확인)2");
    expect(html).toMatch(/<a id="sv-ref-1" href="#sv-note-1" class="sv-ref" aria-label="출처 1"[^>]*><sup>1<\/sup><\/a>/);
    // 숫자 바로 앞은 덧말 글(소속 · 확인)) — 이름 링크 뒤에는 숫자가 없다
    for (const m of html.matchAll(/<a id="sv-ref-\d+"/g)) {
      const before = textOf(html.slice(0, m.index)).trimEnd();
      expect(before).toMatch(/(소속|확인\)|곳)$/);
    }
    expect(html).not.toMatch(/Łukasz Kaiser<\/a><a id="sv-ref/);
    expect(html).toContain('role="region" aria-label="출처"');
    expect(html).toMatch(/<li id="sv-note-2" class="sv-note">/);
    expect(text).toContain('Łukasz Kaiser · 2026년 11월 확인 — forum.openai.com의 문장 "Lukasz is a deep learning researcher at OpenAI." ↗ · 페이지에 적힌 날짜 2025년 10월');
    expect((text.match(/Google Brain은 2023년 4월 Google DeepMind로 합쳐짐/g) ?? []).length).toBe(1);
    expect(html).not.toContain("<button"); // 누를 것은 숫자(같은 페이지 링크)뿐
  });
  it("한 줄 꼴 — 판 이름을 말 안에(`개정판(arXiv v9)`) · ↗의 이름은 aria", () => {
    const html = render(<EvidenceLine e={{
      kind: "version", head: [{ text: "2017년 1월 개정판에 적힌 소속" }], line: [{ text: "2017년 1월 개정판(arXiv v9)에 적힌 소속" }], quoteJoin: " — ",
      quote: "University of Amsterdam, OpenAI", link: { label: "arXiv v9", href: "https://arxiv.org/abs/1412.6980v9" }, version: "v9",
    }} from={FROM} />);
    expect(textOf(html)).toBe('2017년 1월 개정판(arXiv v9)에 적힌 소속 — "University of Amsterdam, OpenAI" ↗');
    expect(html).toContain('aria-label="arXiv v9 열기"');
  });
});

describe("셋 공통 — 요약 셋째 줄 · 접힘 · 출처 없는 확인은 글에 없다", () => {
  it("요약 + `지금 소속이 확인된 저자 2명 — OpenAI 2명 (2026년 11월 확인)` · `저자 8명 모두 보기` · 접힌 줄은 hidden", () => {
    for (const v of ["words", "card", "notes"] as const) {
      const html = render(<SourceVariantBlock block={block([vaswani, kaiser], true)} variant={v} from={FROM} />);
      const text = textOf(html);
      expect(text).toContain("지금 소속이 확인된 저자 2명 — OpenAI 2명 (2026년 11월 확인)");
      expect(text).toContain("저자 8명 모두 보기");
      expect(html).toMatch(/id="paper-author-lines" hidden=""/);
      expect(html).toContain(`data-src-variant="${v}"`);
    }
  });
  it("실DB 꼴 무대 — 출처 없는 저자 검증(Vaswani · Sutskever)과 판정 모호(Jones)의 확인은 세 시안 · 카드 어디에도 없다 · 출처 있는 확인은 선다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    for (const paper of [s.attention, s.gpt]) {
      const b = await loadPaperAuthorBlock(db, paper, READ, undefined, { variants: true });
      for (const v of ["words", "card", "notes"] as const) {
        const text = textOf(render(<SourceVariantBlock block={b} variant={v} from={FROM} />));
        expect(text).not.toMatch(/Essential AI|Sakana AI|Safe Superintelligence|출처 페이지 기록 없음/);
      }
      for (const r of b.variants!.rows) {
        if (r.card) expect(textOf(render(<PersonCardBody card={r.card} from={FROM} onClose={() => {}} />))).not.toMatch(/Essential AI|Sakana AI|Safe Superintelligence/);
      }
    }
    const att = await loadPaperAuthorBlock(db, s.attention, READ, undefined, { variants: true });
    expect(textOf(render(<SourceVariantBlock block={att} variant="words" from={FROM} />))).toContain("OpenAI (2026년 11월 noamshazeer.example에서 확인)");
    expect(textOf(render(<SourceVariantBlock block={att} variant="notes" from={FROM} />))).toContain('Noam Shazeer · 2026년 11월 확인 — noamshazeer.example의 문장 "Noam Shazeer is a computer scientist at OpenAI."');
  });
});
