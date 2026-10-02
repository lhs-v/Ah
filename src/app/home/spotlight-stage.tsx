"use client";

/**
 * 스포트라이트 무대(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §4·§5) — 덱 상태의 주인. 카드 한 장(SpotlightCard)과
 * 서재 소식 목록(SpotlightList)을 한 덩어리로 그린다: 목록이 "지금 떠 있는 카드"를 표시해야 해서(요소 11) 둘이 같은
 * 상태를 본다(근접 = 한 묶음).
 *
 * 여기 있는 것은 배선뿐이다 — 시계(requestAnimationFrame)·문서 가시성·matchMedia·localStorage·API 호출.
 * "다음은 몇 번째인가 · 지금 멈춰야 하나 · 이 카드를 노출로 셀까"의 규칙은 spotlight-rotation.ts(순수, 테스트 대상)에 있다.
 *
 *   회전   장당 card.dwellMs(서버 dwellMs — 글자 수로 6~12초). 진행 막대는 ref로 폭만 바꾼다(프레임마다 렌더하지 않게).
 *   멈춤   마우스 올림 · 키보드 포커스(:focus-visible) · 탭 숨김 · 페이드 중 · ⋯ 메뉴 열림. 이전·다음으로 넘기면 자동 전환이 꺼지고
 *          재생 버튼으로 다시 켠다. 줄인 움직임 · 단일 열(TWO_COL_MIN_W 미만) · 1장은 처음부터 정지.
 *   덱 끝  마지막 장의 노출 기록이 나간 뒤(po:nolog면 같은 문턱 뒤) 다음 덱을 미리 받아 두고(GET /api/spotlight/deck → { deck }),
 *          한 바퀴 돌아 첫 장으로 갈 때 바꾼다 — 기록보다 먼저 받으면 서버가 그 장을 안 본 카드로 채점해 다음 덱 첫 장으로 다시
 *          준다(리뷰 I1). 바꿀 때 이 방문에 그만 보기 한 카드는 거르고, 첫 장이 방금 본 카드면 뒤로 돌린다(deckOnWrap).
 *          못 받았으면 지금 덱을 다시 돈다 — 본 카드는 서버의 본 횟수 할인으로 다음 덱에서 밀린다.
 *   기록   노출 = 탭이 보이는 상태로 SEEN_MIN_MS(2초 — 방문 비콘과 같은 문턱, R6) · 한 방문에 카드당 한 번 ·
 *          클릭 = 대상 링크·목록 행 · 조절 = ⋯ 메뉴. po:nolog 창(no-log.ts — R7)이면 노출·클릭을 보내지 않는다.
 *          조절은 사람이 누른 명시 행동이라 보낸다(feedback은 application/json만 받는다 → apiCall).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CardView } from "@/spotlight/types";
import { apiCall } from "@/app/api-call";
import { noLogSet } from "@/app/no-log";
import { SEEN_MIN_MS } from "@/spotlight/kinds";
import { GAP, TWO_COL_MIN_W } from "./home-scale";
import SpotlightCard from "./spotlight-card";
import SpotlightList from "./spotlight-list";
import {
  FADE_OUT_MS, deckOnWrap, dropCard, isPaused, liveMode, progressOf, seenPlan, startsPlaying, stepIndex, takeUnseen,
  type FeedbackAction,
} from "./spotlight-rotation";

const DECK_URL = "/api/spotlight/deck";
const SEEN_URL = "/api/spotlight/seen";
const CLICK_URL = "/api/spotlight/click";
const FEEDBACK_URL = "/api/spotlight/feedback";

/** 클릭 기록 — 링크 이동을 막지 않는다. 바깥 주소(전체 페이지 이동)에서도 요청이 살아남게 sendBeacon(JSON Blob — click
 *  라우트는 req.json()으로 읽는다, R10)을 먼저 쓰고, 못 쓰면 apiCall을 기다리지 않고 던진다(앱 안 이동은 페이지가 남아
 *  끝까지 간다). */
function sendClick(cardId: string): void {
  const body = JSON.stringify({ cardId });
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.sendBeacon === "function" &&
    navigator.sendBeacon(CLICK_URL, new Blob([body], { type: "application/json" }))
  ) {
    return;
  }
  void apiCall(CLICK_URL, "POST", { cardId });
}

