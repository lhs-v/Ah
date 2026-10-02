/**
 * 스포트라이트 회전의 순수 규칙(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §4) — 시계·DOM·저장소·네트워크를 모른다.
 *
 * spotlight-stage.tsx("use client")는 이 함수들을 **배선만** 한다: requestAnimationFrame·visibilitychange·matchMedia·
 * localStorage·API 호출은 거기 있고, "다음은 몇 번째인가 · 지금 멈춰야 하나 · 이 카드를 노출로 셀까 · 숨긴 카드를 빼면
 * 어디를 가리키나"는 여기 있다. 타이머 동작을 렌더 없이 테스트하려고 뗐다(tests/home/spotlight-rotation.test.ts).
 * 카드·목록이 같이 쓰는 작은 표기 규칙(링크·증감 색·시각)도 두 벌이 되지 않게 여기 둔다.
 *
 * 노출 문턱(2초)은 kinds.SEEN_MIN_MS, po:nolog 판정은 app/no-log.ts 한 벌이다(R6·R7 — 방문 비콘과 같은 값·같은 키).
 * import는 순수 모듈(nav-back·format-time)뿐 — "use client" 번들 규율(tests/home/home-structure.test.ts).
 */
import { withFrom } from "@/app/nav-back";
import { fmtRecent } from "@/app/format-time";

/** 전환 페이드(스펙 §4 "전환" — 들어올 때 150ms · 나갈 때 75ms, Material fade). 밀리는 움직임은 없다. */
export const FADE_IN_MS = 150;
export const FADE_OUT_MS = 75;

/** ⋯ 메뉴의 조절 셋 — POST /api/spotlight/feedback의 action 중 홈이 보내는 것(restore는 /spotlight 페이지 몫). */
export type FeedbackAction = "less" | "more" | "dismiss";

/** 한 칸 앞/뒤. 앞으로 가다 마지막 장을 넘으면 첫 장 + wrapped(= 덱을 다 보여 줬다 → 다음 덱 차례).
 *  뒤로 도는 것은 덱 끝이 아니다. 1장 이하는 회전이 없다(스펙 §4). */
export function stepIndex(index: number, delta: 1 | -1, size: number): { index: number; wrapped: boolean } {
  if (size <= 1) return { index: 0, wrapped: false };
  const raw = index + delta;
  return { index: ((raw % size) + size) % size, wrapped: delta === 1 && raw >= size };
}

export type PauseState = {
  playing: boolean; hover: boolean; focusVisible: boolean; hidden: boolean; fading: boolean; menuOpen: boolean;
};

/** 멈춤 조건(스펙 §4 "멈춤") — 자동 전환 꺼짐 · 마우스 올림 · 키보드 포커스(:focus-visible만 — 마우스로 누른 버튼에 남은
 *  포커스가 회전을 붙잡지 않게) · 탭 숨김 · 페이드 중 · ⋯ 메뉴 열림(열린 채 카드가 바뀌면 메뉴가 갑자기 닫힌다 — 마우스가
 *  메뉴 밖으로 나가도 열려 있는 동안은 선다). 하나라도 참이면 시계가 선다(벗어나면 그 자리에서 이어서). */
export function isPaused(s: PauseState): boolean {
  return !s.playing || s.hover || s.focusVisible || s.hidden || s.fading || s.menuOpen;
}

/** 처음부터 돌릴까 — 줄인 움직임 설정 · 단일 열(TWO_COL_MIN_W 미만) · 1장 이하면 처음부터 정지(WCAG 2.2.2 · NN/g auto-forwarding).
 *  단일 열에서 카드는 읽기·판단 대기 아래에 있어 돌아도 보는 사람이 없다. */
export function startsPlaying(env: { reducedMotion: boolean; twoColumn: boolean; deckSize: number }): boolean {
  return !env.reducedMotion && env.twoColumn && env.deckSize > 1;
}

/** 회전 중엔 읽어 주지 않고(off), 멈추면 바뀐 카드를 읽어 준다(polite) — W3C APG Carousel. */
export function liveMode(paused: boolean): "off" | "polite" {
  return paused ? "polite" : "off";
}

/** 진행 막대 비율 0~1. 장당 시간이 0 이하(잘못된 값)면 끝난 것으로 본다 — 멈춰 선 채 남지 않게. */
export function progressOf(elapsedMs: number, dwellMs: number): number {
  if (dwellMs <= 0) return 1;
  return Math.min(1, Math.max(0, elapsedMs / dwellMs));
}

/** 한 방문에 같은 카드는 한 번만 노출로 센다(스펙 §4) — 처음이면 집합에 넣고 true. 집합은 무대가 방문 동안 쥔다. */
export function takeUnseen(sent: Set<string>, id: string): boolean {
  if (sent.has(id)) return false;
  sent.add(id);
  return true;
}

/**
 * 노출 문턱(kinds.SEEN_MIN_MS)을 넘긴 카드에서 할 일 — log = 노출 기록을 보낼까(한 방문에 카드당 한 번 · po:nolog 창은 안 보냄),
 * prefetch = 다음 덱을 받을까(마지막 장 · 아직 안 받음 · 2장 이상).
 * 다음 덱은 **그 장의 노출 기록 뒤에** 받는다(리뷰 I1): 마지막 장에 들어서자마자 받으면 서버가 그 장을 "안 본 카드"로 채점해
 * 다음 덱의 첫 장으로 다시 준다 — 같은 카드가 연달아 뜬다. 기록을 안 보내는 창도 같은 문턱만큼 기다린다(동작을 한 벌로).
 */
export function seenPlan(s: {
  cardId: string; sent: ReadonlySet<string>; noLog: boolean; index: number; size: number; hasNext: boolean;
}): { log: boolean; prefetch: boolean } {
  return {
    log: !s.noLog && !s.sent.has(s.cardId),
    prefetch: s.size > 1 && s.index === s.size - 1 && !s.hasNext,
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

/** 카드 목적지 — 내부 경로면 홈을 복귀처로 싣는다(nav-back 규약, 홈의 다른 링크와 같다). 바깥 주소는 그대로.
 *  CardView.href에는 ?from이 없다(R10) — 붙이는 것은 화면 몫이고, 이 함수가 그 한 벌이다. */
export function cardHref(href: string): string {
  return href.startsWith("/") ? withFrom(href, "/") : href;
}

/** 증감 색(요소 7) — 부호와 함께 쓴다(색만으로 전달 금지, WCAG 1.4.1). 새 색 없음. */
export function toneColor(tone: "up" | "down"): string {
  return tone === "up" ? "var(--ok)" : "var(--err)";
}

/** 머리말·목록의 시각(요소 5·11): format-time.fmtRecent 한 벌(7일 이내 상대, 넘으면 날짜 — /spotlight 표와 같은 표기),
 *  title엔 절대 시각. now가 null(마운트 전)이면 비운다 — 서버와 브라우저의 "N분 전"이 갈라지는 하이드레이션 불일치를
 *  만들지 않는다. */
export function timeLabel(occurredAt: string, now: number | null): { text: string; title: string | undefined } {
  if (now === null) return { text: "", title: undefined };
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return { text: "", title: undefined };
  const r = fmtRecent(d, now);
  return { text: r.text, title: r.abs };
}
