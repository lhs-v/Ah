/**
 * 스포트라이트 회전의 순수 규칙(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §4) — 시계·DOM·저장소·네트워크를 모른다.
 *
 * spotlight-stage.tsx("use client")는 이 함수들을 **배선만** 한다: 장당 시간 타이머·visibilitychange·matchMedia·
 * localStorage·API 호출은 거기 있고, "다음은 몇 번째인가 · 지금 멈춰야 하나 · 이 카드를 노출로 셀까 · 숨긴 카드를 빼면
 * 어디를 가리키나"는 여기 있다. 타이머 동작을 렌더 없이 테스트하려고 뗐다(tests/home/spotlight-rotation.test.ts).
 * 카드·목록이 같이 쓰는 작은 표기 규칙(링크·증감 색·시각)도 두 벌이 되지 않게 여기 둔다. 카드의 끌기 판정(swipeStep)·요소별
 * 말풍선 열림 판정(anchorTipOpen)도 여기(순수).
 *
 * 노출 문턱(2초)은 kinds.SEEN_MIN_MS, po:nolog 판정은 app/no-log.ts 한 벌이다(R6·R7 — 방문 비콘과 같은 값·같은 키).
 * import는 순수 모듈(nav-back·format-time — 그리고 kinds·API 조절의 형)뿐 — "use client" 번들 규율(tests/home/home-structure.test.ts).
 * /spotlight 표(spotlight-table)도 시각 판정을 여기서 가져간다(홈 목록과 같은 카드를 같은 시각으로 — 한 벌).
 */
import { withFrom } from "@/app/nav-back";
import { fmtRecent } from "@/app/format-time";
import type { FeedbackAction } from "@/app/api/spotlight/shared";
import type { Family } from "@/spotlight/kinds";

/** 전환 페이드(스펙 §4 "전환" — 들어올 때 150ms · 나갈 때 75ms, Material fade). 밀리는 움직임은 없다. */
export const FADE_IN_MS = 150;
export const FADE_OUT_MS = 75;

/** ⋯ 메뉴의 조절 셋 — POST /api/spotlight/feedback의 action(정의는 API의 FeedbackAction 한 벌, 형만 import — 번들에서
 *  지워진다) 중 카드에서 보내는 것. restore(숨긴 카드 복구)는 /spotlight 페이지 몫이다. */
export type MenuAction = Exclude<FeedbackAction, "restore">;

/** 노출로 칠 만큼 보이는 비율 — 카드 면적의 절반 이상이 뷰포트 안(IAB/MRC 노출 기준 "픽셀 50% · 1초"를 2초 문턱과 함께).
 *  단일 열에서 스포트라이트는 접힌 아래라, 보이지 않는 동안 2초를 세면 안 본 카드가 본 카드로 할인된다. */
export const SEEN_VISIBLE_RATIO = 0.5;

/** 조절 결과 문구가 메타 줄 자리에 머무는 시간 — 한 줄을 읽을 만큼(노출 문턱 2초보다 길게). 덜 보기는 이 뒤에 다음 카드로. */
export const FEEDBACK_NOTE_MS = 3000;

/** 끌어서 넘기기로 치는 최소 가로 이동(px) — 손가락 흔들림·클릭의 미세 이동(수 px)보다 크고, 카드 폭(2단에서 ≈600)의 1/8 이하라
 *  짧게 쓸어도 넘어간다. 카드 틀은 제자리이고 내용만 조금 따라온다(dragOffset) — 이동이 아니라 넘기기 명령이다. */
export const SWIPE_MIN_PX = 40;

/** 끌기의 뜻 — 왼쪽으로 끌면 다음(1), 오른쪽이면 이전(-1), 아니면 null. 가로 이동이 SWIPE_MIN_PX 이상이고 가로가 세로보다 커야
 *  한다(세로 스크롤 제스처를 넘기기로 읽지 않게 — section의 touch-action: pan-y와 짝). 줄인 움직임과 무관하다. */
export function swipeStep(dx: number, dy: number): 1 | -1 | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy)) return null;
  return dx < 0 ? 1 : -1;
}

/** 끌리는 동안 카드 **내용**이 손가락을 따라오는 거리(px) — 끈 거리의 DRAG_FOLLOW_RATIO만, DRAG_FOLLOW_MAX_PX에서 멈춘다(저항감 —
 *  iOS·Material 캐러셀의 고무줄 관례. 카드 틀·왼쪽 막대는 제자리라 레이아웃이 흔들리지 않는다). 세로가 더 큰 움직임(스크롤)과
 *  줄인 움직임 설정에서는 0 — 전환 자체는 페이드 하나(사용자 결정 — 옆으로 날아가는 슬라이드는 없다). */
