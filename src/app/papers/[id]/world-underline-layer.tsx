"use client";

// "세상의 밑줄" 오버레이(E-4 §5) — 리더 툴바 토글이 켜지면 paperReception.text(세상의 인용 문맥)를
// 본문에 퍼지 국소화해 은은한 teal 점선 밑줄로 표시한다. link-layer의 페이지 렌더 구독·오버레이 슬롯
// 패턴을 그대로 쓰되, 클릭·팝오버 없이 표시만 한다(pointer-events:none). 국소화 실패 문장은 조용히 생략.
//
// 시각 구분(플랜): 기존 인용 마킹은 링크 <a>의 border-bottom(금 실선/청록 점선, z=4·full α). 이 레이어는
// 본문 구절 위 별도 div의 아주 낮은 α 점선 밑줄(z=3 — 링크 레이어 아래)이라 타깃·불투명도가 겹치지 않는다.

import { useEffect, useRef, useState } from "react";
import type { ReaderApi, PageRenderInfo } from "./reader";
import { selectionToRects } from "@/viewer/annotations";
import { locateSentence, locateSentences, type LocateMap, type LocatedSentence } from "@/viewer/locate-text";

const LAYER_CLASS = "ah-world-underline";
const MARK_CLASS = "ah-world-mark";
// teal 점선(α 0.45→0.7, 07-17 — "점프해도 밑줄이 안 보인다" 시인성 상향. 여전히 링크 마킹(full α)보다 옅다).
const UNDERLINE_COLOR = "rgba(78, 206, 203, 0.7)";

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

