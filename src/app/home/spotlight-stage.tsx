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
 *   넘기기 페이드(75ms) 안에 이어 누른 넘기기는 대기 목표(ref)에서 이어서 센다(chainStep — 연속 "다음"이 한 칸에 멈추지 않게).
 *   덱 끝  마지막 장의 노출 기록이 나간 뒤(po:nolog면 같은 문턱 뒤) 다음 덱을 미리 받아 두고(GET /api/spotlight/deck → { deck }),
 *          한 바퀴 돌아 첫 장으로 갈 때 바꾼다 — 기록보다 먼저 받으면 서버가 그 장을 안 본 카드로 채점해 다음 덱 첫 장으로 다시
 *          준다(리뷰 I1). 바꿀 때 이 방문에 그만 보기 한 카드는 거르고, 첫 장이 방금 본 카드면 뒤로 돌린다(deckOnWrap).
 *          못 받았으면 지금 덱을 다시 돈다 — 본 카드는 서버의 본 횟수 할인으로 다음 덱에서 밀린다.
 *   기록   노출 = 탭이 보이는 상태로 SEEN_MIN_MS(2초 — 방문 비콘과 같은 문턱, R6) · 한 방문에 카드당 한 번 ·
 *          클릭 = 대상 링크·목록 행 · 조절 = ⋯ 메뉴. po:nolog 창(no-log.ts — R7)이면 노출·클릭을 보내지 않는다.
 *          조절은 사람이 누른 명시 행동이라 보낸다(feedback은 application/json만 받는다 → apiCall).
 *   결과   조절의 성패를 그 카드의 메타 줄 자리에 FEEDBACK_NOTE_MS 동안 한 줄(feedbackNote — 확인 --muted · 실패 --err).
 *          그만 보기는 바로 빼고(낙관) 실패하면 되돌린다(restoreCard). 덜 보기는 확인 문구를 보인 뒤 다음 카드로.
 *   다 빠짐 그만 보기로 덱·목록이 모두 비면(stageEmpty) 무대는 null을 그리는데, page의 자리 판정은 첫 렌더 것이라 왼쪽 열이
 *          빈 채 남는다 → 진행 중인 그만 보기 저장이 끝난 뒤 router.refresh()를 한 번(서버가 spotlight={null}로 다시 그려 읽기가
 *          왼쪽 열로 온다, R20). 저장보다 먼저 부르면 서버가 아직 닫히지 않은 카드로 무대를 다시 세우는데, 무대의 상태는 마운트
 *          때 것이라 빈 채로 남는다. 저장이 하나라도 실패하면 그 카드가 되돌아오므로 부르지 않는다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CardView } from "@/spotlight/types";
import { apiCall } from "@/app/api-call";
import { noLogSet } from "@/app/no-log";
import { tKo } from "@/app/terms";
import { SEEN_MIN_MS } from "@/spotlight/kinds";
import { GAP, TWO_COL_MIN_W } from "./home-scale";
import SpotlightCard from "./spotlight-card";
import SpotlightList from "./spotlight-list";
import {
  FADE_OUT_MS, FEEDBACK_NOTE_MS, chainStep, deckOnWrap, dropCard, feedbackNote, isPaused, liveMode, progressOf, restoreCard,
  seenPlan, stageEmpty, startsPlaying, takeUnseen,
  type FeedbackAction, type FeedbackNote, type PendingStep,
} from "./spotlight-rotation";

const DECK_URL = "/api/spotlight/deck";
const SEEN_URL = "/api/spotlight/seen";
const CLICK_URL = "/api/spotlight/click";
const FEEDBACK_URL = "/api/spotlight/feedback";

/** 클릭 기록 — 링크 이동을 막지 않는다. 바깥 주소(전체 페이지 이동)에서도 요청이 살아남게 sendBeacon(JSON Blob — click
 *  라우트는 req.json()으로 읽는다, R10)을 먼저 쓰고, 못 쓰면(없음 · false = 큐가 참 · 던짐 = 막힌 환경) apiCall을 기다리지
 *  않고 던진다(앱 안 이동은 페이지가 남아 끝까지 간다). 이 함수가 던지면 링크의 onClick이 깨진다 — 삼킨다. */