export const DRAG_FOLLOW_RATIO = 1 / 3;
export const DRAG_FOLLOW_MAX_PX = 24;
/** 문턱 못 미쳐 놓았을 때 내용이 제자리로 돌아오는 시간 — 들어오는 페이드(FADE_IN_MS)와 같은 길이. */
export const DRAG_RETURN_MS = FADE_IN_MS;
/** 문턱(SWIPE_MIN_PX)을 넘은 동안 내용의 투명도 — "놓으면 넘어간다"는 신호(내려가는 페이드의 중간쯤). */
export const DRAG_ARMED_OPACITY = 0.7;
export function dragOffset(dx: number, dy: number, reducedMotion: boolean = false): number {
  if (reducedMotion || !Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) <= Math.abs(dy)) return 0;
  const raw = dx * DRAG_FOLLOW_RATIO;
  return Math.max(-DRAG_FOLLOW_MAX_PX, Math.min(DRAG_FOLLOW_MAX_PX, raw));
}
/** 놓으면 넘어갈 만큼 끌었나 — swipeStep과 같은 판정(문턱·가로 우세). */
export function dragArmed(dx: number, dy: number): boolean {
  return swipeStep(dx, dy) !== null;
}
/** 조절 결과 한 줄 — 새 색 없이 확인은 --muted, 실패는 --err. */
export type FeedbackNote = { text: string; tone: "muted" | "err" };

/** 조절 결과 문구(리뷰 M10). 그만 보기의 성공은 카드가 사라지는 것 자체가 결과라 문구가 없다.
 *  실패는 셋 다 한 문장 — 무엇을 눌렀는지는 사람이 방금 했으니 알고, 필요한 것은 "저장되지 않았다"는 사실이다. */
export function feedbackNote(action: MenuAction, ok: boolean): FeedbackNote | null {
  if (!ok) return { text: "조절을 저장하지 못했습니다", tone: "err" };
  if (action === "more") return { text: "이 종류를 더 자주 보여 줍니다", tone: "muted" };
  if (action === "less") return { text: "이 종류를 덜 보여 줍니다", tone: "muted" };
  return null;
}

/** 한 칸 앞/뒤. 앞으로 가다 마지막 장을 넘으면 첫 장 + wrapped(= 덱을 다 보여 줬다 → 다음 덱 차례).
 *  뒤로 도는 것은 덱 끝이 아니다. 1장 이하는 회전이 없다(스펙 §4). */
export function stepIndex(index: number, delta: 1 | -1, size: number): { index: number; wrapped: boolean } {
  if (size <= 1) return { index: 0, wrapped: false };
  const raw = index + delta;
  return { index: ((raw % size) + size) % size, wrapped: delta === 1 && raw >= size };
}

/** 페이드 중 대기하는 넘기기 목표 — 무대가 ref로 쥔다. wrapped = 이 목표까지 가며 덱 끝을 넘었다(다음 덱 차례). */
export type PendingStep = { index: number; wrapped: boolean };

/** 페이드(FADE_OUT_MS) 안에 이어 누른 넘기기 — 대기 중인 목표에서 이어서 한 칸(리뷰 M7: 지금 자리에서 다시 세면 연속
 *  "다음"이 한 칸만 넘어가고, 화살표 키를 길게 눌러도 제자리다). 덱 끝을 넘었다가 뒤로 되돌아오면 wrapped를 푼다. */
export function chainStep(pending: PendingStep | null, at: number, delta: 1 | -1, size: number): PendingStep {
  const from = pending ?? { index: at, wrapped: false };
  const s = stepIndex(from.index, delta, size);
  const back = delta === -1 && from.wrapped && from.index === 0;
  return { index: s.index, wrapped: back ? false : from.wrapped || s.wrapped };
}

/** 말풍선이 뜨기까지 마우스가 그 요소 위에 머물 시간 — NN/g 툴팁 가이드: 즉시 뜨면 지나가는 마우스에도 뜬다. 키보드 포커스는
 *  기다리지 않는다(포커스는 지나가는 것이 아니라 머무는 것이다). */
export const TOOLTIP_DELAY_MS = 400;

