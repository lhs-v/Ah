"use client";

// 노트 앵커 PDF 오버레이(H-1d) — 정리 노트의 "근거 앵커"(원문 인용)를 리더 원문에 상시 밑줄로 표시한다.
// link-layer의 코퍼스 인용 마킹(§구현1)과 동형 패턴: getTextMap에서 quote 문자열을 재탐색 → rect들 →
// 오버레이 슬롯에 밑줄 span, registerPageRendered로 재렌더 시 재도색. 검증기가 저장한 page/yRatio는
// 문자-오프셋 근사라 신뢰하지 않고(스펙), 리더 textmap에서 quote를 직접 재탐색해 정밀 rect를 얻는다.
//
// ── 사용자 하이라이트와의 구별(스펙 요구 1) ──────────────────────────────────
// annotation-layer의 형광펜은 mix-blend multiply 배경색이다. 앵커는 그 블렌드·배경색을 절대 쓰지 않고
// 점선/파선 밑줄 + 섹션색으로만 표현한다(밑줄류 = link-layer 코퍼스 마킹과 동형, 형광펜 아님):
//   · exact → 실선에 가까운 점선 밑줄(2px, 섹션색)
//   · near  → 더 옅은 파선 밑줄(표현 변형이라 원문과 다를 수 있음 — 시각적으로 "근사"임을 알림)
//
// ── 섹션색(스펙 요구 3) ──────────────────────────────────────────────────────
// 같은 정리 섹션의 앵커끼리 같은 색(anchor-color.ts 결정론 매핑). ReaderAnchor.color가 프리컴퓨트값.
//
// ── 오버레이 슬롯 공유(link-layer·annotation-layer와 충돌 주의) ────────────────
// 세 레이어가 같은 .reader-overlay 슬롯을 공유한다. 각자 고유 클래스로 자기 노드만 관리한다:
//   annotation-layer: .ah-hl (형광펜 div, z-index 기본, pointerEvents:none)
//   link-layer:       .ah-link-layer (z-index 4, 개별 <a> pointerEvents:auto — 클릭 가로챔)
//   anchor-layer:     .ah-anchor-layer (z-index 2, pointerEvents:none — 순수 표시, 클릭·선택 불간섭)
// 앵커는 링크(z4)보다 아래(z2)라 링크 클릭을 방해하지 않고, 형광펜과 z가 겹쳐도 pointerEvents:none이라
// 상호작용 충돌이 없다(형광펜 클릭 히트테스트는 페이지 좌표 기반이라 이 레이어와 무관).

import { useEffect, useRef } from "react";
import type { TextMap, Rect } from "@/viewer/textmap";
import type { ReaderApi, PageRenderInfo } from "./reader";
import { hexWithAlpha, type ReaderAnchor } from "@/notes/anchor-color";

