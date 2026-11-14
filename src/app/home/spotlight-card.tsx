"use client";

/**
 * 스포트라이트 카드 한 장(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 3~9) — 표시와 조작 버튼만.
 * 회전·노출 기록·덱 교체는 SpotlightStage가 갖고, 이 부품은 받은 카드 한 장과 콜백을 그린다(정적 렌더 테스트 경계).
 *
 * DOM 순서 = 탭 순서: 조작 버튼(이전 → 다음 → ⋯)이 **맨 앞**이다(R19) — 키보드로 카드에 들어오는 순간 포커스 멈춤이 서고
 * 회전 제어가 가장 먼저 닿는다(W3C APG Carousel). 멈춤/재생 버튼과 진행 막대는 없다(사용자 판단 — hover·포커스로
 * 멈추고, 시간 막대는 재촉한다 — WCAG 2.2.2의 멈춤 수단 요건은 충족하지 않는다, 1인용 도구라 수용). 보이는 자리는 메타 줄 오른쪽(절대 위치)이고, 그 대가로 메타 줄은
 * 버튼 수만큼 오른쪽을 비운다. 내용 순서는 머리말 → 대상 → 변화 값 → 메타(정보 낱말이 먼저 — NN/g First 2 Words).
 *
 *   막대   왼쪽 3px = 대상의 주 앵커 색(앵커 없음·잔여면 RESIDUAL_HUE — R37) — 지도·레일·목록과 같은 색이라 뜻을 빌려 온다.
 *   대상   17px 600, 최대 2줄. 이 링크의 ::after가 카드 전체를 덮는다(카드 = 한 클릭 대상, 안에 별도 CTA 없음).
 *   변화 값 figure(변화 네 갈래): 23px 600 tabular-nums 한 줄 — 카드에서 가장 크다. "이전 → 이후" + 부호 있는 증감(색 --ok/--err).
 *          prose: 본문 13px 최대 2줄 clamp(짧은 문장 — 지금 내는 종류는 없지만 모양은 남긴다).
 *          markdown(읽을 거리 — 10-07 2차): payload가 md 원문이라 note-view와 같은 react-markdown(gfm·math·katex)으로 그린다. 남은 높이를
 *          다 쓰고(flex 1) 넘치면 아래 끝을 --surface로 흐리게(gradient 한 줄 높이) + 메타 줄 왼쪽에 "이어 읽기 →"(목적지 = 대상 링크와 같다 —
 *          클라에서 scrollHeight > clientHeight로 판정, 서버 렌더에는 없다). 제목(#)은 빼고(절 안 제목은 대상과 겹친다), 링크는 글로만
 *          (클릭은 카드 덮개), 표는 FS_BADGE로 줄여 가로 스크롤 없이.
 *          quote(남들은 어떻게 쓰나): 왼쪽 BAR_W 막대(--muted) + GAP.inner 패딩, 글 FS[1]·400·5줄 clamp, 아래 서명 줄 FS[0]·--muted(attribution).
 *          그 아래 GAP.inner 띄우고 보조 문맥(card.context — 우리 논문 리드 요약 첫 문단 평문, 10-07): 머리말 "이 논문은 —"(FS_BADGE·자간 0.8,
 *          머리말 규격) 한 줄 + 문단 FS[0]·--muted·PROSE_LINE_H — 인용(FS[1]·--text)보다 작고 흐리게(인용이 주, 요약은 보조 — 주객 전도 금지).
 *          남은 높이를 쓰고 넘치면 markdown과 **같은 래퍼**(BodyBox)의 흐림 + "이어 읽기 →"를 탄다. 요약이 없으면(빈 문자열) 자리를 비운다.
 *   메타   ● 앵커 이름 · 근거 조각. 빈 조각은 자리를 비운다(구분점만 남기지 않는다 — R40), "잔여" 낱말은 띄우지 않는다(R37).
 *   번호   화면에 없다(aria-label만) — 덱이 추첨이라 "3 / 8"은 거짓이 된다.
 *   간격   카드 안은 GAP.inner 한 값(R18). 상자는 SPOTLIGHT_H(352 — 2줄 대상 + md 본문 10줄이 들어가는 높이, 근거는 home-scale)이고
 *          그래도 넘치면 내용 영역이 자른다.
 *   끌기   마우스·터치로 가로 SWIPE_MIN_PX 이상 끌면 넘긴다(왼쪽 = 다음 · 오른쪽 = 이전, 판정은 rotation.swipeStep). 카드가 따라
 *          움직이는 효과·점 표시기는 없다(사용자 결정) — 페이드 전환은 go()가 한다. 세로는 페이지 스크롤(touch-action: pan-y).
 *   말풍선 툴팁은 설명하는 요소에 붙이고 카드 밖으로 나가지 않는다(10-07 — 카드 전체 hover로 카드 아래에 뜨던 패널은 아래 목록을
 *          가려 은퇴, NN/g 툴팁 가이드). 둘 다 role=tooltip(APG Tooltip — 그 요소의 aria-describedby), 메뉴와 같은 틀(tipFrame), 폭은
 *          내용만큼·최대 카드 안, z 2(메뉴 3 아래). 마우스가 TOOLTIP_DELAY_MS 머물거나 키보드 포커스(:focus-visible)가 닿으면 열리고
 *          떠나면·포커스가 나가면·Esc(메뉴가 열려 있으면 메뉴 먼저)면 닫힌다. 터치 포인터에는 뜨지 않는다(⋯ "왜 이 카드인가"가 그 역할).
 *          메뉴가 열린 동안은 닫힌다(겹치지 않게). 열림 판정은 rotation.anchorTipOpen 한 벌을 두 요소가 나눠 쓴다.
 *            · 종류 이름(머리말 span, tabIndex 0 — 조작 버튼 뒤·대상 링크 앞) → 바로 아래(머리말 줄 기준 top 100% + GAP.inner, left 0 —
 *              최대 폭 = 줄 폭은 absolute의 shrink-to-fit이 보장): 종류 설명(KIND_META.describe). 덮개(z 1) 위에 서야 마우스가 닿으므로 flex 아이템 z 2
 *              (flex 아이템은 position 없이도 z-index가 산다 — 그래서 말풍선의 containing block은 span이 아니라 머리말 줄이고
 *              span의 overflow hidden에 잘리지 않는다). 클릭은 대상 링크로 넘긴다(카드 = 한 클릭 대상 — 죽은 자리를 만들지 않는다).
 *              aria-live 영역(내용 덩어리) 안이라 aria-live="off"로 삽입을 읽지 않게 한다 — 설명은 aria-describedby가 읽는다.
 *            · ⋯ 버튼 → 버튼 위쪽(section 기준 right 패딩, bottom 패딩 + CTRL + GAP.inner — 메뉴와 같은 자리, maxWidth = 카드 안 폭):
 *              점수 한 줄(/spotlight와 같은 factorLine). 버튼의 title="카드 메뉴"는 그대로.
 *          대상 제목 전문은 링크의 브라우저 기본 title이 이미 맡는다(패널에서 뺐다).
 */
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
// md 본문 렌더 — 정리 노트(papers/[id]/note-view)와 같은 플러그인 조합(gfm 표·math·KaTeX, CSS는 layout 전역). 새 라이브러리 없음.
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { CardView } from "@/spotlight/types";
import { KIND_META } from "@/spotlight/kinds";
import { factorLine } from "@/spotlight/factor-text";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar } from "@/app/anchor-star";
import { withFrom } from "@/app/nav-back";
import {
  BAR_W, CTRL, DOT_D, FS, FS_BADGE, GAP, PROSE_LINE_H, RADIUS, SPOTLIGHT_H, TAG_RADIUS,
} from "./home-scale";
import {
  DRAG_ARMED_OPACITY, DRAG_RETURN_MS, FADE_IN_MS, FADE_OUT_MS, SWIPE_MIN_PX, TOOLTIP_DELAY_MS, cardHref, dragArmed, dragOffset, swipeStep,
  timeLabel, toneColor, anchorTipOpen,
  type MenuAction, type FeedbackNote,
} from "./spotlight-rotation";