/** 말풍선 하나의 재료 — 카드의 두 말풍선(종류 이름 아래의 종류 설명 · ⋯ 버튼 위의 점수 줄)이 같은 모양의 상태를 각자 채운다. */
export type AnchorTipState = {
  /** 마우스가 TOOLTIP_DELAY_MS 동안 **그 요소** 위에 머물렀다. */
  hover: boolean;
  /** 키보드 포커스(:focus-visible)가 그 요소에 있다. */
  focusVisible: boolean;
  /** 마지막 포인터가 터치다 — 터치에는 호버가 없고 ⋯ 메뉴 "왜 이 카드인가"가 그 역할이라 띄우지 않는다. */
  touch: boolean;
  /** ⋯ 메뉴가 열려 있다 — 말풍선과 메뉴가 겹치지 않게 닫는다(두 말풍선 다 — 판정은 한 벌). */
  menuOpen: boolean;
  /** Esc로 닫았다(마우스가 그 요소를 떠나거나 포커스가 나가면 풀린다). */
  dismissed: boolean;
};

/** 요소에 붙은 말풍선(role=tooltip, 카드 안)을 보일까 — 머문 마우스 또는 키보드 포커스 중 하나, 그리고 터치가 아니고 · 메뉴가 닫혀 있고 ·
 *  Esc로 닫지 않았을 때. 종류 이름·⋯ 버튼이 이 한 판정을 나눠 쓴다(10-07 — 카드 전체 hover로 카드 **아래**에 뜨던 패널은 은퇴:
 *  아래 목록을 가렸다. 툴팁은 설명하는 요소에 붙인다 — NN/g). 줄인 움직임과 무관하다. 말풍선이 뜬 동안 회전은 어차피 hover·포커스로
 *  서 있다(isPaused) — 새 멈춤 조건을 더하지 않는다. */
export function anchorTipOpen(s: AnchorTipState): boolean {
  return (s.hover || s.focusVisible) && !s.touch && !s.menuOpen && !s.dismissed;
}

export type PauseState = {
  auto: boolean; hover: boolean; focusVisible: boolean; hidden: boolean; fading: boolean; menuOpen: boolean;
  /** 카드가 뷰포트 안에 보이나(SEEN_VISIBLE_RATIO) — 화면 밖에서는 넘어가지 않는다. */
  inView: boolean;
};

/** 멈춤 조건(스펙 §4 "멈춤") — 자동 전환 없음(autoRotates) · 마우스 올림 · 키보드 포커스(:focus-visible만 — 마우스로 누른
 *  버튼에 남은 포커스가 회전을 붙잡지 않게) · 탭 숨김 · 페이드 중 · ⋯ 메뉴 열림(열린 채 카드가 바뀌면 메뉴가 갑자기 닫힌다 —
 *  마우스가 메뉴 밖으로 나가도 열려 있는 동안은 선다) · 카드가 화면 밖(inView — 안 보는 카드를 넘기지 않는다). 하나라도 참이면
 *  시계가 선다(벗어나면 그 자리에서 이어서).
 *  멈춤 버튼과 진행 막대는 사용자 결정으로 뺐다 — hover·키보드 포커스·화면 밖일 때 멈추지만 WCAG 2.2.2의 멈춤 수단 요건은
 *  충족하지 않는다(1인용 도구라 수용). */
export function isPaused(s: PauseState): boolean {
  return !s.auto || s.hover || s.focusVisible || s.hidden || s.fading || s.menuOpen || !s.inView;
}

/** 자동 전환이 도는가 — **환경이 허용하는가** 한 가지다(사람이 켜고 끄는 상태가 없다: 수동으로 넘겨도 자동은 유지되고
 *  그 카드의 장당 시간을 처음부터 다시 센다). 줄인 움직임 설정 · 단일 열(TWO_COL_MIN_W 미만) · 1장 이하면 자동 전환 없이
 *  수동 넘기기만(NN/g auto-forwarding). 단일 열에서 카드는 읽기·판단 대기 아래에 있어 돌아도 보는 사람이 없다. */
export function autoRotates(env: { reducedMotion: boolean; twoColumn: boolean; deckSize: number }): boolean {
  return !env.reducedMotion && env.twoColumn && env.deckSize > 1;
}

/** 자동 전환이 돌고 키보드 포커스가 없으면 읽어 주지 않고(off), 자동이 없는 환경이거나 키보드 포커스가 카드 안에 있으면
 *  바뀐 카드를 읽어 준다(polite) — W3C APG Carousel. 마우스 올림·페이드 같은 잠깐의 멈춤은 기준이 아니다(그것까지 따르면
 *  aria-live가 hover·전환마다 깜빡인다 — 리뷰 M8). */
