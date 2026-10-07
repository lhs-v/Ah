"use client";

/**
 * 스포트라이트 무대(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §4·§5 · 10-07 시안 C 두 덱) — 읽을 거리 덱 상태의 주인. 카드 한 장
 * (SpotlightCard — **읽을 거리 덱** deck이 돈다)과 서재 소식 목록(SpotlightList — **변화 덱** news, 회전하지 않는 고정 목록)을 한 덩어리로
 * 그린다(근접 = 한 묶음). 두 덱이 다르므로 목록에 "지금 떠 있는 카드" 표시는 없다. 회전·노출 기록·미리 받기·되돌리기·그만 보기는 전부
 * deck에 대한 것이고, 목록은 행 클릭 기록(onOpen)만 함께 쓴다. 한쪽이 비어도 다른 쪽은 그린다(둘 다 비면 null — page가 자리를 비운다).
 *
 * 여기 있는 것은 배선뿐이다 — 장당 시간 타이머(setTimeout)·문서 가시성·matchMedia·localStorage·API 호출.
 * "다음은 몇 번째인가 · 지금 멈춰야 하나 · 이 카드를 노출로 셀까"의 규칙은 spotlight-rotation.ts(순수, 테스트 대상)에 있다.
 *
 *   회전   장당 card.dwellMs(서버 dwellMs — 글자 수로 6~12초). 화면에 시간 막대는 없다(사용자 — "재촉하는 느낌"). 멈췄다
 *          풀리면 남은 시간만 기다린다(경과는 ref에 쌓는다).
 *   멈춤   마우스 올림 · 키보드 포커스(:focus-visible) · 탭 숨김 · 카드가 화면 밖(inView) · 페이드 중 · ⋯ 메뉴 열림. 멈춤 버튼과
 *          진행 막대는 사용자 결정으로 뺐다 — hover·포커스·화면 밖일 때 멈추지만 WCAG 2.2.2의 멈춤 수단 요건은 충족하지 않는다
 *          (1인용 도구라 수용). 이전·다음으로 넘겨도 자동 전환은 그대로이고 넘긴 카드의 장당 시간을 처음부터 센다. 자동 전환
 *          여부는 환경 하나(autoRotates — 줄인 움직임 · 단일 열(TWO_COL_MIN_W 미만) · 1장이면 없음, 수동 넘기기만).
 *   넘기기 페이드(75ms) 안에 이어 누른 넘기기는 대기 목표(ref)에서 이어서 센다(chainStep — 연속 "다음"이 한 칸에 멈추지 않게).
 *   덱 끝  마지막 장의 노출 기록이 나간 뒤(po:nolog면 같은 문턱 뒤) 다음 덱을 미리 받아 두고(GET /api/spotlight/deck → { deck }),
 *          한 바퀴 돌아 첫 장으로 갈 때 바꾼다 — 기록보다 먼저 받으면 서버가 그 장을 안 본 카드로 채점해 다음 덱 첫 장으로 다시
 *          준다(리뷰 I1). 바꿀 때 이 방문에 그만 보기 한 카드는 거르고, 첫 장이 방금 본 카드면 뒤로 돌린다(deckOnWrap).
 *          못 받았으면 지금 덱을 다시 돈다 — 본 카드는 서버의 본 횟수 할인으로 다음 덱에서 밀린다.
 *   기록   노출 = 탭이 보이는 상태로, 카드가 뷰포트 안에 SEEN_VISIBLE_RATIO 이상 보이는 동안 SEEN_MIN_MS(2초 — 방문 비콘과
 *          같은 문턱, R6) · IntersectionObserver로 잰다(단일 열에서는 스포트라이트가 접힌 아래다) · 한 방문에 카드당 한 번 ·
 *          클릭 = 대상 링크·목록 행 · 조절 = ⋯ 메뉴. po:nolog 창(no-log.ts — R7)이면 노출·클릭을 보내지 않는다.
 *          조절은 사람이 누른 명시 행동이라 보낸다(feedback은 application/json만 받는다 → apiCall).
 *   결과   조절의 성패를 그 카드의 메타 줄 자리에 FEEDBACK_NOTE_MS 동안 한 줄(feedbackNote — 확인 --muted · 실패 --err).
 *          그만 보기는 바로 빼고(낙관) 실패하면 되돌린다(restoreCard). 덜 보기는 확인 문구를 보인 뒤 다음 카드로.
 *   다 빠짐 그만 보기로 읽을 거리 덱이 비면(stageEmpty ∧ 이 방문에 숨긴 카드가 있다) 카드 자리는 비고 목록(news)은 남는다. page의
 *          자리 판정은 첫 렌더 것이라 → 진행 중인 그만 보기 저장이 끝난 뒤 router.refresh()를 한 번(서버가 남은 읽을 거리로 새 덱을
 *          주거나, 없으면 목록만 — 목록까지 없으면 spotlight={null}로 읽기가 왼쪽 열로 온다, R20). 저장보다 먼저 부르면 서버가 아직
 *          닫히지 않은 카드로 무대를 다시 세운다. 저장이 하나라도 실패하면 그 카드가 되돌아오므로 부르지 않는다. 처음부터 빈 덱(읽을 거리
 *          0장 ∧ 소식 있음)은 서버가 이미 아는 사실이라 다시 그리게 하지 않는다. 서버가 새 덱을 주면 무대는 같은 자리의 같은 부품이라
 *          useState가 새 props를 무시한다 → 덱이 빈 동안 들어온 props를 받는다(adoptServerDeck).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CardView } from "@/spotlight/types";
import { apiCall } from "@/app/api-call";
import { noLogSet } from "@/app/no-log";
import { t } from "@/app/terms";
import { SEEN_MIN_MS } from "@/spotlight/kinds";
import { GAP, TWO_COL_MIN_W } from "./home-scale";
import SpotlightCard from "./spotlight-card";
import SpotlightList from "./spotlight-list";
import {
  FADE_OUT_MS, FEEDBACK_NOTE_MS, SEEN_VISIBLE_RATIO, adoptServerDeck, autoRotates, chainStep, deckOnWrap, dropCard, feedbackNote,
  isPaused, liveMode, restoreCard, seenPlan, stageEmpty, takeUnseen,
  type FeedbackNote, type MenuAction, type PendingStep,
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

export default function SpotlightStage({ deck: initialDeck, news }: {
  /** 읽을 거리 덱 — 카드가 돈다(회전·노출 기록·미리 받기·그만 보기의 대상). */
  deck: CardView[];
  /** 변화 덱 — 서재 소식 목록(회전하지 않는다, 첫 줄 강조). 비면 목록을 그리지 않는다. */
  news: CardView[];
}) {
  const [deck, setDeck] = useState(initialDeck);
  const [index, setIndex] = useState(0);
  const [hover, setHover] = useState(false);
  const [focusVisible, setFocusVisible] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [fade, setFade] = useState<"in" | "out">("in");
  // 환경(autoRotates 재료) — 서버 렌더는 "움직임 허용 · 2단"으로 그리고(서버는 둘 다 모른다) 마운트 직후·바뀔 때 맞춘다.
  const [reduced, setReduced] = useState(false);
  const [twoColumn, setTwoColumn] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  // 조절 결과 한 줄 — 어느 카드의 것인가로 쥔다(카드가 바뀌면 저절로 안 보인다).
  const [note, setNote] = useState<(FeedbackNote & { cardId: string }) | null>(null);
  // 카드가 뷰포트 안에 보이나(SEEN_VISIBLE_RATIO) — 노출 2초는 보이는 동안만 센다. 재기 전(마운트 직후)은 안 보이는 것으로.
  const [inView, setInView] = useState(false);
  const regionRef = useRef<HTMLDivElement>(null);

  // 지금 카드에서 흐른 시간(멈춘 동안은 쌓지 않는다). 다시 세기 시작한 횟수(epoch)로, 넘긴 뒤 늦게 도는 타이머 정리가
  // 옛 카드의 경과를 새 카드에 더하지 않게 한다.
  const elapsedRef = useRef(0);
  const epochRef = useRef(0);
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
  const router = useRouter();
  // 아직 응답이 오지 않은 그만 보기 저장 — 무대가 다 비면 이것들을 기다린 뒤 서버에 다시 그리게 한다(머리 주석 "다 빠짐").
  const dismissSavesRef = useRef<Promise<{ ok: boolean }>[]>([]);
  const refreshedRef = useRef(false);
  // 마지막으로 받은 서버 덱(props) — 새 렌더가 준 덱인지(참조가 바뀌었나)를 가른다.
  const propsDeckRef = useRef(initialDeck);

  const size = deck.length;
  const at = Math.min(index, Math.max(0, size - 1));
  const card = size > 0 ? deck[at] : null;
  const cardId = card?.id ?? null;
  const dwell = card?.dwellMs ?? 0;
  const auto = autoRotates({ reducedMotion: reduced, twoColumn, deckSize: size });
  const paused = isPaused({ auto, hover, focusVisible, hidden, fading: fade === "out", menuOpen, inView });

  // 덱이 다 빠졌다(이 방문의 그만 보기로 — 처음부터 빈 덱은 아니다) — 진행 중인 그만 보기 저장이 다 성공한 뒤 한 번만 서버에 다시
  // 그리게 한다(머리 주석 "다 빠짐"). hiddenRef는 그만 보기가 setDeck 전에 채우므로 이 렌더에서 읽어도 늦지 않다.
  const empty = stageEmpty(deck) && hiddenRef.current.size > 0;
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

  // 마운트: 환경 판정(바뀌면 따라간다 — 켜고 끄는 버튼이 없으니 창을 넓히면 자동 전환이 살아나야 한다) + 탭 가시성 + 상대 시각 기준.
  useEffect(() => {
    const rm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const tc = window.matchMedia(`(min-width: ${TWO_COL_MIN_W}px)`);
    const onMedia = () => {
      setReduced(rm.matches);
      setTwoColumn(tc.matches);
    };
    onMedia();
    rm.addEventListener("change", onMedia);
    tc.addEventListener("change", onMedia);
    setNow(Date.now());
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      rm.removeEventListener("change", onMedia);
      tc.removeEventListener("change", onMedia);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(fadeTimerRef.current);
      window.clearTimeout(noteTimerRef.current);
    };
  }, []);

  // 카드가 뷰포트 안에 보이나 — 무대가 카드를 그리는 동안 표지 영역(카드)을 지켜본다. 관찰자가 없는 환경(구형)은 보이는 것으로.
  const hasCard = card !== null;
  useEffect(() => {
    const el = regionRef.current;
    if (!hasCard || !el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setInView(e.isIntersecting && e.intersectionRatio >= SEEN_VISIBLE_RATIO);
      },
      { threshold: [0, SEEN_VISIBLE_RATIO] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasCard]);

  /** 장당 시간을 처음부터 — 넘기기·덱 교체·그만 보기 때. */
  const resetElapsed = () => {
    elapsedRef.current = 0;
    epochRef.current += 1;
  };

  /** 진행 중인 페이드와 대기 목표를 버린다 — 늦게 도는 전환이 바뀐 덱의 자리를 옛 덱 기준으로 덮어쓰지 않게. */
  const cancelFade = () => {
    window.clearTimeout(fadeTimerRef.current);
    fadeTimerRef.current = undefined;
    pendingRef.current = null;
    setFade("in");
  };

  // 서버가 새 덱을 주었다(refresh — 머리 주석 "다 빠짐") — 무대가 비어 있을 때만 받는다(adoptServerDeck). 회전 중인 덱은
  // 갈아엎지 않는다. 받으면 새 덱의 첫 장부터(자동 전환 여부는 새 덱 크기로 autoRotates가 매 렌더 정한다).
  useEffect(() => {
    if (initialDeck === propsDeckRef.current) return;
    propsDeckRef.current = initialDeck;
    const next = adoptServerDeck(latestRef.current.deck, initialDeck, hiddenRef.current);
    if (next == null) return;
    cancelFade();
    resetElapsed();
    nextDeckRef.current = null;
    deckGenRef.current += 1;
    refreshedRef.current = false; // 이 덱도 다 빠지면 다시 한 번 서버에 그리게 한다
    // 카드가 언마운트되며 mouseleave·blur·메뉴 닫힘이 오지 않았을 수 있다 — 멈춤 상태가 새 덱에 남지 않게 함께 비운다.
    setHover(false);
    setFocusVisible(false);
    setMenuOpen(false);
    setDeck(next);
    setIndex(0);
  }, [initialDeck]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 한 칸 넘긴다(장당 시간 끝 · 이전·다음 버튼 · 좌우 화살표). 수동으로 넘겨도 자동 전환은 끄지 않는다(다시 켤 버튼이
   *  없다 — 스펙 §4) — 넘긴 카드의 장당 시간을 처음부터 센다.
   *  페이드 중에 또 누르면 대기 목표만 옮기고 타이머는 다시 걸지 않는다 — 끝나는 순간 그 목표로 간다(길게 눌러도 진행). */
  const go = useCallback(
    (delta: 1 | -1) => {
      if (size < 2) return;
      resetElapsed();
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

  // 장당 시간 — 남은 시간만큼 타이머 하나. 멈추면(정리) 흐른 시간을 elapsed에 쌓고, 풀리면 남은 시간만 기다린다(이어서).
  // 넘기면 resetElapsed가 epoch을 올려 이 정리가 옛 카드의 경과를 쌓지 않는다 → 페이드가 끝나 paused가 풀리면 새 카드는 0부터.
  // 장당 시간이 0 이하(잘못된 값)면 바로 넘긴다 — 멈춰 선 채 남지 않게. paused에는 "자동 없음"(autoRotates — 1장 포함)이 들어 있다.
  useEffect(() => {
    if (paused) return;
    const epoch = epochRef.current;
    const started = performance.now();
    const t = window.setTimeout(() => go(1), Math.max(0, dwell - elapsedRef.current));
    return () => {
      window.clearTimeout(t);
      if (epochRef.current === epoch) elapsedRef.current += Math.max(0, performance.now() - started);
    };
  }, [paused, dwell, go]);

  // 노출 기록 → (마지막 장이면) 다음 덱 미리 받기 — 탭이 보이고 카드가 뷰포트 안에 보이는 상태로 SEEN_MIN_MS. 카드가 바뀌거나
  // 탭이 숨거나 카드가 화면 밖으로 나가면 타이머를 버린다. 노출은 한 방문에 카드당 한 번. 미리 받기는 노출 기록의 응답 뒤에
  // 보낸다(seenPlan — 리뷰 I1).
  // 받기 실패·빈 덱·형식 오류는 버린다(deckOnWrap이 지금 덱을 다시 돈다).
  useEffect(() => {
    if (cardId === null || hidden) return;
    const plan = seenPlan({ cardId, sent: sentRef.current, noLog: noLogSet(), index: at, size, hasNext: nextDeckRef.current !== null, inView });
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
  }, [cardId, hidden, at, size, inView]);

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
    (id: string, action: MenuAction) => {
      const saved = apiCall(FEEDBACK_URL, "POST", { cardId: id, action });
      if (action === "dismiss") {
        // 그만 보기 — 이 방문의 덱(= 목록)에서 바로 뺀다(서버는 dismissed로 닫아 다음 덱에도 없다).
        const removed = deck.find((c) => c.id === id);
        cancelFade();
        dismissSavesRef.current.push(saved);
        void saved.then(() => {
          dismissSavesRef.current = dismissSavesRef.current.filter((p) => p !== saved);
        });
        hiddenRef.current.add(id);
        if (nextDeckRef.current) nextDeckRef.current = nextDeckRef.current.filter((c) => c.id !== id);
        const next = dropCard(deck, at, id);
        resetElapsed();
        setDeck(next.deck);
        setIndex(next.index);
        void saved.then((r) => {
          if (r.ok || !removed) return;
          // 저장되지 못했다 — 지금 자리에 되돌려 그 카드를 보이고 메타 줄에 실패 문구를 띄운다.
          hiddenRef.current.delete(id);
          const back = restoreCard(latestRef.current.deck, latestRef.current.at, removed);
          cancelFade();
          resetElapsed();
          setDeck(back.deck);
          setIndex(back.index);
          const n = feedbackNote(action, false);
          if (n) showNote(id, n);
        });
        return;
      }
      // 덜·더 보기 — 결과를 그 카드에 한 줄. 덜 보기가 저장되면 그 문구를 보인 뒤 다음 카드로(지금 카드를 더 붙잡지 않는다 —
      // 그 사이 카드가 이미 바뀌었으면 한 칸 더 넘기지 않는다). 더 보기의 배수는 다음 덱부터.
      void saved.then((r) => {
        const n = feedbackNote(action, r.ok);
        if (!n) return;
        const after = action === "less" && r.ok
          ? () => {
              if (latestRef.current.cardId === id) goRef.current(1);
            }
          : undefined;
        showNote(id, n, after);
      });
    },
    [at, deck, showNote],
  );

  // 둘 다 비었다 — 읽을 거리 덱이 없고(처음부터, 또는 이 방문에 그만 보기로 다 뺐다) 소식도 없다. 그만 보기로 빈 경우는 위 effect가
  // 서버에 다시 그리게 한다. 한쪽만 비면 다른 쪽은 그대로 그린다(카드만 · 목록만 — 둘 다 사실대로).
  if (card === null && news.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      {/* 캐러셀 표지(W3C APG Carousel)는 카드만 감싼다. 이름은 용어 표 한 벌(R9)의 영문("Spotlight") — 목록 section이
          한국어("서재 소식")라 두 영역이 보조기기의 영역 목록에서 구별된다(같은 이름이면 겹쳐 들린다). 카드 = slide, 목록은 형제. */}
      {card !== null && (
        <div ref={regionRef} role="region" aria-roledescription="carousel" aria-label={t("spotlight")} style={{ minWidth: 0 }}>
          <SpotlightCard
            card={card}
            index={at}
            total={size}
            now={now}
            live={liveMode({ auto, focusVisible })}
            fade={fade}
            note={note && note.cardId === card.id ? { text: note.text, tone: note.tone } : null}
            onPrev={() => go(-1)}
            onNext={() => go(1)}
            onOpen={onOpen}
            onFeedback={onFeedback}
            onHoverChange={setHover}
            onFocusVisibleChange={setFocusVisible}
            onMenuOpenChange={setMenuOpen}
            reducedMotion={reduced}
          />
        </div>
      )}
      <SpotlightList cards={news} now={now} onOpen={onOpen} />
    </div>
  );
}