// ── 순수: quote → textmap 오프셋 재탐색 ──────────────────────────────────────
// textmap.flat은 개행만 공백으로 바꾸고 연속 공백은 보존한다(오프셋 보존이 rectsForRange의 전제).
// 그래서 quote의 공백 런을 \s+로 유연화한 정규식으로 flat(소문자)에서 찾는다(exact 경로). 정규식
// 메타문자는 이스케이프. near 경로(표현 변형)는 exact 실패가 정상이라, 실패 시 null → 밑줄 미표시.

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// D-1(오프셋 보존 제약): 저장측(verify-anchors)은 quote/page 텍스트에 dehyphenate를 직접 적용해 비교하면
// 되지만(match 판정만 하면 되므로 길이가 바뀌어도 무방), 여기(anchor-layer)는 textmap 오프셋으로 rect를
// 계산하므로 **원본 lowerFlat의 길이를 바꾸는 정규화를 쓸 수 없다**(dehyphenate는 문자를 지운다 → 오프셋
// 드리프트). 그래서 "같게 볼 것"의 규칙(하이픈=PDF 줄바꿈 분절)은 text-normalize.ts와 공유하되, 적용
// 방식은 "정규화된 문자열로 바꿔서 비교"가 아니라 "원본에서 그 등가 형태를 정규식으로 찾기"다: quote
// 토큰의 글자 사이마다 하이픈 갭을 선택적으로 허용해, quote가 "confidence"(깔끔)여도 원문이 "con-
// fidence"(줄바꿈 분절)면 찾는다.
//
// 저장측 dehyphenate는 -\s+(하이픈+공백 1개 이상)만 접합 대상으로 삼는다(복합어 "feed-forward" 보존
// 목적). 표시측은 갭을 (?:-\s*)?(공백 0개도 허용)로 더 넓힌다 — 실측(2026-07-25, SSD 논문 p.1/14/16을
// pdfjs-dist로 직접 열어 재현) 결과, buildTextMap의 줄 감지(sameLine, y좌표 겹침 기반 — hasEOL 미사용)가
// 이 문서의 줄바꿈 하이픈 지점에서 공백을 전혀 만들지 않았다("con-fidence"·"sys-tems"·"sim-ple" — 공백
// 0개). ingest 시점 추출물(pages 컬럼, unpdf)은 같은 지점에서 "con-\nfidence"로 공백이 살아있어 저장측
// dehyphenate가 정상 작동하지만, pdfjs 클라이언트 추출은 그 공백 신호를 보존하지 못하는 경우가 있다.
// 표시측이 목적(리더에서 밑줄 표시)을 달성하려면 이 실측 차이를 흡수해야 한다. 위험은 낮다 — 갭은
// 리터럴 "-" 문자가 그 위치에 실제로 있을 때만 소모되는 결정론적 체크이고(모호성 없음), quote 토큰이
// 온전한 단어인 한 우연히 무관한 하이픈 복합어와 글자 단위로 일치할 확률은 사실상 0에 가깝다. 그래도
// 방어적으로 과도하게 긴 토큰(가비지 추출물)은 글자 단위 관용을 건너뛴다(TOKEN_HYPHEN_TOLERANCE_MAX_LEN).
const TOKEN_HYPHEN_TOLERANCE_MAX_LEN = 60;

/** 토큰(quote의 공백 분할 단위) → 글자 사이 하이픈줄바꿈 관용을 심은 정규식 조각. */
function tokenPattern(tok: string): string {
  if (tok.length === 0 || tok.length > TOKEN_HYPHEN_TOLERANCE_MAX_LEN) return escapeRegExp(tok);
  return [...tok].map(escapeRegExp).join("(?:-\\s*)?");
}

/** quote를 textmap.flat(소문자)에서 찾아 [start,end) 오프셋 반환. 공백 런은 \s+로 유연화. 못 찾으면 null. */
export function findQuoteOffsets(lowerFlat: string, quote: string): { start: number; end: number } | null {
  const q = quote.trim();
  if (q.length < 3) return null;
  // 공백으로 토큰화 후 [-\s]*로 연결 — 토큰 사이 공백을 0개도 관용하고(glue), 하이픈 하나가 껴 있어도
  // 관용한다(예: quote가 "state of the art"인데 원문이 "state-of-the-art"). 리더 textmap은 hasEOL이
  // 아니라 y겹침(LINE_EPS)으로 줄바꿈을 추정하므로, 줄 여백이 먹히면 두 줄이 공백 없이 붙는다(glue).
  // \s+(1개 이상)는 이 경계에서 실패해 밑줄이 안 그려졌다(실사고 — probe 실측 exact 40%→100%, 위치
  // 드리프트 0). 토큰 내부는 tokenPattern이 하이픈줄바꿈 분절만 추가로 관용하고 그 외엔 원문 그대로라
  // 우연 매칭이 크게 늘지 않는다.
  const pattern = q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map(tokenPattern)
    .join("[-\\s]*");
  if (!pattern) return null;
  let re: RegExp;
  try {
    re = new RegExp(pattern);
  } catch {
    return null;
  }
  const m = re.exec(lowerFlat);
  if (!m) return null;
  return { start: m.index, end: m.index + m[0].length };
}