export function liveMode(s: { auto: boolean; focusVisible: boolean }): "off" | "polite" {
  return s.auto && !s.focusVisible ? "off" : "polite";
}

/** 한 방문에 같은 카드는 한 번만 노출로 센다(스펙 §4) — 처음이면 집합에 넣고 true. 집합은 무대가 방문 동안 쥔다. */
export function takeUnseen(sent: Set<string>, id: string): boolean {
  if (sent.has(id)) return false;
  sent.add(id);
  return true;
}

/**
 * 노출 문턱(kinds.SEEN_MIN_MS)을 넘긴 카드에서 할 일 — log = 노출 기록을 보낼까(한 방문에 카드당 한 번 · po:nolog 창은 안 보냄),
 * prefetch = 다음 덱을 받을까(마지막 장 · 아직 안 받음 · 2장 이상). 둘 다 카드가 화면에 보일 때만(inView — SEEN_VISIBLE_RATIO):
 * 보이지 않는 카드는 본 것이 아니고, 아무도 보지 않는 무대는 다음 덱도 필요 없다(기록 뒤에 받는 순서도 그대로 지켜진다).
 * 다음 덱은 **그 장의 노출 기록 뒤에** 받는다(리뷰 I1): 마지막 장에 들어서자마자 받으면 서버가 그 장을 "안 본 카드"로 채점해
 * 다음 덱의 첫 장으로 다시 준다 — 같은 카드가 연달아 뜬다. 기록을 안 보내는 창도 같은 문턱만큼 기다린다(동작을 한 벌로).
 */
export function seenPlan(s: {
  cardId: string; sent: ReadonlySet<string>; noLog: boolean; index: number; size: number; hasNext: boolean; inView: boolean;
}): { log: boolean; prefetch: boolean } {
  return {
    log: s.inView && !s.noLog && !s.sent.has(s.cardId),
    prefetch: s.inView && s.size > 1 && s.index === s.size - 1 && !s.hasNext,
  };
}

/**
 * 덱 끝에서 갈아 끼울 덱 — 받아 둔 덱이 없거나(요청 실패) 비었으면 지금 덱을 다시 돈다(스펙 §4).
 *   · 이 방문에 그만 보기 한 카드(hidden)는 거른다(리뷰 I2 — 서버에 닫기가 닿기 전에 받아 둔 덱에 남아 있을 수 있다).
 *     거르고 비면 지금 덱.
 *   · 첫 장이 방금 본 카드(lastShownId)면 뒤로 돌린다(리뷰 I1 — 같은 카드가 연달아 뜨지 않게). 그 한 장뿐이면 그대로.
 * 지금 덱은 그만 보기 때 이미 걸러져 있다(dropCard).
 */
export function deckOnWrap<T extends { id: string }>(
  current: T[], fetched: T[] | null, opts: { lastShownId: string | null; hidden: ReadonlySet<string> },
): T[] {
  if (!fetched) return current;
  const next = fetched.filter((c) => !opts.hidden.has(c.id));
  if (next.length === 0) return current;
  if (next.length > 1 && next[0].id === opts.lastShownId) return [...next.slice(1), next[0]];
  return next;
}

/** "그만 보기"로 카드 한 장을 뺀 덱과 다음에 가리킬 자리. 지금 카드가 빠지면 같은 자리(= 다음 카드)를,
 *  앞 카드가 빠지면 한 칸 당겨 지금 카드를 그대로 가리킨다. 마지막 장이 빠지면 첫 장으로 돈다. */
export function dropCard<T extends { id: string }>(deck: T[], index: number, id: string): { deck: T[]; index: number } {
  const at = deck.findIndex((c) => c.id === id);
  if (at < 0) return { deck, index };
  const next = deck.filter((c) => c.id !== id);
  if (next.length === 0) return { deck: next, index: 0 };
  const shifted = at < index ? index - 1 : index;
  return { deck: next, index: shifted % next.length };
}

/** 그만 보기가 저장되지 못했을 때 그 카드를 되돌린 덱과 가리킬 자리 — 지금 자리(덱 끝을 넘으면 끝)에 끼워 그 카드를
 *  가리킨다(실패 문구를 그 카드의 메타 줄에 띄운다). 이미 있으면 덱은 그대로 두고 그 카드를 가리킨다. */