/** ⋯ 메뉴(스펙 §5 끝) — 조절 셋은 POST /api/spotlight/feedback, 넷째는 점수 내역 페이지로 가는 링크. */
const FEEDBACK_ITEMS: { action: MenuAction; label: string }[] = [
  { action: "less", label: "이 종류 덜 보기" },
  { action: "more", label: "이 종류 더 보기" },
  { action: "dismiss", label: "이 카드 그만 보기" },
];
export const WHY_LABEL = "왜 이 카드인가";

export type SpotlightCardProps = {
  card: CardView;
  /** 덱 안 위치(0부터)와 덱 크기 — aria-label에만 싣는다. total ≤ 1이면 회전 조작이 없다. */
  index: number;
  total: number;
  /** 상대 시각의 기준(ms). null = 마운트 전 — 시각 칸을 비운다(하이드레이션 불일치 방지). */
  now: number | null;
  /** 자동 전환 중 "off" · 자동이 없는 환경이거나 키보드 포커스가 있으면 "polite"(APG Carousel — liveMode). */
  live: "off" | "polite";
  fade: "in" | "out";
  /** 조절 결과 한 줄(feedbackNote) — 있으면 메타 줄 자리에 앵커·근거 대신 보인다. */
  note?: FeedbackNote | null;
  onPrev: () => void;
  onNext: () => void;
  /** 대상 링크 클릭(이동은 막지 않는다 — 기록만). */
  onOpen: (cardId: string) => void;
  onFeedback: (cardId: string, action: MenuAction) => void;
  onHoverChange?: (on: boolean) => void;
  onFocusVisibleChange?: (on: boolean) => void;
  /** ⋯ 메뉴가 열리고 닫힐 때 — 무대가 열린 동안 회전을 세운다(카드가 바뀌어 메뉴가 갑자기 닫히지 않게). */
  onMenuOpenChange?: (open: boolean) => void;
  /** 메뉴 초기 펼침 — 정적 렌더 테스트가 펼친 마크업을 보기 위한 이음새(TriageChip initialOpen과 같은 관례). */
  initialMenuOpen?: boolean;
  /** 줄인 움직임 설정(무대의 matchMedia) — 참이면 끌릴 때 내용이 따라오지 않는다(넘기기 자체는 된다). */
  reducedMotion?: boolean;
  /** 말풍선 초기 열림(그 요소에 마우스가 머문 것으로 시작) — 같은 관례의 이음새. "kind" = 종류 이름 아래 · "score" = ⋯ 버튼 위. */
  initialTipOpen?: TipAnchor;
};

