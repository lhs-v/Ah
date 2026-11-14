/**
 * 스포트라이트 카드(2026-10-02 스펙 §5 요소 3~9 · §8 "화면") — 정적 렌더로 잡는 계약:
 *   ① DOM 순서: 조작(이전 → 다음 → ⋯)이 맨 앞(탭 순서 첫 번째 — R19), 내용은 머리말 → 대상 → 변화 값 → 메타
 *   ② 카드 전체 = 한 클릭 대상(대상 링크 하나, 별도 CTA 없음) · 화면에 번호 없음(aria-label만)
 *   ③ 슬라이드 접근성: roledescription·라벨·aria-live(자동 전환 중 off/자동 없음·키보드 포커스면 polite)
 *   ④ 멈춤/재생 버튼·진행 막대는 없다(사용자 판단 — hover·포커스로 멈춘다). 1장이면 이전·다음도 없다(⋯는 남는다)
 *   ⑤ 머리말(글리프·종류 낱말·자동 태그·시각) · 변화 값(figure 23px · 부호+색 / prose 13px 2줄 / markdown md 원문·고정 높이 / quote 인용 블록 + 서명 줄 —
 *      읽을 거리 10-07 2차) · 막대(앵커 색, 없으면 잔여 회색) · 높이 352(리드 요약 전체 10줄) · "이어 읽기 →"는 서버 렌더에 없다(클라 넘침 판정)
 *   ⑥ 메타 줄: 앵커 없음 = 근거 조각만(R37 — "잔여" 낱말 없음) · 근거 빈 문자열 = 앵커만(R40) · 둘 다 없으면 글자 자리 없음
 *   ⑦ 카드 안 간격은 GAP.inner 한 값(R18·R32) · 넘침은 내용 영역에서 자른다
 *   ⑧ ⋯ 메뉴 넷 — 조절 셋 + 왜 이 카드인가(/spotlight#카드)
 *   ⑨ 호버 효과는 CSS 클래스(spot-card) · 끌어서 넘기기(touch-action: pan-y) · 말풍선 둘(role=tooltip — 종류 이름 아래 종류 설명 ·
 *      ⋯ 버튼 위 점수 줄, 각 요소의 aria-describedby, 카드 안 · 카드 아래로 나가는 패널은 없다 — 10-07)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightCard, { CONTEXT_LABEL, CONTINUE_LABEL, WHY_LABEL, type SpotlightCardProps } from "@/app/home/spotlight-card";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { anchorStarStyle, anchorEdgeStyle } from "@/app/anchor-star";
import { anchorInks } from "@/graph/light-color";
import { KIND_META } from "@/spotlight/kinds";
import { DOT_D, FS, FS_BADGE, PROSE_LINE_H, SPOTLIGHT_H } from "@/app/home/home-scale";
import { cardView, VIEW_NOW } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const noop = () => {};
const base: SpotlightCardProps = {
  card: cardView(), index: 0, total: 5, now: VIEW_NOW, live: "off", fade: "in",
  onPrev: noop, onNext: noop, onOpen: noop, onFeedback: noop,
};
const render = (p: Partial<SpotlightCardProps> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightCard {...base} {...p} />
    </AppRouterContext.Provider>,
  );
/** 메타 줄 = 조작 버튼 묶음 폭 + GAP.inner만큼 padding-right가 붙은 div(1장 28+8 · 회전 84+8). 그 안의 글자만 본다. */
const metaOf = (html: string) => {
  const m = html.match(/<div style="[^"]*padding-right:(?:36|92)px[^"]*">([\s\S]*?)<\/div>/);
  return m ? m[1] : null;
};
/** 비어 있는 결과 알림 자리(role=status) — 메타 줄에 늘 있다(나중에 채워진 글자를 보조기기가 읽게). */
const EMPTY_STATUS = '<span role="status"></span>';
/** md 본문 견본(읽을 거리 2차) — 제목·강조·링크·LaTeX·표·목록이 한 벌. */
const MD = [
  "## 절 제목은 빼고 그린다",
  "",
  "**Diffusion model(DM)** 이 [latent space](/concepts/latent-diffusion)에서 $\\gamma$를 쓴다.",
  "",
  "| 모델 | FID |",
  "|---|---|",
  "| LDM | 3.60 |",
  "",
  "- 목록 한 줄",
].join("\n");
const mdCard = (over: Partial<ReturnType<typeof cardView>> = {}) => cardView({
  kind: "paper_claim", family: "reading", kindLabel: "핵심 주장", glyph: "❝", bodyStyle: "markdown", attribution: "",
  payload: MD, delta: null, reason: "정리 노트 · 요약", ...over,
});

