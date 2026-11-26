"use client";

/**
 * 방문 비콘(스포트라이트 스펙 §7 "방문 기록" · SP4) — 상세 페이지 6곳(논문·개념·태스크·저자·기관·벤치마크 — R1)에 꽂는
 * 보이지 않는 부품. 탭이 보이는 상태가 이어서 SEEN_MIN_MS(2초 — 노출 기록과 같은 문턱, R6)면 POST /api/visits 1회.
 * 이 계수가 "안 가본 곳"(발견 갈래 ×1.15)·거리 요인·목록 "가 본 것 흐림"의 재료다 — 개인 신호가 거의 없는 지금
 * "무엇을 열어 봤나"가 가장 싼 관심 신호다.
 *
 * 규칙: 숨은 채 열리면 보일 때부터 센다. 2초 전에 숨으면 버리고 다시 보일 때 처음부터(누적은 "보는 중"의 증거가 아니다).
 * 보낸 뒤에는 듣기를 멈춘다(한 방문 1회). 언마운트면 정리. po:nolog 창이면 아무것도 걸지 않는다(no-log.ts).
 * 같은 부품이 다른 대상으로 다시 그려지면(상세 → 상세 클라 이동) effect가 kind·id로 다시 돌아 새 대상도 1회 센다.
 * 실패는 삼킨다: 계수기 하나 때문에 화면에 오류를 띄울 일이 아니고, 다음 방문이 다시 센다.
 * 보내기는 apiCall(fetch) — 페이지가 보이는 중에 나가는 요청이라 sendBeacon(닫힐 때용)이 필요 없다.
 *
 * 타이머 판정은 startVisitBeacon(환경 주입)으로 뺐다 — 테스트 환경(node)이 effect를 돌리지 않아 가짜 시계로 이 함수를 본다.
 * 부품은 그 함수를 실제 document·localStorage·apiCall에 묶기만 한다(auto-refresh.tsx와 같은 보임 판정).
 * tab(2026-11-26 — 논문 탭 열람): 논문 탭 바가 보이는 탭을 넘기면 같은 규칙(2초)으로 그 탭을 1회 센다 — 탭을 바꾸면 effect가 다시 돌아 새 탭을
 * 처음부터 센다(2초 전에 바꾼 탭은 세지 않는다). 본문에 tab이 실려 /api/visits가 상세 방문 대신 탭 계수기를 올린다.
 */
import { useEffect } from "react";
import { apiCall } from "@/app/api-call";
import { noLogSet } from "@/app/no-log";
import { SEEN_MIN_MS, type SubjectKind } from "@/spotlight/kinds";
import type { PaperTab } from "@/papers/tabs";

export type BeaconEnv = {
  isVisible: () => boolean;
  /** visibilitychange 구독 — 돌려주는 함수가 구독 해제다. */
  onVisibilityChange: (cb: () => void) => () => void;
  noLog: () => boolean;
  send: () => void;
};

/** 돌려주는 함수 = 정리(언마운트). 보낸 뒤·정리 뒤 어느 쪽이 먼저 와도 안전하다(해제는 여러 번 불러도 된다). */
export function startVisitBeacon(env: BeaconEnv, ms: number = SEEN_MIN_MS): () => void {
  if (env.noLog()) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const disarm = () => {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  // 이미 걸려 있으면 다시 걸지 않는다 — 보이는 중에 온 중복 알림이 셈을 처음부터 되돌리거나 타이머를 둘로 만들지 않게.
  const arm = () => {
    if (done || timer != null || !env.isVisible()) return;
    timer = setTimeout(() => {
      timer = null;
      done = true;
      unsubscribe();
      env.send();
    }, ms);
  };
  const unsubscribe = env.onVisibilityChange(() => (env.isVisible() ? arm() : disarm()));
  arm();
  return () => {
    disarm();
    unsubscribe();
  };
}

/** external은 서재 밖 논문이라 상세 페이지가 없다(/api/visits도 받지 않는다). tab은 논문(kind paper)의 탭 바만 넘긴다. */
export function VisitBeacon(props: { kind: Exclude<SubjectKind, "external">; id: string; tab?: PaperTab }): null {
  const { kind, id, tab } = props;
  useEffect(
    () =>
      startVisitBeacon({
        isVisible: () => document.visibilityState === "visible",
        onVisibilityChange: (cb) => {
          document.addEventListener("visibilitychange", cb);
          return () => document.removeEventListener("visibilitychange", cb);
        },
        noLog: noLogSet,
        send: () => {
          void apiCall("/api/visits", "POST", tab == null ? { kind, id } : { kind, id, tab });
        },
      }),
    [kind, id, tab],
  );
  return null;
}