export default function SpotlightStage({ deck: initialDeck, feed: initialFeed }: { deck: CardView[]; feed: CardView[] }) {
  const [deck, setDeck] = useState(initialDeck);
  const [feed, setFeed] = useState(initialFeed);
  const [index, setIndex] = useState(0);
  // 서버 렌더는 "켜짐"으로 그린다(1장이면 꺼짐). 줄인 움직임·단일 열은 마운트 직후 끈다 — 서버는 그 둘을 모른다.
  const [playing, setPlaying] = useState(initialDeck.length > 1);
  const [hover, setHover] = useState(false);
  const [focusVisible, setFocusVisible] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [fade, setFade] = useState<"in" | "out">("in");
  const [reduced, setReduced] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [now, setNow] = useState<number | null>(null);

  const elapsedRef = useRef(0);
  const progressRef = useRef<HTMLDivElement>(null);
  const sentRef = useRef(new Set<string>());
  const nextDeckRef = useRef<CardView[] | null>(null);
  // 덱을 갈아 끼운 횟수 — 늦게 도착한 미리 받기 응답이 이미 지나간 바퀴의 덱 자리에 들어앉지 않게 요청 때 값과 맞춰 본다.
  const deckGenRef = useRef(0);
  // 이 방문에 그만 보기 한 카드 — 미리 받아 둔 덱·다음 덱에서 거른다(리뷰 I2 — 서버 닫기보다 먼저 받은 덱에 남아 있을 수 있다).
  const hiddenRef = useRef(new Set<string>());
  const fadeTimerRef = useRef<number | undefined>(undefined);
  const initialSizeRef = useRef(initialDeck.length);

  const size = deck.length;
  const at = Math.min(index, Math.max(0, size - 1));
  const card = size > 0 ? deck[at] : null;
  const cardId = card?.id ?? null;
  const dwell = card?.dwellMs ?? 0;
  const paused = isPaused({ playing, hover, focusVisible, hidden, fading: fade === "out", menuOpen });

  // 마운트: 환경 판정 + 탭 가시성 + 상대 시각 기준.
  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const twoColumn = window.matchMedia(`(min-width: ${TWO_COL_MIN_W}px)`).matches;
    setReduced(reducedMotion);
    if (!startsPlaying({ reducedMotion, twoColumn, deckSize: initialSizeRef.current })) setPlaying(false);
    setNow(Date.now());
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(fadeTimerRef.current);
    };
  }, []);

  const resetProgress = () => {
    elapsedRef.current = 0;
    if (progressRef.current) progressRef.current.style.width = "0%";
  };

  /** 한 칸 넘긴다. manual(이전·다음 버튼·화살표)이면 자동 전환을 끈다(스펙 §4 — 재생 버튼으로 다시 켠다). */
  const go = useCallback(
    (delta: 1 | -1, manual: boolean) => {
      if (size < 2) return;
      if (manual) setPlaying(false);
      resetProgress();
      const step = stepIndex(at, delta, size);
      const apply = () => {
        if (step.wrapped) {
          const next = deckOnWrap(deck, nextDeckRef.current, { lastShownId: deck[at]?.id ?? null, hidden: hiddenRef.current });
          nextDeckRef.current = null; // 쓴 덱이든 버린 덱이든 다음 바퀴 끝에서 다시 받는다
          deckGenRef.current += 1;
          if (next !== deck) setDeck(next);
        }
        setIndex(step.index);
        setNow(Date.now()); // 상대 시각("N분 전")이 오래 띄운 탭에서 낡지 않게 장마다 기준을 새로
        setFade("in");
      };
      // 줄인 움직임이면 페이드 없이 바로 바꾼다 — 화면에서 움직이는 유일한 것마저 끈다.
      if (reduced) {
        apply();
        return;
      }
      setFade("out");
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = window.setTimeout(apply, FADE_OUT_MS);
    },
    [at, deck, reduced, size],
  );

  // 시계 — 멈추면 elapsed가 그 자리에 선다(벗어나면 이어서). 페이드가 끝나면 paused가 풀려 새 카드의 시계가 0부터 돈다.
  useEffect(() => {
    if (paused || size < 2) return;
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      elapsedRef.current += Math.max(0, t - last); // rAF 시각이 시작 시각보다 앞설 수 있다 — 거꾸로 가지 않게
      last = t;
      const p = progressOf(elapsedRef.current, dwell);
      if (progressRef.current) progressRef.current.style.width = `${p * 100}%`;
      if (p >= 1) {
        go(1, false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, size, dwell, go]);

  // 노출 기록 → (마지막 장이면) 다음 덱 미리 받기 — 탭이 보이는 상태로 SEEN_MIN_MS. 카드가 바뀌거나 탭이 숨으면 타이머를
  // 버린다. 노출은 한 방문에 카드당 한 번. 미리 받기는 노출 기록의 응답 뒤에 보낸다(seenPlan — 리뷰 I1).
  // 받기 실패·빈 덱·형식 오류는 버린다(deckOnWrap이 지금 덱을 다시 돈다).
  useEffect(() => {
    if (cardId === null || hidden) return;
    const plan = seenPlan({ cardId, sent: sentRef.current, noLog: noLogSet(), index: at, size, hasNext: nextDeckRef.current !== null });
    if (!plan.log && !plan.prefetch) return;
    const t = window.setTimeout(() => {
      const logged = plan.log && takeUnseen(sentRef.current, cardId) ? apiCall(SEEN_URL, "POST", { cardIds: [cardId] }) : Promise.resolve();
      if (!plan.prefetch) return;
      const gen = deckGenRef.current;
      void logged
        .then(() => apiCall<{ deck?: CardView[] }>(DECK_URL, "GET", undefined, { cache: "no-store" }))
        .then((r) => {
          if (gen !== deckGenRef.current || !r.ok || !Array.isArray(r.data.deck)) return;
          // 받는 동안 그만 보기 한 카드도 거른다(덱을 쓸 때 deckOnWrap이 한 번 더 거른다).
          nextDeckRef.current = r.data.deck.filter((c) => !hiddenRef.current.has(c.id));
        });
    }, SEEN_MIN_MS);
    return () => window.clearTimeout(t);
  }, [cardId, hidden, at, size]);

  const onOpen = useCallback((id: string) => {
    if (!noLogSet()) sendClick(id);
  }, []);

  const onFeedback = useCallback(
    (id: string, action: FeedbackAction) => {
      void apiCall(FEEDBACK_URL, "POST", { cardId: id, action });
      if (action === "dismiss") {
        // 그만 보기 — 이 방문의 덱과 목록에서 바로 뺀다(서버는 dismissed로 닫아 다음 덱에도 없다).
        // 진행 중이던 페이드가 있으면 버린다 — 늦게 도는 전환이 뺀 뒤의 자리를 옛 덱 기준으로 덮어쓰지 않게.
        window.clearTimeout(fadeTimerRef.current);
        setFade("in");
        hiddenRef.current.add(id);
        if (nextDeckRef.current) nextDeckRef.current = nextDeckRef.current.filter((c) => c.id !== id);
        const next = dropCard(deck, at, id);
        resetProgress();
        setDeck(next.deck);
        setIndex(next.index);
        setFeed((f) => f.filter((c) => c.id !== id));
      } else if (action === "less") {
        go(1, false); // 덜 보기 — 지금 카드를 더 붙잡지 않는다. 자동 전환 상태는 건드리지 않는다
      }
      // 더 보기 — 지금 카드를 그대로 둔다(배수는 다음 덱부터 효력)
    },
    [at, deck, go],
  );

  const togglePlay = useCallback(() => {
    // 재생을 누른 것은 "다시 돌려라"다 — 그 버튼에 남은 키보드 포커스가 곧바로 다시 멈추지 않게 포커스 멈춤을 푼다(APG).
    if (!playing) setFocusVisible(false);
    setPlaying(!playing);
  }, [playing]);

  if (card === null) {
    // 덱이 비었다(처음부터 0장이면 page가 무대를 세우지 않는다 — 여기는 그만 보기로 다 뺀 경우). 목록이 남으면 목록만.
    return feed.length > 0 ? <SpotlightList feed={feed} currentId={null} now={now} onOpen={onOpen} /> : null;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <SpotlightCard
        card={card}
        index={at}
        total={size}
        now={now}
        playing={playing && size > 1}
        live={liveMode(paused)}
        fade={fade}
        progressRef={progressRef}
        onTogglePlay={togglePlay}
        onPrev={() => go(-1, true)}
        onNext={() => go(1, true)}
        onOpen={onOpen}
        onFeedback={onFeedback}
        onHoverChange={setHover}
        onFocusVisibleChange={setFocusVisible}
        onMenuOpenChange={setMenuOpen}
      />
      <SpotlightList feed={feed} currentId={card.id} now={now} onOpen={onOpen} />
    </div>
  );
}