function sendClick(cardId: string): void {
  const body = JSON.stringify({ cardId });
  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function" &&
      navigator.sendBeacon(CLICK_URL, new Blob([body], { type: "application/json" }))
    ) {
      return;
    }
  } catch {
    // 아래 폴백으로 — 기록 한 건 때문에 이동을 막지 않는다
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
  // 조절 결과 한 줄 — 어느 카드의 것인가로 쥔다(카드가 바뀌면 저절로 안 보인다).
  const [note, setNote] = useState<(FeedbackNote & { cardId: string }) | null>(null);

  const elapsedRef = useRef(0);
  const progressRef = useRef<HTMLDivElement>(null);
  const sentRef = useRef(new Set<string>());
  const nextDeckRef = useRef<CardView[] | null>(null);
  // 덱을 갈아 끼운 횟수 — 늦게 도착한 미리 받기 응답이 이미 지나간 바퀴의 덱 자리에 들어앉지 않게 요청 때 값과 맞춰 본다.
  const deckGenRef = useRef(0);
  // 이 방문에 그만 보기 한 카드 — 미리 받아 둔 덱·다음 덱에서 거른다(리뷰 I2 — 서버 닫기보다 먼저 받은 덱에 남아 있을 수 있다).
  const hiddenRef = useRef(new Set<string>());
  const fadeTimerRef = useRef<number | undefined>(undefined);
  // 페이드 중 대기하는 넘기기 목표(chainStep) — 타이머가 끝날 때 이 값으로 간다.
  const pendingRef = useRef<PendingStep | null>(null);
  const noteTimerRef = useRef<number | undefined>(undefined);
  const initialSizeRef = useRef(initialDeck.length);
  const router = useRouter();
  // 아직 응답이 오지 않은 그만 보기 저장 — 무대가 다 비면 이것들을 기다린 뒤 서버에 다시 그리게 한다(머리 주석 "다 빠짐").
  const dismissSavesRef = useRef<Promise<{ ok: boolean }>[]>([]);
  const refreshedRef = useRef(false);

  const size = deck.length;
  const at = Math.min(index, Math.max(0, size - 1));
  const card = size > 0 ? deck[at] : null;
  const cardId = card?.id ?? null;
  const dwell = card?.dwellMs ?? 0;
  const paused = isPaused({ playing, hover, focusVisible, hidden, fading: fade === "out", menuOpen });

  // 덱·목록이 다 빠졌다 — 진행 중인 그만 보기 저장이 다 성공한 뒤 한 번만 서버에 다시 그리게 한다(머리 주석 "다 빠짐").
  const empty = stageEmpty(deck, feed);
  useEffect(() => {
    if (!empty || refreshedRef.current) return;
    let live = true;
    void Promise.all(dismissSavesRef.current).then((rs) => {
      if (!live || refreshedRef.current || rs.some((r) => !r.ok)) return;
      refreshedRef.current = true;
      router.refresh();
    });
    return () => {
      live = false;
    };
  }, [empty, router]);

  // 늦게 끝나는 요청·타이머(조절 응답 · 결과 문구 뒤 넘기기)가 그때의 덱·자리를 읽는 창구.
  const latestRef = useRef({ deck, at, cardId });
  useEffect(() => {
    latestRef.current = { deck, at, cardId };
  });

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
      window.clearTimeout(noteTimerRef.current);
    };
  }, []);

  const resetProgress = () => {
    elapsedRef.current = 0;
    if (progressRef.current) progressRef.current.style.width = "0%";
  };

  /** 진행 중인 페이드와 대기 목표를 버린다 — 늦게 도는 전환이 바뀐 덱의 자리를 옛 덱 기준으로 덮어쓰지 않게. */
  const cancelFade = () => {
    window.clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = undefined;
    pendingRef.current = null;
    setFade("in");
  };

  /** 한 칸 넘긴다. manual(이전·다음 버튼·화살표)이면 자동 전환을 끈다(스펙 §4 — 재생 버튼으로 다시 켠다).
   *  페이드 중에 또 누르면 대기 목표만 옮기고 타이머는 다시 걸지 않는다 — 끝나는 순간 그 목표로 간다(길게 눌러도 진행). */
  const go = useCallback(
    (delta: 1 | -1, manual: boolean) => {
      if (size < 2) return;
      if (manual) setPlaying(false);
      resetProgress();
      pendingRef.current = chainStep(pendingRef.current, at, delta, size);
      const apply = () => {
        fadeTimerRef.current = undefined;
        const step = pendingRef.current;
        pendingRef.current = null;
        if (!step) return;
        let target = step.index;
        if (step.wrapped) {
          const next = deckOnWrap(deck, nextDeckRef.current, { lastShownId: deck[at]?.id ?? null, hidden: hiddenRef.current });
          nextDeckRef.current = null; // 쓴 덱이든 버린 덱이든 다음 바퀴 끝에서 다시 받는다
          deckGenRef.current += 1;
          if (next !== deck) {
            setDeck(next);
            target %= next.length;
          }
        }
        setIndex(target);
        setNow(Date.now()); // 상대 시각("N분 전")이 오래 띄운 탭에서 낡지 않게 장마다 기준을 새로
        setFade("in");
      };
      // 줄인 움직임이면 페이드 없이 바로 바꾼다 — 화면에서 움직이는 유일한 것마저 끈다.
      if (reduced) {
        apply();
        return;
      }
      setFade("out");
      if (fadeTimerRef.current === undefined) fadeTimerRef.current = window.setTimeout(apply, FADE_OUT_MS);
    },
    [at, deck, reduced, size],
  );
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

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

  /** 조절 결과 한 줄을 그 카드의 메타 줄 자리에 FEEDBACK_NOTE_MS 동안 — 끝나면 지우고 after(덜 보기의 다음 카드)를 한다. */
  const showNote = useCallback((id: string, n: FeedbackNote, after?: () => void) => {
    window.clearTimeout(noteTimerRef.current);
    setNote({ ...n, cardId: id });
    noteTimerRef.current = window.setTimeout(() => {
      setNote(null);
      after?.();
    }, FEEDBACK_NOTE_MS);
  }, []);

  const onFeedback = useCallback(
    (id: string, action: FeedbackAction) => {
      const saved = apiCall(FEEDBACK_URL, "POST", { cardId: id, action });
      if (action === "dismiss") {
        // 그만 보기 — 이 방문의 덱과 목록에서 바로 뺀다(서버는 dismissed로 닫아 다음 덱에도 없다).
        const removed = deck.find((c) => c.id === id);
        const feedAt = feed.findIndex((c) => c.id === id);
        const feedItem = feedAt >= 0 ? feed[feedAt] : undefined;
        cancelFade();
        dismissSavesRef.current.push(saved);
        void saved.then(() => {
          dismissSavesRef.current = dismissSavesRef.current.filter((p) => p !== saved);
        });
        hiddenRef.current.add(id);
        if (nextDeckRef.current) nextDeckRef.current = nextDeckRef.current.filter((c) => c.id !== id);
        const next = dropCard(deck, at, id);
        resetProgress();
        setDeck(next.deck);
        setIndex(next.index);
        setFeed((f) => f.filter((c) => c.id !== id));
        void saved.then((r) => {
          if (r.ok || !removed) return;
          // 저장되지 못했다 — 지금 자리에 되돌려 그 카드를 보이고 메타 줄에 실패 문구를 띄운다(목록은 원래 자리로).
          hiddenRef.current.delete(id);
          const back = restoreCard(latestRef.current.deck, latestRef.current.at, removed);
          cancelFade();
          resetProgress();
          setDeck(back.deck);
          setIndex(back.index);
          if (feedItem) setFeed((f) => restoreCard(f, feedAt, feedItem).deck);
          const n = feedbackNote(action, false);
          if (n) showNote(id, n);
        });
        return;
      }
      // 덜·더 보기 — 결과를 그 카드에 한 줄. 덜 보기가 저장되면 그 문구를 보인 뒤 다음 카드로(지금 카드를 더 붙잡지 않는다 —
      // 그 사이 카드가 이미 바뀌었으면 한 칸 더 넘기지 않는다). 자동 전환 상태는 건드리지 않는다. 더 보기의 배수는 다음 덱부터.
      void saved.then((r) => {
        const n = feedbackNote(action, r.ok);
        if (!n) return;
        const after = action === "less" && r.ok
          ? () => {
              if (latestRef.current.cardId === id) goRef.current(1, false);
            }
          : undefined;
        showNote(id, n, after);
      });
    },
    [at, deck, feed, showNote],
  );

  const togglePlay = useCallback(() => {
    // 재생을 누른 것은 "다시 돌려라"다 — 그 버튼에 남은 키보드 포커스가 곧바로 다시 멈추지 않게 포커스 멈춤을 푼다(APG).
    if (!playing) setFocusVisible(false);
    setPlaying(!playing);
  }, [playing]);

  if (card === null) {
    // 덱이 비었다 — 이 방문에 그만 보기로 덱을 다 뺀 경우다(의도된 경로). 스펙 §4의 "0장이면 그리지 않는다"는 첫 렌더 기준이라
    // page는 덱·목록이 모두 빌 때만 무대를 세우지 않는다. 방문 도중 덱이 비었다고 목록까지 치우면 놓친 카드를 찾는 자리
    // (요소 11)가 함께 사라지므로, 목록이 남으면 목록만 그린다. 목록까지 비면 null — 위 effect가 서버에 다시 그리게 한다.
    return feed.length > 0 ? <SpotlightList feed={feed} currentId={null} now={now} onOpen={onOpen} /> : null;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      {/* 캐러셀 표지(W3C APG Carousel)는 카드만 감싼다 — 이름은 용어 표 한 벌(R9). 목록 section도 같은 이름이라 표지가
          바깥 래퍼에 있으면 같은 이름의 영역이 겹쳐 들린다. 카드 = slide(SpotlightCard), 목록은 형제. */}
      <div role="region" aria-roledescription="carousel" aria-label={tKo("spotlight")} style={{ minWidth: 0 }}>
        <SpotlightCard
          card={card}
          index={at}
          total={size}
          now={now}
          playing={playing && size > 1}
          live={liveMode({ playing: playing && size > 1, focusVisible })}
          fade={fade}
          note={note && note.cardId === card.id ? { text: note.text, tone: note.tone } : null}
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
      </div>
      <SpotlightList feed={feed} currentId={card.id} now={now} onOpen={onOpen} />
    </div>
  );
}