/** near 앵커(표현 변형)용: exact 정규식이 실패했을 때 quote 앞부분(선행 N토큰) 재시도로 시작 위치만 근사.
 *  표현이 조금 바뀌어도 도입부는 같은 경우가 많다 — 앞 6토큰으로 시작점을 잡고 quote 길이만큼 덮는다.
 *  그래도 못 찾으면 null. rect는 근사라 near는 파선으로 "정밀하지 않음"을 표기한다. */
export function findNearOffsets(lowerFlat: string, quote: string): { start: number; end: number } | null {
  const toks = quote.toLowerCase().split(/\s+/).filter(Boolean);
  if (toks.length < 3) return null;
  // 앞 4토큰만(도입부는 표현 변형에도 안정적인 편 — 6토큰은 5~6번째 단어가 바뀌면 놓친다).
  // 토큰 사이는 [-\s]*(glue·하이픈줄바꿈 관용 — findQuoteOffsets와 동일 사유).
  const head = toks.slice(0, Math.min(4, toks.length)).map(tokenPattern).join("[-\\s]*");
  let re: RegExp;
  try {
    re = new RegExp(head);
  } catch {
    return null;
  }
  const m = re.exec(lowerFlat);
  if (!m) return null;
  // quote의 대략 문자 길이만큼 덮되 flat 경계 클램프(정밀 rect는 아님 — near는 파선 근사).
  const approxLen = quote.replace(/\s+/g, " ").trim().length;
  return { start: m.index, end: Math.min(lowerFlat.length, m.index + Math.max(m[0].length, approxLen)) };
}

// ── 한 페이지 앵커 밑줄 도색 ──────────────────────────────────────────────────
// exact는 정규식 재탐색, near는 실패 시 근사 재탐색. 찾은 [start,end)의 rectsForRange(scale=1 CSS px)를
// W/H(scale=1 뷰포트)로 %화해 밑줄 span 배치. 형광펜과 달리 배경 없음 — border-bottom만.

const ANCHOR_LAYER_CLASS = "ah-anchor-layer";
const ANCHOR_NODE_CLASS = "ah-anchor-mark";

/** rect(scale=1 CSS px)를 오버레이 % 밑줄 span으로. 밑줄이므로 얇은 높이 + 하단 보더. data-* 로 펄스 대상 식별. */
function makeMarkSpan(
  rect: Rect,
  W: number,
  H: number,
  color: string,
  near: boolean,
  anchorKey: string,
  sectionKey: string,
  onClick: ((sectionKey: string) => void) | undefined,
): HTMLElement {
  const span = document.createElement("span");
  span.className = ANCHOR_NODE_CLASS;
  span.dataset.anchorKey = anchorKey;
  // H-1e 2차(PDF→개요 역점프): 밑줄 밴드가 속한 개요 섹션 key. 클릭 시 이 섹션으로 스크롤+펄스한다.
  span.dataset.sectionKey = sectionKey;
  span.style.position = "absolute";
  span.style.left = `${(rect.x / W) * 100}%`;
  span.style.width = `${(rect.w / W) * 100}%`;
  span.style.boxSizing = "border-box";
  span.style.transition = "filter 120ms, transform 120ms";
  // H-1d 검수(사용자 "점선이 너무 작아 안 보임"): 밑줄을 rect 하단 밴드로 키운다 — 글자 rect 하단
  // 22%를 덮는 낮은 색 밴드(글자 본체는 안 가림) + 굵은 밑줄. 형광펜(글자 전체 multiply 배경)과는
  // "글자 아래 밴드"라 명확히 구별. exact=실선 굵게, near=파선(표현 변형 신호).
  const bandH = Math.max(3, rect.h * 0.22);
  span.style.top = `${((rect.y + rect.h - bandH) / H) * 100}%`;
  span.style.height = `${(bandH / H) * 100}%`;
  // 밑줄 border는 진하게(가시성), 밴드 채움은 색 알파로 옅게(글자 아래만 — 형광펜 multiply 아님).
  span.style.borderBottom = near ? `2px dashed ${color}` : `2.5px solid ${color}`;
  span.style.background = hexWithAlpha(color, near ? 0.16 : 0.24);
  // ── PDF→개요 역점프(H-1e 2차): 밴드만 클릭 가능하게 ──────────────────────────
  // 밴드는 글자 rect 하단 22%(주로 baseline 아래 descender 공간)라 드래그 선택 시작점이 여기 떨어지는
  // 일이 드물다 → pointerEvents:auto로 클릭만 잡되, mousedown은 기본동작(선택 시작)을 막지 않는다
  // (preventDefault 안 함 — 텍스트 선택 회귀 방지). onClick 없으면 순수 표시(pointerEvents:none 유지).
  if (onClick) {
    span.style.pointerEvents = "auto";
    span.style.cursor = "pointer";
    span.title = "개요의 해당 섹션으로 이동";
    span.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick(sectionKey);
    });
  } else {
    span.style.pointerEvents = "none"; // 순수 표시 — 선택·클릭 불간섭(형광펜/링크와 충돌 방지)
  }
  return span;
}

