"use client";

// "세상의 밑줄" 오버레이(E-4 §5) — 리더 툴바 토글이 켜지면 paperReception.text(세상의 인용 문맥)를
// 본문에 퍼지 국소화해 은은한 teal 점선 밑줄로 표시한다. link-layer의 페이지 렌더 구독·오버레이 슬롯
// 패턴을 그대로 쓰되, 클릭·팝오버 없이 표시만 한다(pointer-events:none). 국소화 실패 문장은 조용히 생략.
//
// 시각 구분(플랜): 기존 인용 마킹은 링크 <a>의 border-bottom(금 실선/청록 점선, z=4·full α). 이 레이어는
// 본문 구절 위 별도 div의 아주 낮은 α 점선 밑줄(z=3 — 링크 레이어 아래)이라 타깃·불투명도가 겹치지 않는다.

import { useEffect, useRef } from "react";
import type { ReaderApi, PageRenderInfo } from "./reader";
import { selectionToRects } from "@/viewer/annotations";
import { locateSentence, type LocateMap } from "@/viewer/locate-text";

const LAYER_CLASS = "ah-world-underline";
const MARK_CLASS = "ah-world-mark";
// 낮은 α teal 점선(플랜: teal 점선 1px·α 낮게). accent-teal(#4ececb) 계열을 rgba로 흐리게.
const UNDERLINE_COLOR = "rgba(78, 206, 203, 0.45)";

export function WorldUnderlineLayer({
  api,
  registerPageRendered,
  sentences,
  enabled,
}: {
  api: ReaderApi;
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
  sentences: string[];
  enabled: boolean;
}) {
  const apiRef = useRef(api);
  apiRef.current = api;
  const sentencesRef = useRef(sentences);
  sentencesRef.current = sentences;
  // 페이지별 국소화 결과 캐시(page → [{start,end}]) — 토글 재개 시 재계산 회피. 문서·문장 변경 시 클리어.
  const locatedRef = useRef<Map<number, { start: number; end: number }[]>>(new Map());

  // 한 페이지에 세상의 밑줄을 칠한다(enabled일 때만). 국소화는 페이지 텍스트맵 1회 조회로 문장들을 앉힌다.
  async function paintPage(overlayEl: HTMLElement, pageNum: number) {
    clearPage(overlayEl);
    if (!enabled) return;
    if (apiRef.current.getOverlay(pageNum) !== overlayEl) return;

    // 페이지 국소화 결과(캐시 우선). 각 문장을 이 페이지 스코프로만 찾는다(문장은 여러 페이지 후보 중
    // 이 페이지에 걸린 것만 표시 — locateSentence에 단일 페이지 맵을 준다).
    let ranges = locatedRef.current.get(pageNum);
    if (!ranges) {
      let tmLower: string;
      try {
        const tm = await apiRef.current.getTextMap(pageNum);
        tmLower = tm.lower;
      } catch {
        return;
      }
      const maps: LocateMap[] = [{ page: pageNum, lower: tmLower }];
      const found: { start: number; end: number }[] = [];
      for (const s of sentencesRef.current) {
        const hit = locateSentence(s, maps);
        if (hit) found.push({ start: hit.start, end: hit.end });
      }
      ranges = found;
      locatedRef.current.set(pageNum, found);
      // px→% 환산에 필요한 페이지 크기를 캐시 키에 함께 둘 필요는 없다(문장 오프셋만 캐시, 크기는 매 칠 조회).
    }
    if (ranges.length === 0) return;

    // 오프셋 범위 → rects(0~1). 페이지 크기(scale=1)로 정규화(annotation-layer와 동일 좌표계).
    let pw = 1;
    let ph = 1;
    let tm;
    try {
      tm = await apiRef.current.getTextMap(pageNum);
      const size = await apiRef.current.pageSizeAt1(pageNum);
      pw = size.width || 1;
      ph = size.height || 1;
    } catch {
      return;
    }
    // await 사이 페이지 교체 방어.
    if (apiRef.current.getOverlay(pageNum) !== overlayEl) return;

    const layer = ensureLayer(overlayEl);
    for (const r of ranges) {
      const rects = selectionToRects(tm, r.start, r.end, pw, ph);
      for (const rect of rects) {
        const div = document.createElement("div");
        div.className = MARK_CLASS;
        div.style.position = "absolute";
        div.style.left = `${rect.x * 100}%`;
        div.style.top = `${rect.y * 100}%`;
        div.style.width = `${rect.w * 100}%`;
        div.style.height = `${rect.h * 100}%`;
        div.style.borderBottom = `1px dashed ${UNDERLINE_COLOR}`;
        div.style.pointerEvents = "none"; // 표시 전용 — 본문 선택·링크 히트테스트 투과
        layer.appendChild(div);
      }
    }
  }

  function ensureLayer(overlayEl: HTMLElement): HTMLElement {
    let layer = overlayEl.querySelector<HTMLDivElement>(`.${LAYER_CLASS}`);
    if (!layer) {
      layer = document.createElement("div");
      layer.className = LAYER_CLASS;
      layer.style.position = "absolute";
      layer.style.inset = "0";
      layer.style.zIndex = "3"; // 링크 레이어(z=4) 아래 · 하이라이트 도색과 공존
      layer.style.pointerEvents = "none";
      overlayEl.appendChild(layer);
    }
    return layer;
  }

  function clearPage(overlayEl: HTMLElement) {
    overlayEl.querySelector(`.${LAYER_CLASS}`)?.remove();
  }

  // 문장 목록 변경(다른 논문) 시 국소화 캐시 무효화.
  useEffect(() => {
    locatedRef.current.clear();
  }, [sentences]);

  // 렌더 스트림 구독 + 초기 스윕(link-layer와 동형). enabled 변화 시 전 페이지 재칠(끄면 전부 제거).
  useEffect(() => {
    for (let n = 1; n <= api.numPages; n++) {
      const overlay = api.getOverlay(n);
      if (overlay) void paintPage(overlay, n);
    }
    const unsub = registerPageRendered((pageNum, info) => {
      void paintPage(info.overlayEl, pageNum);
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, registerPageRendered, enabled]);

  return null;
}