export function restoreCard<T extends { id: string }>(deck: T[], index: number, card: T): { deck: T[]; index: number } {
  const there = deck.findIndex((c) => c.id === card.id);
  if (there >= 0) return { deck, index: there };
  const at = Math.min(Math.max(0, index), deck.length);
  return { deck: [...deck.slice(0, at), card, ...deck.slice(at)], index: at };
}

/** 카드 자리가 빌 상태다 — 읽을 거리 덱이 0장(이 방문에 그만 보기로 다 빠졌을 때 무대가 이것으로 "다 빠짐"을 판정한다 — 서재 소식
 *  목록(변화 덱)은 따로라 남는다, 10-07 두 덱). page는 첫 렌더에서만 자리를 판정하므로 → 무대가 서버에 다시 그리게 한다(남은 읽을
 *  거리가 있으면 새 덱을 받고, 없으면 목록만 · 목록도 없으면 spotlight={null} → 읽기가 왼쪽 열로, R20). */
export function stageEmpty(deck: readonly unknown[]): boolean {
  return deck.length === 0;
}

/**
 * 그만 보기로 비운 무대가 받을 덱 — router.refresh() 뒤 서버가 새 덱을 주어도 무대는 같은 자리의 같은 부품이라 useState가 새
 * props를 무시한다. 지금 덱이 비었고 받은 덱(이 방문에 숨긴 카드를 거른 것)이 남으면 그 덱, 아니면 null(그대로 둔다).
 * 덱이 남아 있는 동안 들어온 props는 받지 않는다 — 회전 중인 덱을 서버 렌더가 갈아엎지 않게(덱 교체는 덱 끝의 몫).
 */
export function adoptServerDeck<T extends { id: string }>(local: readonly T[], incoming: readonly T[], hidden: ReadonlySet<string>): T[] | null {
  if (local.length > 0) return null;
  const next = incoming.filter((c) => !hidden.has(c.id));
  return next.length > 0 ? next : null;
}

/** 카드 목적지 — 내부 경로면 홈을 복귀처로 싣는다(nav-back 규약, 홈의 다른 링크와 같다). 바깥 주소는 그대로.
 *  CardView.href에는 ?from이 없다(R10) — 붙이는 것은 화면 몫이고, 이 함수가 그 한 벌이다. */
export function cardHref(href: string): string {
  return href.startsWith("/") ? withFrom(href, "/") : href;
}

/** 증감 색(요소 7) — 부호와 함께 쓴다(색만으로 전달 금지, WCAG 1.4.1). 새 색 없음. */
export function toneColor(tone: "up" | "down"): string {
  return tone === "up" ? "var(--ok)" : "var(--err)";
}

/** 시각을 보이는 갈래인가 — 서재가 바뀜·바깥 변화만(일어난 일의 시각이 곧 소식의 신선함이다). 판정은 여기 한 곳.
 *   · 발견: occurredAt이 일어난 일이 아니라 잡이 계산한 시각이라 "34분 전"이 아무 뜻이 없다 — 시각이 없는 것이 사실이다.
 *   · 내 기록: 근거 조각이 이미 연도까지 날짜를 말한다("2026-09-19에 담은 논문"·"…에 밑줄") — 머리말·목록이 같은 날을 두 번
 *     말하지 않게.
 *   · 읽을 거리: 일어난 일이 아니라 논문의 내용이다(occurredAt은 노트 갱신·인용 행·회차 시각) — 시각이 없는 것이 사실이다. */
export function showsTime(family: Family): boolean {
  return family === "library" || family === "world";
}

/** 머리말·목록·/spotlight 표의 시각(요소 5·11): format-time.fmtRecent 한 벌(7일 이내 상대, 넘으면 날짜), title엔 절대 시각.
 *  비우는 경우 — now가 null(마운트 전: 서버와 브라우저의 "N분 전"이 갈라지는 하이드레이션 불일치를 만들지 않는다) ·
 *  깨진 값 · 시각을 보이지 않는 갈래(showsTime). 비워도 목록·표의 시각 칸은 폭을 지킨다(그리는 쪽 몫). */
export function timeLabel(
  card: { occurredAt: string; family: Family }, now: number | null,
): { text: string; title: string | undefined } {
  if (now === null || !showsTime(card.family)) return { text: "", title: undefined };
  const d = new Date(card.occurredAt);
  if (Number.isNaN(d.getTime())) return { text: "", title: undefined };
  const r = fmtRecent(d, now);
  return { text: r.text, title: r.abs };
}