/** 말풍선이 붙는 요소 — 종류 이름(머리말) · ⋯ 메뉴 버튼. */
export type TipAnchor = "kind" | "score";

const ctlStyle = {
  width: CTRL, height: CTRL, padding: 0, border: 0, background: "none", color: "var(--muted)",
  fontSize: FS[0], fontFamily: "inherit", cursor: "pointer", borderRadius: RADIUS,
  display: "inline-flex", alignItems: "center", justifyContent: "center",
} as const;
const menuItemStyle = {
  display: "block", textAlign: "left", padding: `${GAP.inner}px`, border: 0, background: "none",
  color: "var(--text)", fontSize: FS[0], fontFamily: "inherit", cursor: "pointer", borderRadius: RADIUS,
  textDecoration: "none", whiteSpace: "nowrap",
} as const;
const oneLine = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } as const;
/** 말풍선 틀(머리 주석 "말풍선") — 메뉴와 같은 틀(surface·border·RADIUS·GAP.inner 패딩), 글 FS[0]·400·--text, 메뉴(3) 아래 층(2).
 *  폭은 내용만큼(absolute의 shrink-to-fit), 최대 폭·자리는 붙는 요소마다 보탠다. 머리말 안(FS_BADGE·자간 0.8·nowrap·--muted)에
 *  들어가도 같은 글자가 되게 상속을 끊는다. */
const tipFrame = {
  position: "absolute", zIndex: 2, boxSizing: "border-box", margin: 0, padding: GAP.inner,
  background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS,
  fontSize: FS[0], fontWeight: 400, lineHeight: 1.3, letterSpacing: 0, color: "var(--text)",
  whiteSpace: "normal", overflowWrap: "anywhere", textAlign: "left",
} as const;
/** 종류 설명 말풍선 — containing block은 머리말 줄(position relative): 줄 바로 아래 GAP.inner 띄워, 왼쪽 끝 맞춤. 최대 폭 = 줄 폭(카드 안)은
 *  maxWidth 없이 성립한다 — left 0·right auto인 absolute의 shrink-to-fit 가용 폭이 containing block 폭이다(CSS2 §10.3.7). */
const kindTipStyle = { ...tipFrame, top: `calc(100% + ${GAP.inner}px)`, left: 0 } as const;
/** 점수 말풍선 — containing block은 section: 조작 묶음의 오른쪽 끝에 맞추고 ⋯ 버튼 위 GAP.inner(메뉴와 같은 자리), 최대 폭 = 패딩 안 폭. */
const scoreTipStyle = {
  ...tipFrame, right: GAP.inner * 2, bottom: GAP.inner * 2 + CTRL + GAP.inner, maxWidth: `calc(100% - ${GAP.inner * 4}px)`,
  fontVariantNumeric: "tabular-nums",
} as const;

/** 메타 줄 글자 — 앵커 이름 · 근거 조각 중 있는 것만(R37·R40). 둘 다 없으면 빈 문자열(글자 자리를 그리지 않는다). */
function metaText(card: CardView): string {
  return [card.anchor?.name ?? "", card.reason].filter((s) => s !== "").join(" · ");
}

/** "이어 읽기 →" — md 본문(또는 인용 카드의 보조 문맥)이 고정 높이를 넘칠 때 메타 줄 왼쪽에 서는 링크 글자(목적지 = 대상). 종류와 무관한 한 낱말(저자·개념 페이지도 목적지다). */
export const CONTINUE_LABEL = "이어 읽기 →";
/** 인용 카드 보조 문맥의 머리말 — "이 논문은 —" 뒤에 우리 논문 리드 요약 첫 문단이 온다(인용한 쪽이 아니라 인용된 우리 논문의 말임을 한 줄로). */
export const CONTEXT_LABEL = "이 논문은 —";

/**
 * 남은 높이를 다 쓰는 본문 상자 — markdown 본문과 인용 카드의 보조 문맥이 **같은 래퍼**를 쓴다(중복 구현 없음): flex 1 · overflow hidden ·
 * 글 FS[0]·400·PROSE_LINE_H, 넘치면(overflow — 클라 판정, 서버 렌더에는 없다) 아래 끝을 --surface gradient 한 줄 높이로 흐린다.
 * color만 다르다(본문 --text · 보조 문맥 --muted). boxRef는 넘침 측정의 대상(SpotlightCard의 bodyRef) — 한 카드에 이 상자는 하나다.
 */
function BodyBox({ boxRef, overflow, color, attr, children }: {
  boxRef: React.RefObject<HTMLDivElement | null>; overflow: boolean; color: "var(--text)" | "var(--muted)";
  attr: "data-spot-md" | "data-spot-context"; children: React.ReactNode;
}) {
  return (
    <div
      ref={boxRef}
      {...{ [attr]: "" }}
      style={{
        flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden", position: "relative",
        fontSize: FS[0], fontWeight: 400, lineHeight: PROSE_LINE_H, color, overflowWrap: "anywhere",
      }}
    >
      {children}
      {overflow && (
        <div
          aria-hidden
          data-spot-fade=""
          style={{
            position: "absolute", left: 0, right: 0, bottom: 0, height: FS[0] * PROSE_LINE_H, pointerEvents: "none",
            background: "linear-gradient(to bottom, transparent, var(--surface))",
          }}
        />
      )}
    </div>
  );
}