// ── 세상의 밑줄 점프 리스트(07-17 사용자 "어디 그어졌는지 찾기 힘듦") ──────────────
// 토글 on일 때 우상단에 뜨는 패널: 배치된 세상 문장을 페이지 순으로 나열, 클릭 = 그 자리로 스크롤.
// 배치 판정은 레이어와 같은 locateSentence(locateSentences 배치판)라 "리스트의 항목 = 실제 밑줄"이
// 항상 일치한다. 전 페이지 텍스트맵을 1회 로드해 계산(문서당 1회 캐시 — 페이지 수십 장 규모라 저렴).
export function WorldUnderlinePanel({
  api, sentences, enabled, onClose,
}: {
  api: ReaderApi;
  sentences: string[];
  enabled: boolean;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<LocatedSentence[] | null>(null); // null=계산 중
  const computedRef = useRef(false);

  // 최초 on 시 1회 계산(문장·문서가 바뀌면 컴포넌트가 리마운트되는 구조 — paperId 단위 페이지라 안전).
  useEffect(() => {
    if (!enabled || computedRef.current) return;
    computedRef.current = true;
    let cancelled = false;
    (async () => {
      const maps: LocateMap[] = [];
      for (let n = 1; n <= api.numPages; n++) {
        try {
          const tm = await api.getTextMap(n);
          maps.push({ page: n, lower: tm.lower });
        } catch { /* 렌더 실패 페이지는 검색 대상에서 제외 */ }
      }
      if (cancelled) return;
      const { located } = locateSentences(sentences, maps);
      setEntries(located);
    })();
    return () => { cancelled = true; };
  }, [enabled, api, sentences]);

  if (!enabled) return null;

  // 클릭 = 해당 페이지의 문장 세로 위치(yRatio)로 스크롤 + 도착 지점 플래시(07-17 "가도 안 보인다").
  //   플래시: 대상 구절 rects 위에 teal 글로우 박스를 잠깐 띄웠다 1.6s 페이드 — 눈이 정확한 줄을 찾게 한다.
  const jump = async (e: LocatedSentence) => {
    try {
      const tm = await api.getTextMap(e.page);
      const size = await api.pageSizeAt1(e.page);
      const rects = selectionToRects(tm, e.start, e.end, size.width || 1, size.height || 1);
      const y = rects[0]?.y ?? 0;
      api.scrollToPage(e.page, Math.max(0, y - 0.04));
      // 스크롤로 페이지가 렌더된 뒤 오버레이에 플래시(600ms 대기 — smooth 스크롤·렌더 여유).
      window.setTimeout(() => {
        const overlay = api.getOverlay(e.page);
        if (!overlay) return;
        for (const rect of rects) {
          const div = document.createElement("div");
          div.style.cssText = `position:absolute;left:${rect.x * 100}%;top:${rect.y * 100}%;width:${rect.w * 100}%;height:${rect.h * 100}%;` +
            "background:rgba(78,206,203,0.28);box-shadow:0 0 10px rgba(78,206,203,0.5);border-radius:2px;pointer-events:none;z-index:5;transition:opacity 1.4s ease;";
          overlay.appendChild(div);
          window.setTimeout(() => { div.style.opacity = "0"; }, 200);
          window.setTimeout(() => div.remove(), 1700);
        }
      }, 600);
    } catch {
      api.scrollToPage(e.page, 0); // 폴백: 페이지 상단
    }
  };

  // 미배치 문장(본문과 verbatim 공유 구절 없음 — 실측 다수): 위치는 없지만 내용은 정보라 목록으로 읽게 한다.
  const locatedIdx = new Set((entries ?? []).map((e) => e.idx));
  const unlocated = entries == null ? [] : sentences.map((s, i) => ({ s, i })).filter(({ i }) => !locatedIdx.has(i));

  return (
    <div
      style={{
        position: "absolute", top: 44, right: 12, zIndex: 6, width: 320, maxWidth: "calc(100% - 24px)",
        maxHeight: "55%", overflowY: "auto", background: "rgba(12,16,32,0.97)", color: "var(--text)",
        border: "1px solid var(--border)", borderRadius: 8, padding: 8, fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
        <span style={{ color: "var(--accent-teal)", fontWeight: 600 }}>
          피인용 문맥 {sentences.length}
        </span>
        <span style={{ color: "var(--muted)", marginLeft: 6, fontSize: 11 }}>
          {entries ? `본문 배치 ${entries.length}` : "위치 찾는 중…"}
        </span>
        <button
          onClick={onClose}
          aria-label="닫기"
          style={{ marginLeft: "auto", background: "none", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 13 }}
        >
          ×
        </button>
      </div>
      {/* 배치된 문장: 클릭=점프(밑줄 위치로). p.N 앞머리. */}
      {entries?.map((e) => (
        <button
          key={`${e.idx}`}
          onClick={() => void jump(e)}
          style={{
            display: "flex", gap: 8, width: "100%", textAlign: "left", background: "none",
            border: "none", borderTop: "1px solid rgba(30,37,64,0.6)", color: "var(--text)",
            padding: "6px 2px", cursor: "pointer", lineHeight: 1.5,
          }}
        >
          <span style={{ color: "var(--accent-teal)", flexShrink: 0, fontSize: 11, width: 30 }}>p.{e.page}</span>
          <span
            style={{
              flex: 1, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
              overflow: "hidden", color: "#cbd2ea",
            }}
          >
            {e.sentence}
          </span>
        </button>
      ))}
      {/* 미배치 문장(07-17): 인용자들이 패러프레이즈해 본문과 공유 구절이 없는 다수 —
          위치는 없어도 "세상이 뭐라며 인용했나"는 정보라 읽기 전용으로 전량 노출. */}
      {unlocated.length > 0 && (
        <div style={{ borderTop: "1px solid rgba(30,37,64,0.6)", marginTop: 4, paddingTop: 6 }}>
          <div style={{ color: "var(--muted)", fontSize: 11, marginBottom: 4 }}>
            본문 위치 없음 {unlocated.length} — 표현이 달라 특정 구절에 못 앉힘
          </div>
          {unlocated.map(({ s, i }) => (
            <div
              key={i}
              style={{
                display: "flex", gap: 8, padding: "5px 2px", lineHeight: 1.5,
                borderTop: "1px solid rgba(30,37,64,0.35)",
              }}
            >
              <span style={{ flexShrink: 0, fontSize: 11, width: 30, color: "var(--muted)", opacity: 0.5 }}>·</span>
              <span
                style={{
                  flex: 1, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
                  overflow: "hidden", color: "var(--muted)",
                }}
                title={s}
              >
                {s}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