export function AnchorLayer({
  api,
  anchors,
  enabled,
  registerPageRendered,
  onAnchorClick,
}: {
  api: ReaderApi;
  anchors: ReaderAnchor[];
  enabled: boolean;
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
  // 칩 클릭 강조(요구 2)는 register/unsub ref를 거치지 않는다 — 셸의 highlightAnchor가 pulseAnchorMarks를
  // 직접 호출한다(레이어는 마크에 data-anchor-key를 찍고 펄스 CSS만 주입하는 순수 소유자). StrictMode
  // 이중 마운트에서 self-nulling ref가 pulse fn을 noop로 덮는 사고를 원천 제거(실사고 이력).
  // H-1e 2차(PDF→개요 역점프): 밑줄 밴드 클릭 시 그 앵커의 개요 섹션 key를 넘긴다. 없으면 순수 표시(클릭 불가).
  onAnchorClick?: (sectionKey: string) => void;
}) {
  // 페이지별 앵커 그룹(page → 그 페이지 앵커들). anchors 변경 시 재계산.
  const apiRef = useRef(api);
  apiRef.current = api;
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  // onAnchorClick을 ref로 봐 클로저 스테일 방지(레이어는 마운트 1회 스윕·구독이므로 최신값을 .current로).
  const onAnchorClickRef = useRef(onAnchorClick);
  onAnchorClickRef.current = onAnchorClick;

  // 한 페이지의 앵커 밑줄을 그린다(재렌더 시 재호출 — 기존 자기 레이어는 지우고 다시). enabled=false면 비운다.
  // ── async 경합 가드(중복 레이어 스택 방지) ──────────────────────────────────
  // buildForPage는 getTextMap/pageSizeAt1을 await하므로 같은 페이지에 대해 동시 실행될 수 있다(초기
  // 스윕 + registerPageRendered 콜백 + anchors/enabled 효과). 이전 구현은 "기존 제거 → await → append"라
  // 두 실행이 모두 제거를 통과한 뒤 각자 append해 레이어가 중첩됐다(실측 15/57). 해결: 레이어 엘리먼트를
  // await 전에 동기 생성·부착하고(빈 컨테이너), 각 실행은 자기 레이어를 신원으로 삼는다. 나중 실행이
  // 동기 정리로 앞선 레이어를 제거하므로, 앞선 실행은 await 후 "내 레이어가 아직 붙어 있나"를 확인해
  // 아니면 중단(last-writer-wins). 이로써 한 오버레이엔 항상 최신 레이어 하나만 남는다.
  async function buildForPage(overlayEl: HTMLElement, pageNum: number) {
    // 동기 정리: 자기 레이어(다른 실행분 포함) 전부 제거(다른 레이어 클래스는 불간섭).
    overlayEl.querySelectorAll(`.${ANCHOR_LAYER_CLASS}`).forEach((n) => n.remove());
    if (!enabledRef.current) return;
    const pageAnchors = anchorsRef.current.filter((a) => a.page === pageNum);
    if (pageAnchors.length === 0) return;

    // 동기 부착: 이 실행이 소유하는 빈 레이어를 지금 붙인다(신원 확립 — 이후 경합 판정 기준).
    const layer = document.createElement("div");
    layer.className = ANCHOR_LAYER_CLASS;
    layer.style.position = "absolute";
    layer.style.inset = "0";
    layer.style.zIndex = "2"; // 형광펜 위·링크(z4) 아래. pointerEvents:none이라 상호작용 충돌 없음.
    layer.style.pointerEvents = "none";
    overlayEl.appendChild(layer);

    let tm: TextMap;
    let size: { width: number; height: number };
    try {
      tm = await apiRef.current.getTextMap(pageNum);
      size = await apiRef.current.pageSizeAt1(pageNum);
    } catch {
      layer.remove();
      return;
    }
    // await 사이: 페이지 해제·교체(overlay 불일치) 또는 나중 실행이 내 레이어를 제거했으면 중단.
    if (apiRef.current.getOverlay(pageNum) !== overlayEl || !layer.isConnected) {
      layer.remove();
      return;
    }
    const W = size.width || 1;
    const H = size.height || 1;

    pageAnchors.forEach((a) => {
      let offs = findQuoteOffsets(tm.lower, a.quote);
      // 재탐색 실패 시 도입부 근사(findNearOffsets)로 폴백 — near뿐 아니라 exact도 태운다. exact 앵커가
      // 리더측에서 실패하는 잔여 원인(하이픈 줄바꿈·unpdf↔pdfjs 토큰화 차이 등)을 근사 밑줄로 구제한다.
      // findNearOffsets는 못 잡으면 null이라 최악의 경우에도 "밑줄 없음"으로 되돌아갈 뿐 악화는 없다.
      let approx = a.match === "near";
      if (!offs) {
        offs = findNearOffsets(tm.lower, a.quote);
        approx = true; // 근사 재탐색으로 얻은 위치 — exact 앵커여도 파선으로 표기(정직: 위치가 근사).
      }
      if (!offs) return; // 그래도 실패 — 이 페이지에선 그리지 않음(칩은 여전히 클릭 점프 가능)
      const rects = tm.rectsForRange(offs.start, offs.end);
      // 앵커 식별 키(펄스 대상 매칭): page + quote 정규화. 같은 quote가 여러 rect(여러 줄)면 모두 같은 키.
      const anchorKey = `${pageNum}::${normalizeKey(a.quote)}`;
      for (const r of rects) {
        layer.appendChild(makeMarkSpan(r, W, H, a.color, approx, anchorKey, a.sectionKey, onAnchorClickRef.current));
      }
    });
  }

  // 전체 재도색(anchors·enabled 변경 시 — 현재 붙은 오버레이만).
  function repaintAll() {
    for (let n = 1; n <= apiRef.current.numPages; n++) {
      const overlay = apiRef.current.getOverlay(n);
      if (overlay) void buildForPage(overlay, n);
    }
  }

  // 렌더 스트림 구독 + 초기 스윕(link-layer 동형).
  useEffect(() => {
    repaintAll();
    const unsub = registerPageRendered((pageNum, info) => {
      void buildForPage(info.overlayEl, pageNum);
    });
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, registerPageRendered]);

  // anchors·enabled 변경 시 전체 재도색(캐시 없음 — 목록이 작고 재탐색이 저렴).
  useEffect(() => {
    repaintAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchors, enabled]);

  // 펄스 keyframes를 1회 주입(globals.css 미수정 — 레이어 자족). 펄스 적용은 셸의 highlightAnchor가
  // pulseAnchorMarks로 직접 수행한다(register/unsub ref 제거 — StrictMode noop 덮어쓰기 사고 회피).
  return <style>{PULSE_CSS}</style>;
}