/** 카드 안 md의 요소 매핑 — note-view(.note-view CSS)의 넓은 스타일 대신 카드 폭·고정 높이에 맞춘 한 벌. 치수는 home-scale(R18).
 *  제목(h1~h6)은 그리지 않는다(절 안의 제목은 카드 대상과 겹친다) · 링크는 글로만(밑줄 없음 — 클릭은 카드 덮개 .spot-cover) · 표는 FS_BADGE로
 *  줄이고 폭 100%·고정 배치(가로 스크롤 없음 — 넘치는 칸 글자는 줄바꿈) · 그림·수평선은 없다 · 문단·목록·인용 사이는 GAP.inner. */
const none = () => null;
const mdBlock = { margin: `0 0 ${GAP.inner}px` } as const;
const MD_COMPONENTS: Components = {
  h1: none, h2: none, h3: none, h4: none, h5: none, h6: none, img: none, hr: none,
  a: ({ children }) => <span>{children}</span>,
  p: ({ children }) => <p style={mdBlock}>{children}</p>,
  ul: ({ children }) => <ul style={{ ...mdBlock, paddingLeft: GAP.inner * 2 }}>{children}</ul>,
  ol: ({ children }) => <ol style={{ ...mdBlock, paddingLeft: GAP.inner * 2 }}>{children}</ol>,
  li: ({ children }) => <li style={{ margin: 0 }}>{children}</li>,
  blockquote: ({ children }) => (
    <blockquote style={{ ...mdBlock, paddingLeft: GAP.inner, borderLeft: `${BAR_W}px solid var(--border)`, color: "var(--muted)" }}>{children}</blockquote>
  ),
  pre: ({ children }) => <pre style={{ ...mdBlock, fontSize: FS_BADGE, whiteSpace: "pre-wrap", overflow: "hidden" }}>{children}</pre>,
  // 폭 100%·고정 배치는 globals.css [data-spot-md] table(비율은 치수가 아니라 CSS 몫 — 인라인 style은 home-scale 상수만 쓴다).
  table: ({ children }) => <table style={{ ...mdBlock, fontSize: FS_BADGE, lineHeight: 1.3, borderCollapse: "collapse" }}>{children}</table>,
  th: ({ children }) => (
    <th style={{ padding: `0 ${GAP.inner}px 0 0`, borderBottom: "1px solid var(--border)", textAlign: "left", verticalAlign: "top", fontWeight: 600 }}>{children}</th>
  ),
  td: ({ children }) => (
    <td style={{ padding: `0 ${GAP.inner}px 0 0`, borderBottom: "1px solid var(--border)", textAlign: "left", verticalAlign: "top" }}>{children}</td>
  ),
};