describe("SpotlightCard — 구조 순서", () => {
  it("조작이 DOM 맨 앞(이전 → 다음 → ⋯), 내용은 머리말 → 대상 → 변화 값 → 메타", () => {
    const html = render();
    const seq = [
      'aria-label="이전 카드"', 'aria-label="다음 카드"', 'aria-label="카드 메뉴"',
      "인용 급증", 'href="/papers/p-ppo?from=%2F"', "31,090 → 31,535", "Reinforcement Learning · 서재 7편이 인용",
    ];
    const pos = seq.map((s) => html.indexOf(s));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("카드 안 첫 포커스 대상은 이전 버튼 — 대상 링크보다 앞(R19 — 키보드로 들어오면 포커스 멈춤이 먼저 선다)", () => {
    const html = render();
    const firstFocusable = html.search(/<(button|a) /);
    expect(html.slice(firstFocusable)).toMatch(/^<button [^>]*aria-label="이전 카드"/);
  });

  it("조작 버튼은 셋뿐 — 멈춤/재생 버튼·진행 막대가 없다(사용자: 호버하면 멈춘다 · 시간 막대는 재촉한다)", () => {
    const html = render();
    expect(html.match(/<button [^>]*class="spot-ctl"/g) ?? []).toHaveLength(3);
    for (const gone of ["자동 전환", "⏸", "▶", "data-spotlight-progress"]) expect(html).not.toContain(gone);
  });

  it("카드 전체가 한 클릭 대상 — 링크는 대상 하나(::after 덮개 클래스), 별도 CTA 없음", () => {
    const html = render();
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
    expect(html).toContain('class="spot-cover"');
  });

  it("화면에 번호가 없다 — '1 / 5'는 aria-label에만", () => {
    const html = render();
    expect(html.split("1 / 5")).toHaveLength(2);
    expect(html).toContain('aria-label="카드 1 / 5"');
  });

  it("호버 효과는 CSS(spot-card 클래스) — 테두리 세 변만 --muted(왼쪽 앵커 막대는 그대로) · 대상 밑줄 · :focus-within도 같은 테두리", () => {
    expect(render()).toMatch(/<section [^>]*class="spot-card"/);
    const css = fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");
    const block = css.slice(css.indexOf(".spot-card:hover"), css.indexOf(".spot-ctl:hover"));
    expect(block).toMatch(/\.spot-card:hover,\s*\.spot-card:focus-within \{[^}]*border-top-color: var\(--muted\)/);
    for (const side of ["right", "bottom"]) expect(block).toContain(`border-${side}-color: var(--muted)`);
    expect(block).not.toMatch(/\bborder-color\b|border-left-color/); // 막대 색을 덮지 않는다
    expect(block).toMatch(/\.spot-card:hover \.spot-cover \{\s*text-decoration: underline;/);
  });

  it("끌어서 넘기기 — 세로 스크롤은 그대로(touch-action: pan-y) · 대상 링크는 브라우저 링크 끌기를 끈다(끌기가 끊기지 않게)", () => {
    const html = render();
    expect(html).toMatch(/<section [^>]*style="[^"]*touch-action:pan-y/);
    expect(html).toMatch(/<a [^>]*draggable="false"/);
    // 점 표시기·옆으로 날아가는 슬라이드 전환은 없다(사용자 결정). 끌리는 동안 내용만 조금 따라온다(dragOffset) — 쉬는 상태는 translateX(0).
    expect(html).not.toMatch(/data-spot-dots/);
    expect(html).toMatch(/transform:translateX\(0px\)/);
    // 끌기가 확정된 동안(section data-dragging)은 글자 선택을 끈다 — 규칙은 CSS 한 줄
    expect(fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8")).toMatch(/\.spot-card\[data-dragging\] \{\s*user-select: none;/);
    expect(html).not.toContain("data-dragging"); // 끌지 않는 동안은 없다
  });
});

describe("SpotlightCard — 접근성", () => {
  it("슬라이드 역할 · 자동 전환 중 aria-live off", () => {
    const html = render();
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-roledescription="slide"');
    expect(html).toContain('aria-live="off"');
  });

  it("자동이 없는 환경·키보드 포커스면 polite(무대가 liveMode로 정해 내려준다) — 조작은 그대로 이전·다음·⋯", () => {
    const html = render({ live: "polite" });
    expect(html).toContain('aria-live="polite"');
    expect(html.match(/<button [^>]*class="spot-ctl"/g) ?? []).toHaveLength(3);
  });

  it("1장이면 이전·다음이 없다 — ⋯는 남고 메타 줄은 버튼 하나만큼만 비운다", () => {
    const html = render({ total: 1 });
    for (const gone of ["이전 카드", "다음 카드", "data-spotlight-progress"]) expect(html).not.toContain(gone);
    expect(html).toContain('aria-label="카드 메뉴"');
    // 메타 글자의 오른쪽 여백 = 버튼 묶음 폭 + GAP.inner(말줄임표가 버튼에 붙지 않게 — 리뷰 M6). 회전이면 버튼 셋 = 28×3.
    expect(html).toContain("padding-right:36px");
    expect(render()).toContain("padding-right:92px");
  });
});

describe("SpotlightCard — 머리말 · 변화 값 · 막대", () => {
  it("글리프 + 종류 낱말 + (자동이면) 자동 태그 · 시각은 상대, title은 절대", () => {
    const html = render({ card: cardView({ glyph: "◆", kindLabel: "개념 병합", auto: true }) });
    expect(html).toContain("◆");
    expect(html).toContain("개념 병합");
    expect(html).toContain(">자동</span>");
    expect(html).toContain("3시간 전");
    expect(html).toContain('title="10-02 09:00"');
    expect(render()).not.toContain(">자동</span>");
  });

  it("시각은 머리말 규격(11px · 자간 0.8) · 줄바꿈 없음(\"23시간 전\"이 접히지 않게 — 리뷰 M4·M5)", () => {
    const html = render();
    expect(html).toMatch(/<span title="10-02 09:00" style="[^"]*font-size:11px;letter-spacing:0.8px;[^"]*white-space:nowrap[^"]*">3시간 전<\/span>/);
  });

  it("발견 갈래는 머리말 시각이 비어 있다(잡이 계산한 시각은 일어난 일이 아니다)", () => {
    const html = render({ card: cardView({ kind: "weekly_pick", family: "discovery", kindLabel: "이번 주 추천" }) });
    expect(html).toContain("이번 주 추천");
    expect(html).not.toContain("3시간 전");
    expect(html).not.toContain('title="10-02 09:00"');
  });

  it("마운트 전(now null)에는 시각을 비운다", () => {
    expect(render({ now: null })).not.toContain("시간 전");
  });

  it("변화 값은 23px 600 tabular-nums · 증감은 부호 + 색", () => {
    const html = render();
    expect(html).toContain("font-size:23px");
    expect(html).toContain("font-variant-numeric:tabular-nums");
    expect(html).toMatch(/color:var\(--ok\)"> \+445/);
    expect(render({ card: cardView({ delta: { text: "-12", tone: "down" } }) })).toMatch(/color:var\(--err\)"> -12/);
  });

  it("변화 값도 증감도 없으면 그 줄이 없다", () => {
    expect(render({ card: cardView({ payload: "", delta: null }) })).not.toContain("font-size:23px");
  });

  it("왼쪽 3px 막대 = 앵커 색 · 상자 높이 고정 352(home-scale SPOTLIGHT_H — 내용에 따라 왔다 갔다 하지 않는다) · 넘침은 내용 영역에서 자른다", () => {
    const html = render();
    // 왼쪽 강조선 = 앵커 빛(11-14 지도 별빛 통일) — 선은 중간 색, 왼쪽 바깥으로만 옅게 번진다.
    expect(html).toContain(`border-left:3px solid ${anchorInks("#5ecb8a").mid}`);
    expect(html).toContain(`box-shadow:${anchorEdgeStyle("#5ecb8a", 3).boxShadow}`);
    expect(SPOTLIGHT_H).toBe(352);
    expect(html).toContain(`height:${SPOTLIGHT_H}px`);
    expect(html).toMatch(/aria-live="off" style="[^"]*overflow:hidden/);
    // 본문이 짧은 카드도 같은 높이 — 고정값이 style에 그대로
    expect(render({ card: cardView({ bodyStyle: "markdown", payload: "한 줄.", delta: null }) })).toContain(`height:${SPOTLIGHT_H}px`);
  });

  it("읽을 거리(bodyStyle markdown) — md 원문을 react-markdown(gfm·math·katex)으로: 강조·표(FS_BADGE, 가로 스크롤 없음)·목록·KaTeX는 그리고 제목·링크(<a>)는 뺀다 · 본문이 남은 높이를 다 쓴다", () => {
    const html = render({ card: mdCard() });
    expect(html).toContain("<strong>Diffusion model(DM)</strong>");
    expect(html).not.toContain("절 제목은 빼고 그린다"); // 절 안 제목은 카드 대상과 겹친다
    expect(html).not.toMatch(/<h[1-6]/);
    expect(html.match(/<a /g) ?? []).toHaveLength(1); // 링크는 글로만(카드 덮개 하나가 유일한 <a>)
    expect(html).toContain("<span>latent space</span>");
    expect(html).toContain('class="katex"'); // remark-math + rehype-katex
    expect(html).toMatch(new RegExp(`<table style="margin:0 0 8px;font-size:${FS_BADGE}px;line-height:1\\.3;border-collapse:collapse"`));
    expect(html).not.toMatch(/<table style="[^"]*overflow/); // 가로 스크롤 없음 — 줄여 그린다(전폭·고정 배치는 CSS)
    expect(fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8")).toMatch(/\[data-spot-md\] table \{\s*width: 100%;\s*table-layout: fixed;/);
    expect(html).toContain("<td style=\"padding:0 8px 0 0;border-bottom:1px solid var(--border)");
    expect(html).toContain("<li style=\"margin:0\">목록 한 줄</li>");
    // 본문 칸: flex 1 · overflow hidden · 13px · 행간 PROSE_LINE_H — 23px(figure)·2줄 clamp(prose)는 없다
    expect(html).toMatch(new RegExp(`<div data-spot-md="" style="flex:1;min-height:0;min-width:0;overflow:hidden;position:relative;font-size:${FS[0]}px;font-weight:400;line-height:${PROSE_LINE_H};`));
    expect(html).not.toContain("font-size:23px");
    expect(html).not.toMatch(/<p style="[^"]*-webkit-line-clamp:2/); // 2줄 clamp 문단(prose)이 아니다 — 대상 링크의 2줄 clamp만 남는다
    expect(html).toContain("정리 노트 · 요약"); // 메타 줄 = 출처 한 줄
    expect(html).not.toContain("3시간 전"); // 읽을 거리는 시각이 없다
    // 구조 순서: 조작 → 머리말 → 대상 → 본문 → 메타
    const pos = ['aria-label="이전 카드"', "핵심 주장", 'href="/papers/p-ppo?from=%2F"', "<strong>Diffusion", "정리 노트 · 요약"].map((s) => html.indexOf(s));
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("markdown — 서버 렌더에는 넘침 흐림도 '이어 읽기 →'도 없다(scrollHeight는 클라에서만 안다) · 글자 상수는 한 벌", () => {
    const html = render({ card: mdCard() });
    expect(html).not.toContain("data-spot-fade");
    expect(html).not.toContain("data-spot-continue");
    expect(html).not.toContain(CONTINUE_LABEL);
    expect(CONTINUE_LABEL).toBe("이어 읽기 →");
    // 흐림·링크의 소스 계약: 흐림은 --surface gradient 한 줄 높이(FS[0] × PROSE_LINE_H), 링크는 덮개 위(z 2)·목적지 = 대상(cardHref)
    const src = fs.readFileSync(path.join(process.cwd(), "src", "app", "home", "spotlight-card.tsx"), "utf8");
    expect(src).toContain('background: "linear-gradient(to bottom, transparent, var(--surface))"');
    expect(src).toContain("height: FS[0] * PROSE_LINE_H");
    expect(src).toContain("el.scrollHeight > el.clientHeight");
    expect(src).toMatch(/data-spot-continue=""[\s\S]*?zIndex: 2/);
    expect(src).toMatch(/\{!note && overflow && \(\s*<Link\s+href=\{cardHref\(card\.href\)\}/);
  });

  it("읽을 거리(bodyStyle quote) — 인용 블록(왼쪽 3px --muted 막대 · 17px 400 · 5줄 clamp) + 서명 줄(13px --muted) · 서명이 비면 줄 없음", () => {
    const text = "They used traditional machine learning models along with a transfer learning approach, called ULMFiT, to classify incident reports.";
    const html = render({ card: cardView({
      kind: "paper_reception", family: "reading", kindLabel: "남들은 어떻게 쓰나", glyph: "❝", bodyStyle: "quote",
      payload: text, delta: null, reason: "인용 맥락", attribution: "— Deep neural network models to automate incident triage · 방법 · 영향력 있는 인용",
    }) });
    expect(html).toMatch(new RegExp(`<blockquote style="margin:0;padding-left:8px;border-left:3px solid var\\(--muted\\);font-size:${FS[1]}px;font-weight:400;line-height:1\\.3;color:var\\(--text\\);display:-webkit-box;-webkit-line-clamp:5;[^"]*overflow:hidden[^"]*">${text}</blockquote>`));
    expect(html).toMatch(/<figcaption style="[^"]*font-size:13px;color:var\(--muted\);padding-left:11px">— Deep neural network models to automate incident triage · 방법 · 영향력 있는 인용<\/figcaption>/);
    expect(html).not.toContain("data-spot-md");
    expect(html).not.toContain("font-size:23px");
    expect(html).toContain("인용 맥락");
    expect(render({ card: cardView({ bodyStyle: "quote", payload: text, delta: null, attribution: "" }) })).not.toContain("<figcaption");
    expect(html).not.toContain("data-spot-context"); // 요약이 없으면(context "") 보조 문맥 자리를 비운다
    expect(html).not.toContain(CONTEXT_LABEL);
  });

  it("quote + 보조 문맥(card.context) — 머리말 '이 논문은 —'(FS_BADGE·자간 0.8)와 문단이 인용·서명 줄 **뒤**, FS[0]·--muted(인용 FS[1]·--text보다 작고 흐리게) · markdown과 같은 래퍼(flex 1·overflow hidden) · 서버 렌더에 흐림 없음", () => {
    const text = "They used traditional machine learning models along with a transfer learning approach, called ULMFiT, to classify incident reports.";
    const context = "LSTM 언어 모델을 범용 사전학습·미세조정으로 텍스트 분류에 옮긴 논문이다.";
    const html = render({ card: cardView({
      kind: "paper_reception", family: "reading", kindLabel: "남들은 어떻게 쓰나", glyph: "❝", bodyStyle: "quote",
      payload: text, delta: null, reason: "인용 맥락", attribution: "— Deep neural network models to automate incident triage · 방법", context,
    }) });
    // 순서: 인용 → 서명 줄 → 머리말 → 보조 문단 → 메타 줄
    const pos = ["<blockquote", "<figcaption", CONTEXT_LABEL, context, "인용 맥락"].map((s) => html.indexOf(s));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    // 래퍼 = markdown 본문과 같은 모양(flex 1 · overflow hidden · FS[0] · PROSE_LINE_H), 색만 --muted
    expect(html).toMatch(new RegExp(`<div data-spot-context="" style="flex:1;min-height:0;min-width:0;overflow:hidden;position:relative;font-size:${FS[0]}px;font-weight:400;line-height:${PROSE_LINE_H};color:var\\(--muted\\);[^"]*">`));
    expect(html).toMatch(new RegExp(`<div style="[^"]*font-size:${FS_BADGE}px;letter-spacing:0\\.8px">${CONTEXT_LABEL}</div><p style="margin:0">${context}</p>`));
    expect(html).toMatch(new RegExp(`<blockquote style="[^"]*font-size:${FS[1]}px;[^"]*color:var\\(--text\\)`)); // 인용은 그대로 크고 진하다
    expect(html).not.toContain("data-spot-fade");
    expect(html).not.toContain(CONTINUE_LABEL);
    expect(CONTEXT_LABEL).toBe("이 논문은 —");
  });

  it("읽을 거리(bodyStyle prose) — 변화 값 자리가 본문 글자(13px) 2줄 clamp, 23px·tabular-nums 아님 · 같은 부품·같은 구조(종류 분기 없음)", () => {
    const html = render({ card: cardView({
      kind: "paper_claim", family: "reading", kindLabel: "핵심 주장", glyph: "❝", bodyStyle: "prose",
      payload: "Diffusion model(DM)이 pixel space에서 직접 학습·추론되어 비용이 큰 문제를 latent space의 LDM으로 해결한 논문이다.", delta: null,
      reason: "“we apply them in the latent space of powerful pretrained autoencoders” · 원문 p.1",
    }) });
    expect(html).toMatch(/<p style="[^"]*font-size:13px;font-weight:400;line-height:1\.3;[^"]*-webkit-line-clamp:2;[^"]*overflow:hidden[^"]*">Diffusion model/);
    expect(html).not.toContain("font-size:23px");
    expect(html).not.toMatch(/<p style="[^"]*tabular-nums/);
    expect(html).toContain("❝");
    expect(html).toContain("핵심 주장");
    expect(html).not.toContain("3시간 전"); // 읽을 거리는 시각이 없다(일어난 일이 아니다)
    expect(html).toContain("· 원문 p.1");
    // 구조 순서는 변화 카드와 같다: 조작 → 머리말 → 대상 → 본문 → 메타
    const pos = ['aria-label="이전 카드"', "핵심 주장", 'href="/papers/p-ppo?from=%2F"', "Diffusion model", "원문 p.1"].map((s) => html.indexOf(s));
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("카드 안 간격은 GAP.inner(8) 한 값 — 4px 같은 표 밖 간격이 없다(R18)", () => {
    const html = render({ card: cardView({ auto: true }), initialMenuOpen: true });
    expect(html).not.toMatch(/(gap|padding|bottom):[^;"]*\b4px/);
  });
});

describe("SpotlightCard — 메타 줄(R37·R40)", () => {
  it("앵커가 있으면 점(앵커 색) + 이름 · 근거 조각", () => {
    const meta = metaOf(render());
    expect(meta).toContain(`background:${anchorStarStyle("#5ecb8a", DOT_D).background}`); // 점 = 작은 별
    expect(meta).toContain("Reinforcement Learning · 서재 7편이 인용");
  });

  it("앵커가 없으면 막대는 잔여 회색, 메타 줄엔 근거 조각만 — 점·이름·'잔여' 낱말 없음", () => {
    const html = render({ card: cardView({ anchor: null }) });
    expect(html).toContain(`border-left:3px solid ${anchorInks(RESIDUAL_HUE).mid}`);
    expect(html).not.toContain("Reinforcement Learning");
    expect(html).not.toContain("잔여");
    const meta = metaOf(html);
    expect(meta).toContain(">서재 7편이 인용<");
    expect(meta).not.toContain("background:");
    expect(meta).not.toContain(" · ");
  });

  it("조절 결과 문구는 메타 줄 자리에(role=status) — 확인은 --muted, 실패는 --err · 그동안 앵커·근거는 비킨다(리뷰 M10)", () => {
    const ok = metaOf(render({ note: { text: "이 종류를 더 자주 보여 줍니다", tone: "muted" } }));
    expect(ok).toMatch(/<span role="status" style="[^"]*color:var\(--muted\)[^"]*">이 종류를 더 자주 보여 줍니다<\/span>/);
    expect(ok).not.toContain("Reinforcement Learning");
    expect(ok).not.toContain("background:");
    const fail = metaOf(render({ note: { text: "조절을 저장하지 못했습니다", tone: "err" } }));
    expect(fail).toMatch(/<span role="status" style="[^"]*color:var\(--err\)[^"]*">조절을 저장하지 못했습니다<\/span>/);
    expect(metaOf(render())).toContain(EMPTY_STATUS);
  });

  it("근거 조각이 비면 앵커만 — 구분점만 남기지 않는다", () => {
    const meta = metaOf(render({ card: cardView({ reason: "" }) }));
    expect(meta).toContain(">Reinforcement Learning<");
    expect(meta).not.toContain(" · ");
  });

  it("앵커도 근거도 없으면 메타 글자 자리는 비고 조작 버튼만 남는다", () => {
    const html = render({ card: cardView({ anchor: null, reason: "" }) });
    expect(metaOf(html)).toBe(EMPTY_STATUS);
    expect(html).toContain('aria-label="카드 메뉴"');
  });
});

describe("SpotlightCard — 말풍선(요소에 붙는 role=tooltip, 카드 안 — 10-07)", () => {
  const FACTOR_LINE = "종류 0.9 × 크기 1.3 × 드묾 0.71 × 거리 1.0 × 확인 1.0 = 기본 0.83 · × 신선도 0.5 × 본 횟수 1.0 × 내 조절 1.0 × 안 가본 곳 1.0 = 0.42";
  /** 메뉴와 같은 틀 — surface·border·RADIUS·GAP.inner 패딩·FS[0]·z 2(메뉴 3 아래). 머리말 안에서도 같은 글자(자간 0·--text·줄바꿈 허용). */
  const FRAME = /position:absolute;z-index:2;box-sizing:border-box;margin:0;padding:8px;background:var\(--surface\);border:1px solid var\(--border\);border-radius:6px;font-size:13px;font-weight:400;line-height:1\.3;letter-spacing:0;color:var\(--text\);white-space:normal;overflow-wrap:anywhere;text-align:left/;

  it("닫혀 있으면 말풍선도 aria-describedby도 없다(없는 id를 가리키지 않는다) · 종류 이름은 포커스 가능(tabindex 0)", () => {
    const html = render();
    expect(html).not.toContain('role="tooltip"');
    expect(html).not.toContain("aria-describedby");
    expect(html).toMatch(/<span tabindex="0" data-spot-kind="" style="[^"]*z-index:2">인용 급증<\/span>/);
  });

  it("종류 이름 아래 말풍선 = 종류 설명(KIND_META.describe)만 — 점수 줄·제목 전문은 없다 · aria-describedby는 그 span에 · 머리말 줄 바로 아래 카드 안", () => {
    const html = render({ initialTipOpen: "kind" });
    const m = html.match(/<span tabindex="0" aria-describedby="([^"]+)" data-spot-kind="" style="([^"]*)">인용 급증<span id="([^"]+)" role="tooltip" aria-live="off" data-spot-tip="kind" style="([^"]*)">([\s\S]*?)<\/span><\/span>/);
    expect(m).not.toBeNull();
    const [, describedBy, anchorStyle, id, style, body] = m!;
    expect(id).toBe(describedBy);
    expect(body).toBe(KIND_META.citation_surge.describe);
    expect(html).not.toContain(FACTOR_LINE);
    expect(html.match(/role="tooltip"/g)).toHaveLength(1);
    // 덮개(z 1) 위에 서야 마우스가 닿는다 — position 없이 flex 아이템 z 2(말풍선의 containing block은 머리말 줄)
    expect(anchorStyle).toMatch(/z-index:2$/);
    expect(anchorStyle).not.toContain("position:");
    // 자리: 머리말 줄(position relative) 바로 아래 GAP.inner, 왼쪽 끝 — 최대 폭 = 줄 폭은 absolute의 shrink-to-fit(left 0·right auto)이 보장, maxWidth 없음
    expect(style).toMatch(FRAME);
    expect(style).toMatch(/top:calc\(100% \+ 8px\);left:0$/);
    expect(html).toMatch(/<div style="flex-shrink:0;position:relative;display:flex;align-items:center;gap:8px;[^"]*"><span style="flex:1;[^"]*"><span aria-hidden="true">↗<\/span><span tabindex="0" aria-describedby=/);
    // 카드 아래로 나가는 옛 패널(section 자식 · 카드와 같은 폭 · 제목/본문 전문)은 없다
    expect(html).not.toMatch(/left:-3px;right:-1px/);
    expect(html).not.toMatch(/<\/div><(div|p|span) id="[^"]+" role="tooltip"/);
    expect(html.split("Proximal Policy Optimization Algorithms")).toHaveLength(3); // 링크의 title + 링크 글자뿐
    // 종류 설명은 새 종류 describe로 저절로
    const prose = render({ initialTipOpen: "kind", card: cardView({ kind: "paper_claim", family: "reading", kindLabel: "핵심 주장", bodyStyle: "prose", payload: "요약 문장.", delta: null }) });
    expect(prose).toContain(`role="tooltip" aria-live="off" data-spot-tip="kind" style="${style}">${KIND_META.paper_claim.describe}</span>`);
  });

  it("⋯ 버튼 위 말풍선 = 점수 한 줄(/spotlight와 같은 factorLine)만 — 종류 설명은 없다 · aria-describedby는 ⋯ 버튼에 · 버튼 위쪽 카드 안(메뉴와 같은 자리) · title은 그대로", () => {
    const html = render({ initialTipOpen: "score" });
    const m = html.match(/<p id="([^"]+)" role="tooltip" data-spot-tip="score" style="([^"]*)">([\s\S]*?)<\/p>/);
    expect(m).not.toBeNull();
    const [, id, style, body] = m!;
    expect(body).toBe(FACTOR_LINE);
    expect(html).not.toContain(KIND_META.citation_surge.describe);
    expect(html.match(/role="tooltip"/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`<button [^>]*aria-label="카드 메뉴" title="카드 메뉴" aria-expanded="false" aria-describedby="${id}"`));
    // 자리: section 기준 오른쪽 패딩(16) · 아래 패딩 16 + CTRL 28 + GAP.inner 8 = 52(메뉴의 bottom과 같은 자리) · 최대 폭 = 패딩 안 폭
    expect(style).toMatch(FRAME);
    expect(style).toMatch(/right:16px;bottom:52px;max-width:calc\(100% - 32px\);font-variant-numeric:tabular-nums$/);
    expect(html).not.toMatch(/left:-3px;right:-1px/);
    expect(html).not.toMatch(/top:calc\(100%/); // 카드 아래로 나가는 자리는 없다
    expect(html.split("Proximal Policy Optimization Algorithms")).toHaveLength(3);
  });

  it("탭 순서: 조작 버튼(‹ › ⋯) → 종류 이름 → 대상 링크(R19 그대로) · 종류 이름의 클릭은 대상 링크로(카드 = 한 클릭 대상)", () => {
    const html = render();
    const pos = ['aria-label="이전 카드"', 'aria-label="카드 메뉴"', 'tabindex="0"', 'class="spot-cover"'].map((s) => html.indexOf(s));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    const src = fs.readFileSync(path.join(process.cwd(), "src", "app", "home", "spotlight-card.tsx"), "utf8");
    expect(src).toMatch(/data-spot-kind=""[\s\S]*?onClick=\{\(\) => coverRef\.current\?\.click\(\)\}/);
    expect(src).not.toMatch(/initialTooltipOpen|tipFullText|tooltipOpen\(/); // 옛 패널의 이음새·셋째 줄·판정은 은퇴
  });

  it("메뉴가 열려 있으면 두 말풍선 다 닫힌다(겹치지 않게 — 판정 한 벌) · 말풍선에는 링크·버튼이 없다", () => {
    for (const at of ["kind", "score"] as const) {
      const html = render({ initialTipOpen: at, initialMenuOpen: true });
      expect(html).toContain('aria-expanded="true"');
      expect(html).not.toContain('role="tooltip"');
      const open = render({ initialTipOpen: at });
      expect(open.match(/<a /g) ?? []).toHaveLength(1);
      expect(open.match(/<button /g) ?? []).toHaveLength(3);
    }
  });
});

describe("SpotlightCard — ⋯ 메뉴", () => {
  it("닫혀 있으면 항목이 없다", () => {
    const html = render();
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("이 종류 덜 보기");
  });

  it("펼치면 넷 — 덜 보기 · 더 보기 · 그만 보기 · 왜 이 카드인가(/spotlight#카드 id)", () => {
    const html = render({ initialMenuOpen: true });
    expect(html).toContain('aria-expanded="true"');
    const pos = ["이 종류 덜 보기", "이 종류 더 보기", "이 카드 그만 보기", WHY_LABEL].map((s) => html.indexOf(s));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(html).toContain('href="/spotlight?from=%2F#c-surge"');
  });
});