// ── 칩 클릭 강조(요구 2): 펄스 적용 헬퍼 ──────────────────────────────────────
// 셸의 highlightAnchor가 직접 호출한다(레이어 내부 상태 불필요 — getOverlay + DOM만 있으면 됨).
// 칩 클릭은 jumpTo로 그 페이지를 스크롤해 오는데, 지연 렌더(스로틀)·오버레이 재생성·buildForPage의
// async(getTextMap) 때문에 클릭 직후엔 마크가 아직 없을 수 있다 → 마크가 나타날 때까지 짧게 폴링
// (최대 ~2s, 100ms 간격)한 뒤 펄스. reduced-motion이면 펄스 대신 잠깐 굵게(정적 강조)로 폴백(관례 가드).
// 반환: 진행 중 폴링을 취소하는 함수(연타 시 이전 폴링 취소용 — 셸이 보관).
export function pulseAnchorMarks(
  getOverlay: (page: number) => HTMLElement | null,
  page: number,
  quote: string,
): () => void {
  const key = `${page}::${normalizeKey(quote)}`;
  const sel = `.${ANCHOR_NODE_CLASS}[data-anchor-key="${cssEscape(key)}"]`;
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const applyPulse = (nodes: NodeListOf<HTMLElement>) => {
    nodes.forEach((n) => {
      if (reduce) {
        // 정적 강조: 잠깐 굵은 밑줄로(모션 없음).
        const prev = n.style.borderBottomWidth;
        n.style.borderBottomWidth = "4px";
        window.setTimeout(() => {
          n.style.borderBottomWidth = prev;
        }, 700);
      } else {
        n.classList.remove(ANCHOR_PULSE_CLASS);
        void n.offsetWidth; // reflow로 애니메이션 재시작(연타 대응)
        n.classList.add(ANCHOR_PULSE_CLASS);
        window.setTimeout(() => n.classList.remove(ANCHOR_PULSE_CLASS), 720);
      }
    });
  };
  const tryOnce = (): boolean => {
    const overlay = getOverlay(page);
    if (!overlay) return false; // 페이지 미렌더 — 재시도
    const nodes = overlay.querySelectorAll<HTMLElement>(sel);
    if (nodes.length === 0) return false; // 마크 아직 미생성(async build) — 재시도
    applyPulse(nodes);
    return true;
  };
  if (tryOnce()) return () => {}; // 즉시 성공(이미 렌더된 페이지)
  let ticks = 0;
  const iv = setInterval(() => {
    ticks++;
    if (tryOnce() || ticks >= 20) clearInterval(iv); // 성공 or 상한(20*100ms=2s)
  }, 100);
  return () => clearInterval(iv);
}