export default function SpotlightCard(props: SpotlightCardProps) {
  const { card, index, total, now, live, fade, note = null } = props;
  const menuId = useId();
  // 메뉴는 "어느 카드의 메뉴인가"로 쥔다 — 카드가 바뀌면 저절로 닫힌다. 카드를 key로 다시 세우면 닫히긴 하지만
  // "다음 카드" 버튼에 있던 키보드 포커스까지 잃는다.
  const [menuFor, setMenuFor] = useState<string | null>(props.initialMenuOpen ? card.id : null);
  const menuOpen = menuFor === card.id;
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // 끌어서 넘기기(마우스·터치 — Pointer Events): 시작점을 쥐고 pointerup에서 swipeStep으로 판정한다. 끌기로 넘긴 뒤 이어지는
  // click(대상 링크의 ::after 덮개가 받는다)은 이동이 아니라 끌기의 꼬리다 — swipedRef로 막고 기록(onOpen)도 보내지 않는다.
  // 새 pointerdown이 플래그를 비운다(click이 오지 않은 끌기가 다음 진짜 클릭을 막지 않게).
  const dragRef = useRef<{ id: number; x: number; y: number; captured: boolean } | null>(null);
  const swipedRef = useRef(false);
  // 끌기가 확정된 동안(붙잡은 뒤 ~ pointerup/cancel) section에 data-dragging — globals.css가 그동안 글자 선택을 끈다
  // (마우스로 카드 글자 위를 끌면 넘기기와 함께 텍스트 선택이 일어난다).
  const [dragging, setDragging] = useState(false);
  // 끌리는 동안의 이동량(시작점 기준) — 내용이 조금 따라오고(dragOffset), 문턱을 넘으면 투명도로 "놓으면 넘어간다"를 말한다(dragArmed).
  // 놓으면 null → 내용이 DRAG_RETURN_MS에 제자리로.
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  // 말풍선의 재료(열림 판정은 rotation.anchorTipOpen — 종류 이름·⋯ 버튼이 나눠 쓴다): 어느 요소에 마우스가 머물렀나(TOOLTIP_DELAY_MS
  // 타이머 — 한 번에 하나) · 어느 요소에 키보드 포커스(:focus-visible)가 있나 · 마지막 포인터가 터치인가 · Esc로 닫았나. 메뉴 열림은 위 menuOpen.
  const kindTipId = useId();
  const scoreTipId = useId();
  const [tipHover, setTipHover] = useState<TipAnchor | null>(props.initialTipOpen ?? null);
  const [tipFocus, setTipFocus] = useState<TipAnchor | null>(null);
  const [touch, setTouch] = useState(false);
  const [tipDismissed, setTipDismissed] = useState(false);
  const hoverTimerRef = useRef<number | undefined>(undefined);
  const tipOpenOf = (at: TipAnchor) =>
    anchorTipOpen({ hover: tipHover === at, focusVisible: tipFocus === at, touch, menuOpen, dismissed: tipDismissed });
  const kindTipOpen = tipOpenOf("kind");
  const scoreTipOpen = tipOpenOf("score");
  /** 마우스가 요소에 들어옴 — TOOLTIP_DELAY_MS 뒤 그 요소의 말풍선. 다른 요소의 타이머는 버린다(한 번에 하나). */
  const armTip = (at: TipAnchor) => {
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => setTipHover(at), TOOLTIP_DELAY_MS);
  };
  /** 마우스가 요소를 떠남 — 타이머·열림·Esc 닫힘을 비운다. */
  const disarmTip = () => {
    window.clearTimeout(hoverTimerRef.current);
    setTipHover(null);
    setTipDismissed(false);
  };
  /** 키보드 포커스(:focus-visible만 — 마우스 클릭으로 남은 포커스에는 뜨지 않는다)가 요소에 닿음·떠남. */
  const focusTip = (at: TipAnchor, e: React.FocusEvent<HTMLElement>) => {
    if (e.currentTarget.matches(":focus-visible")) setTipFocus(at);
  };
  const blurTip = () => {
    setTipFocus(null);
    setTipDismissed(false);
  };
  // 대상 링크 — 종류 이름 span(덮개 위에 선다)의 클릭을 여기로 넘긴다(카드 = 한 클릭 대상).
  const coverRef = useRef<HTMLAnchorElement>(null);
  // 본문 상자(BodyBox — md 본문 또는 인용 카드의 보조 문맥)가 고정 높이를 넘치나 — 클라에서 잰다(scrollHeight > clientHeight). 서버 렌더는
  // 모른다(흐림·"이어 읽기" 없음). 상자가 없는 카드(figure·prose·보조 문맥 없는 quote)는 ref가 비어 거짓. 카드가 바뀌면 다시.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      setOverflow(false);
      return;
    }
    const measure = () => setOverflow(el.scrollHeight > el.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure); // 폭이 바뀌면 줄 수가 바뀐다(2단 ↔ 단일 열)
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, card.bodyStyle, card.payload, card.context]);
  const rotating = total > 1;
  const hue = card.anchor?.hue ?? RESIDUAL_HUE;
  const when = timeLabel(card, now);
  const meta = metaText(card);
  /** 메뉴를 닫고 포커스를 ⋯ 버튼으로 돌린다(APG Menu Button) — 고른 항목이 사라지며 포커스가 body로 떨어지면 키보드
   *  사용자는 카드 밖으로 밀려나고, 포커스 멈춤도 풀리지 않은 채 남는다(리뷰 I3). */
  const closeMenu = () => {
    setMenuFor(null);
    menuBtnRef.current?.focus();
  };
  const pick = (action: MenuAction) => {
    closeMenu();
    props.onFeedback(card.id, action);
  };

  /** 끌기 시작 — 버튼(‹ › ⋯)·메뉴 위에서 시작한 포인터는 끌기로 세지 않는다(누름이 곧 조작이다). 1장이면 끌기 없음. */
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    swipedRef.current = false;
    dragRef.current = null;
    if (!rotating || !e.isPrimary || (e.target as HTMLElement).closest("button, [data-spot-menu]")) return;
    dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, captured: false };
  };
  /** 가로로 SWIPE_MIN_PX만큼 움직인 뒤에야 포인터를 카드에 붙잡는다(setPointerCapture — 카드 밖에서 놓아도 pointerup이 온다).
   *  pointerdown에서 바로 붙잡지 않는 이유: 붙잡은 뒤의 click은 붙잡은 요소(카드)로 가서 대상 링크의 click이 아예 오지 않는다 —
   *  끌지 않은 보통 클릭의 이동이 사라진다. 끌기가 확정된 뒤라면 그 click이 사라져도 좋다(어차피 막을 click이다). */
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    setDrag({ dx: e.clientX - d.x, dy: e.clientY - d.y });
    if (d.captured || Math.abs(e.clientX - d.x) < SWIPE_MIN_PX) return;
    d.captured = true;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 붙잡지 못해도(구형·합성 이벤트) 카드 안에서 놓는 끌기는 판정된다
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    setDrag(null);
    if (!d || d.id !== e.pointerId) return;
    const step = swipeStep(e.clientX - d.x, e.clientY - d.y);
    if (step === null) return;
    swipedRef.current = true;
    if (step === 1) props.onNext();
    else props.onPrev();
  };

  // 말풍선 타이머 — 언마운트 때 버린다(카드가 바뀌어 사라진 부품이 상태를 세우지 않게).
  useEffect(() => () => window.clearTimeout(hoverTimerRef.current), []);

  // 열림 상태를 무대에 알린다(멈춤 조건). 언마운트 때도 닫힘으로 — 무대가 열린 채로 기억하지 않게.
  const onMenuOpenChange = props.onMenuOpenChange;
  useEffect(() => {
    onMenuOpenChange?.(menuOpen);
  }, [menuOpen, onMenuOpenChange]);
  useEffect(() => () => onMenuOpenChange?.(false), [onMenuOpenChange]);

  // 바깥 클릭으로 닫는다 — 포커스(blur)에 기대지 않는다: 마우스로 연 메뉴는 버튼에 포커스가 없을 수 있고(사파리),
  // 포커스를 받지 않는 곳(본문 글자)을 눌러도 닫혀야 한다. 바깥을 누른 것이므로 포커스는 옮기지 않는다.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (menuRef.current?.contains(t) || menuBtnRef.current?.contains(t))) return;
      setMenuFor(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menuOpen]);

  return (
    <section
      role="group"
      aria-roledescription="slide"
      aria-label={`카드 ${index + 1} / ${total}`}
      className="spot-card"
      onMouseEnter={() => props.onHoverChange?.(true)}
      onMouseLeave={() => props.onHoverChange?.(false)}
      // 터치는 pointerenter·pointerdown이 흉내 낸 mouseenter보다 먼저 온다 — 그 전에 touch를 세워 말풍선이 터치에 뜨지 않게.
      onPointerEnter={(e) => setTouch(e.pointerType === "touch")}
      onPointerDown={(e) => {
        setTouch(e.pointerType === "touch");
        onPointerDown(e);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        setDrag(null);
        dragRef.current = null;
        setDragging(false);
      }}
      data-dragging={dragging ? "" : undefined}
      // 포커스 멈춤은 키보드 포커스(:focus-visible)만 — 마우스로 ›를 누른 뒤 버튼에 남은 포커스가 회전을 붙잡지 않게. 말풍선도 같은 판정(focusTip).
      onFocus={(e) => props.onFocusVisibleChange?.(e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          props.onFocusVisibleChange?.(false);
          setMenuFor(null);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          // 메뉴가 열려 있으면 메뉴를 먼저(기존 규칙), 아니면 열린 말풍선을 닫는다(APG Tooltip — Esc로 닫힘).
          if (menuOpen) closeMenu();
          else if (kindTipOpen || scoreTipOpen) setTipDismissed(true);
          return;
        }
        // 좌우 화살표는 카드 안에 포커스가 있을 때만 산다(이 핸들러가 카드에 붙어 있으므로). 메뉴 안에서는 넘기지 않는다.
        if (!rotating || (e.target as HTMLElement).closest("[data-spot-menu]")) return;
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          props.onPrev();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          props.onNext();
        }
      }}
      style={{
        position: "relative", height: SPOTLIGHT_H, boxSizing: "border-box", padding: GAP.inner * 2, minWidth: 0,
        display: "flex", flexDirection: "column",
        background: "var(--surface)", borderWidth: 1, borderStyle: "solid", borderLeft: `${BAR_W}px solid ${anchorInks(hue).mid}`,
        borderRadius: `0 ${RADIUS}px ${RADIUS}px 0`,
        // 가로 끌기는 넘기기, 세로는 그대로 페이지 스크롤(브라우저가 세로 팬을 가져가고 가로만 포인터 이벤트로 온다).
        touchAction: "pan-y",
      }}
    >
      {/* 조작 — DOM 맨 앞(탭 순서 첫 번째), 보이는 자리는 메타 줄 오른쪽 끝. z-index가 대상 링크의 ::after 덮개(1)보다 위. */}
      <div style={{ position: "absolute", right: GAP.inner * 2, bottom: GAP.inner * 2, zIndex: 2, display: "flex" }}>
        {rotating && (
          <>
            <button type="button" className="spot-ctl" style={ctlStyle} onClick={props.onPrev} aria-label="이전 카드" title="이전 카드">
              ‹
            </button>
            <button type="button" className="spot-ctl" style={ctlStyle} onClick={props.onNext} aria-label="다음 카드" title="다음 카드">
              ›
            </button>
          </>
        )}
        {/* 펼침 버튼(aria-expanded) — 화살표 키 탐색을 만들지 않으므로 role="menu"를 쓰지 않는다(Tab으로 항목을 돈다). */}
        <button
          ref={menuBtnRef} type="button" className="spot-ctl" style={ctlStyle} aria-label="카드 메뉴" title="카드 메뉴"
          aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined}
          aria-describedby={scoreTipOpen ? scoreTipId : undefined}
          onClick={() => setMenuFor(menuOpen ? null : card.id)}
          onMouseEnter={() => armTip("score")}
          onMouseLeave={disarmTip}
          onFocus={(e) => focusTip("score", e)}
          onBlur={blurTip}
        >
          ⋯
        </button>
        {menuOpen && (
          <div
            id={menuId}
            ref={menuRef}
            data-spot-menu=""
            style={{
              position: "absolute", right: 0, bottom: CTRL + GAP.inner, zIndex: 3, display: "flex", flexDirection: "column",
              padding: GAP.inner, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS,
            }}
          >
            {FEEDBACK_ITEMS.map((m) => (
              <button key={m.action} type="button" className="spot-menu-item" style={menuItemStyle} onClick={() => pick(m.action)}>
                {m.label}
              </button>
            ))}
            <Link href={withFrom(`/spotlight#${card.id}`, "/")} className="spot-menu-item" style={menuItemStyle}>
              {WHY_LABEL}
            </Link>
          </div>
        )}
      </div>
      {/* 점수 말풍선(머리 주석 "말풍선") — ⋯ 버튼 위, 메뉴와 같은 자리·같은 틀. section의 자식이라 최대 폭이 카드 안 폭(조작 묶음 안에
          두면 84px이 상한이 된다). aria-live 영역 밖. 메뉴가 열려 있으면 닫혀 있다(anchorTipOpen). */}
      {scoreTipOpen && (
        <p id={scoreTipId} role="tooltip" data-spot-tip="score" style={scoreTipStyle}>
          {`${factorLine(card).base} · ${factorLine(card).live}`}
        </p>
      )}

      {/* 내용 — 페이드는 이 덩어리만(조작 버튼은 깜빡이지 않는다). 줄들은 줄어들지 않는다(flex-shrink 0) — 넘치면
          이 영역이 아래를 자른다(2줄 대상의 글자를 반 줄씩 깎지 않게). 높이 192의 근거는 home-scale SPOTLIGHT_H(R18). */}
      <div
        aria-live={live}
        style={{
          flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: GAP.inner, overflow: "hidden",
          // 끌리는 동안: 내용이 손가락을 조금 따라오고(transform — 틀·막대는 제자리), 문턱을 넘으면 살짝 투명해진다. 놓으면 제자리로.
          opacity: fade === "out" ? 0 : drag && dragArmed(drag.dx, drag.dy) ? DRAG_ARMED_OPACITY : 1,
          transform: `translateX(${drag ? dragOffset(drag.dx, drag.dy, props.reducedMotion === true) : 0}px)`,
          transition: drag
            ? `opacity ${FADE_IN_MS}ms linear`
            : `opacity ${fade === "out" ? FADE_OUT_MS : FADE_IN_MS}ms linear, transform ${DRAG_RETURN_MS}ms ease-out`,
        }}
      >
        {/* 머리말(요소 5) — 모양 = 갈래, 낱말 = 종류(라벨 없는 아이콘은 통하지 않는다). 자동화가 한 변경은 고정 표지.
            position relative = 종류 설명 말풍선의 containing block(줄 바로 아래 · 최대 폭 = 줄 폭). */}
        <div style={{ flexShrink: 0, position: "relative", display: "flex", alignItems: "center", gap: GAP.inner, minWidth: 0, color: "var(--muted)" }}>
          <span style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: GAP.inner, fontSize: FS_BADGE, letterSpacing: 0.8 }}>
            <span aria-hidden>{card.glyph}</span>
            {/* 종류 이름 = 종류 설명 말풍선의 요소(머리 주석 "말풍선"): 포커스 가능(조작 버튼 뒤·대상 링크 앞), 덮개 위(flex 아이템 z 2 —
                position 없음: 말풍선의 containing block을 머리말 줄로 두려고), 클릭은 대상 링크로. 말풍선은 이 span의 자식이라 마우스가
                말풍선 위로 내려가도 mouseleave가 오지 않는다. */}
            <span
              tabIndex={0}
              aria-describedby={kindTipOpen ? kindTipId : undefined}
              data-spot-kind=""
              onMouseEnter={() => armTip("kind")}
              onMouseLeave={disarmTip}
              onFocus={(e) => focusTip("kind", e)}
              onBlur={blurTip}
              onClick={() => coverRef.current?.click()}
              style={{ ...oneLine, zIndex: 2 }}
            >
              {card.kindLabel}
              {kindTipOpen && (
                <span id={kindTipId} role="tooltip" aria-live="off" data-spot-tip="kind" style={kindTipStyle}>
                  {KIND_META[card.kind].describe}
                </span>
              )}
            </span>
            {card.auto && (
              <span style={{ border: "1px solid var(--border)", borderRadius: TAG_RADIUS, padding: `0 ${GAP.inner}px` }}>자동</span>
            )}
          </span>
          {/* 시각도 머리말 규격(11px · 자간 0.8 — 요소 5), 줄바꿈 없음("23시간 전"이 두 줄로 접히지 않게). */}
          <span
            title={when.title}
            style={{
              flex: "0 0 auto", fontSize: FS_BADGE, letterSpacing: 0.8, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap",
            }}
          >
            {when.text}
          </span>
        </div>

        {/* 대상(요소 6) — 문구가 목적지를 말한다(정보 향기). draggable=false: 링크를 끌면 브라우저가 링크 끌어 놓기를 시작해
            pointercancel로 끌기가 끊긴다 — ::after 덮개가 카드 전체라 모든 끌기가 이 링크에서 시작한다. */}
        <Link
          ref={coverRef}
          href={cardHref(card.href)}
          className="spot-cover"
          title={card.subject}
          draggable={false}
          onClick={(e) => {
            // 끌기로 넘긴 직후의 click — 이동도 기록도 하지 않는다(머리 주석 swipedRef).
            if (swipedRef.current) {
              swipedRef.current = false;
              e.preventDefault();
              return;
            }
            props.onOpen(card.id);
          }}
          style={{
            flexShrink: 0, fontSize: FS[1], fontWeight: 600, lineHeight: 1.3, color: "var(--text)",
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
          }}
        >
          {card.subject}
        </Link>

        {/* 변화 값(요소 7) — figure: 큰 숫자는 비교 대상과 함께("이전 → 이후"), 23px 한 줄 · prose: 본문 글자(FS[0]) 최대 2줄 clamp ·
            markdown(읽을 거리): md 원문을 react-markdown으로, 남은 높이를 다 쓰고(flex 1) 넘치면 아래 끝 흐림(한 줄 높이 gradient — --surface) ·
            quote(남들은 어떻게 쓰나): 인용 블록 + 서명 줄. 종류별 분기 없이 CardView.bodyStyle만 본다. */}
        {card.bodyStyle === "markdown" && card.payload !== "" && (
          <BodyBox boxRef={bodyRef} overflow={overflow} color="var(--text)" attr="data-spot-md">
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={MD_COMPONENTS}>{card.payload}</ReactMarkdown>
          </BodyBox>
        )}
        {card.bodyStyle === "quote" && card.payload !== "" && (
          <>
            <figure style={{ flexShrink: 0, margin: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: GAP.inner }}>
              <blockquote
                style={{
                  margin: 0, paddingLeft: GAP.inner, borderLeft: `${BAR_W}px solid var(--muted)`,
                  fontSize: FS[1], fontWeight: 400, lineHeight: 1.3, color: "var(--text)",
                  display: "-webkit-box", WebkitLineClamp: 5, WebkitBoxOrient: "vertical", overflow: "hidden", minWidth: 0,
                }}
              >
                {card.payload}
              </blockquote>
              {card.attribution !== "" && (
                <figcaption style={{ ...oneLine, fontSize: FS[0], color: "var(--muted)", paddingLeft: GAP.inner + BAR_W }}>{card.attribution}</figcaption>
              )}
            </figure>
            {/* 보조 문맥(머리 주석 quote) — 인용 **뒤**, 작고 흐리게(--muted·FS[0]): 인용이 주다. 바깥 flex 열의 gap이 서명 줄과 GAP.inner를 띄운다.
                머리말은 요소 5 규격(FS_BADGE·자간 0.8) 한 줄, 문단은 여백 없는 p(BodyBox의 글 크기·행간을 그대로 받는다). */}
            {card.context !== "" && (
              <BodyBox boxRef={bodyRef} overflow={overflow} color="var(--muted)" attr="data-spot-context">
                <div style={{ ...oneLine, fontSize: FS_BADGE, letterSpacing: 0.8 }}>{CONTEXT_LABEL}</div>
                <p style={{ margin: 0 }}>{card.context}</p>
              </BodyBox>
            )}
          </>
        )}
        {(card.bodyStyle === "figure" || card.bodyStyle === "prose") && (card.payload !== "" || card.delta) && (
          <p
            style={card.bodyStyle === "prose"
              ? {
                flexShrink: 0, margin: 0, fontSize: FS[0], fontWeight: 400, lineHeight: 1.3, color: "var(--text)",
                display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", minWidth: 0,
              }
              : {
                flexShrink: 0, margin: 0, fontSize: FS[2], fontWeight: 600, lineHeight: 1.2, color: "var(--text)",
                fontVariantNumeric: "tabular-nums", ...oneLine,
              }}
          >
            {card.payload}
            {card.delta && <span style={{ color: toneColor(card.delta.tone) }}>{` ${card.delta.text}`}</span>}
          </p>
        )}

        {/* 메타 줄(요소 8) — 막대의 색을 이름으로 다시 말하고, 근거 조각이 "왜 눈여겨볼 만한가"에 답한다.
            조작 버튼과 같은 줄이라 높이를 버튼에 맞추고 오른쪽을 버튼 묶음 폭 + GAP.inner만큼 비운다(말줄임표가 버튼에 붙지
            않게). 글자가 없어도 줄은 남는다(버튼 자리).
            조절 결과(note)는 이 자리에 몇 초 — 결과 칸(role=status)은 늘 두고 글자만 채운다(나중에 생긴 live 영역은 보조기기가
            놓친다). 그동안 앵커·근거는 비킨다.
            md 본문이 넘치면(overflow — 클라 판정) 맨 왼쪽에 "이어 읽기 →"(목적지 = 대상 링크) — 덮개(z 1) 위에 서야 눌린다(z 2). */}
        <div
          style={{
            flexShrink: 0, marginTop: "auto", minHeight: CTRL, display: "flex", alignItems: "center", gap: GAP.inner,
            fontSize: FS[0], color: "var(--muted)", minWidth: 0, paddingRight: CTRL * (rotating ? 3 : 1) + GAP.inner,
          }}
        >
          {!note && overflow && (
            <Link
              href={cardHref(card.href)}
              data-spot-continue=""
              draggable={false}
              onClick={() => props.onOpen(card.id)}
              style={{ position: "relative", zIndex: 2, flex: "0 0 auto", color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap" }}
            >
              {CONTINUE_LABEL}
            </Link>
          )}
          {!note && card.anchor && (
            <AnchorStar hue={card.anchor.hue} size={DOT_D} />
          )}
          {!note && meta !== "" && <span style={oneLine}>{meta}</span>}
          <span role="status" style={note ? { ...oneLine, color: note.tone === "err" ? "var(--err)" : "var(--muted)" } : undefined}>
            {note?.text ?? ""}
          </span>
        </div>
      </div>
    </section>
  );
}