// 펄스: 밑줄 span을 짧게 부풀리고 빛나게(배경 없이 — 형광펜과 구별 유지). glow는 currentcolor 무관하게
// drop-shadow로(색은 border 색을 따라감). 700ms 1회.
const ANCHOR_PULSE_CLASS = "ah-anchor-pulse";
const PULSE_CSS = `
.${ANCHOR_NODE_CLASS}.${ANCHOR_PULSE_CLASS} {
  animation: ah-anchor-pulse 700ms ease-out 1;
}
@keyframes ah-anchor-pulse {
  0%   { filter: drop-shadow(0 0 0 rgba(255,255,255,0)); transform: scaleY(1); }
  30%  { filter: drop-shadow(0 1px 3px rgba(255,255,255,0.55)); transform: scaleY(2.2); }
  100% { filter: drop-shadow(0 0 0 rgba(255,255,255,0)); transform: scaleY(1); }
}
@media (prefers-reduced-motion: reduce) {
  .${ANCHOR_NODE_CLASS}.${ANCHOR_PULSE_CLASS} { animation: none; }
}
`;

// 펄스 대상 매칭 키 정규화(공백 정규화 + 소문자 — buildForPage와 펄스가 동일 규칙을 써야 매칭).
export function normalizeKey(quote: string): string {
  return quote.replace(/\s+/g, " ").trim().toLowerCase();
}

// CSS.escape 폴백(구형/SSR 방어) — 속성 셀렉터에 쓰는 키의 따옴표·역슬래시만 최소 이스케이프.
function cssEscape(s: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(s);
  return s.replace(/["\\]/g, "\\$&");
}
