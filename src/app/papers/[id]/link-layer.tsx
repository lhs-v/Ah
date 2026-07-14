"use client";

// 뷰어 인용 팝오버의 링크 레이어 (§3.4 Step 1~3) + 참조 미리보기 (§3.5 1군 ③).
// 참조 구현 C:\Claude\Pdfreader\js\features\links.js (wireInternalLink·isInReferences·
// entryForPosition·buildLinkLayer·showRegionPreview)의 로직 시멘틱을 React/pdfjs-dist(4.4.168)로 포팅.
//
// ── 리더 전환(§3.6 Task 4) ──────────────────────────────────────────────────
// D-2r 이전엔 react-pdf-highlighter가 그린 .page[data-page-number] DOM을 MutationObserver로
// 관찰하고, 페이지 텍스트를 자체 캐시(toCssTextItems→buildTextMap)로 인덱싱했다. 리더 2.0
// (src/app/papers/[id]/reader.tsx = pdfjs 직접 구동)으로 교체하며 다음으로 재배선한다:
//  1) 페이지 관찰: MutationObserver → reader의 onPageRendered 스트림 구독(registerPageRendered).
//     렌더된 페이지마다 넘어오는 오버레이 슬롯(.reader-overlay)에 링크 레이어를 붙인다.
//  2) textmap: 자체 tmCache·toCssTextItems 삭제 → api.handle.getTextMap(n) 사용(이미 CSS 좌표 ·
//     핸들이 페이지별 캐시를 소유 — 오버레이들이 동일 좌표계·캐시 공유. 이중 변환 금지).
//  3) 스크롤: 자체 스크롤 컨테이너 해석(resolveScroller) 삭제 → api.scrollToPage(page, yRatio).
//  4) dest 해석: 명명/explicit dest는 문서 레벨(getDestination·getPageIndex)이라 api.handle.doc으로 푼다.
//
// 참조 구현과 의도적으로 바꾼 지점(요약):
//  - 좌표: rect는 page.viewport1(scale 1) 픽셀을 %로 환산해 오버레이에 배치(줌 무관 — 신 코어도 동일 관례).
//  - 참고문헌 판정·항목 추출: isInReferences/entryForPosition 시멘틱 유지. hasEOL이 없으므로
//    "References" 헤딩은 textmap.text의 줄 감지(개행)로 판정한다.
//  - 매칭: 추출 텍스트를 (a) [n] 번호 (b) 제목 지문 포함으로 ReferenceRow에 대응(§Task6 주의:
//    references API가 상태·인용수로 재정렬 → [n] 인덱스 불신, 지문 매칭 1차).
//  - 참조 미리보기: 참고문헌이 "아닌" 목적지는 320ms 호버 시 목적지 영역을 오프스크린 2x 렌더·크롭
//    (최대 300px)해 dataURL 미니 프리뷰로. 진행 중 RenderTask는 문서 교체·다음 호버 시 cancel(경합 방지).
//
// 게이트(Task 4): tsc 클린 · vitest 그린(link-matching 불변) · curl 논문 상세 200. 캔버스 미니
// 렌더의 육안 확인(호버 320ms·크롭 위치·마우스 아웃 제거)은 캔버스 수동 E2E 관행대로 사용자 E2E로 이관.

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { TextMap } from "@/viewer/textmap";
import { normalizeFingerprint } from "@/citations/structure";
import { SHORT_FP } from "@/citations/detect";
import type { ReferenceRow } from "@/citations/references-view";
import type { ReaderApi, PageRenderInfo } from "./reader";
import { CitationPopover, type PopoverState, type PopoverMatch } from "./citation-popover";

// ---------------- 순수 매칭 헬퍼 (테스트 가능 · pdfjs/DOM 무관) ----------------

/** 추출 텍스트 선두의 [n] 마커 번호(참조 구현 parseReferences의 [n] 파싱과 동형 부분). */
export function leadingRefNumber(text: string): number | null {
  const m = /^\s*\[(\d{1,3})\]/.exec(text);
  return m ? Number(m[1]) : null;
}

/** 추출한 참고문헌 항목 텍스트를 ReferenceRow에 매칭한다.
 * 전략(플랜 §Task6): references API는 상태·인용수로 재정렬하므로 배열 인덱스=[n] 가정이
 * 깨진다 → 제목 지문 포함을 1차 키로 쓰고(최장 일치 우선 = 더 특이한 제목 우선), 실패 시
 * null. [n] 번호는 여러 후보가 동률일 때의 타이브레이커로만(원본 순서 미보존이라 인덱스
 * 직접 대응은 금지) — 여기선 지문 유일성이 이미 강하므로 번호는 로깅/보조 용도.
 * detect.ts의 normalizeFingerprint를 재사용해 OCR/줄바꿈 잡음에 관용적. */
export function matchReference(rawEntryText: string, rows: ReferenceRow[]): ReferenceRow | null {
  const entryFp = normalizeFingerprint(rawEntryText);
  if (!entryFp) return null;
  let best: ReferenceRow | null = null;
  let bestLen = 0;
  for (const r of rows) {
    if (!r.citedTitle) continue;
    const titleFp = normalizeFingerprint(r.citedTitle);
    // detect.ts SHORT_FP와 단일 원천(§2.1 오탐 폭탄 방지) — 짧은/일반 제목은 팝오버에서 식별 불가로 강등.
    if (titleFp.length < SHORT_FP) continue;
    if (entryFp.includes(titleFp) && titleFp.length > bestLen) {
      best = r;
      bestLen = titleFp.length;
    }
  }
  return best;
}

/** 추출 텍스트를 팝오버 매칭 결과로 승격 — 매칭 실패면 원문 그대로 unidentified. */
export function toPopoverMatch(rawEntryText: string, rows: ReferenceRow[]): PopoverMatch {
  const row = matchReference(rawEntryText, rows);
  if (row) return { kind: "row", row };
  return { kind: "unidentified", rawText: rawEntryText.replace(/\s+/g, " ").trim().slice(0, 600) };
}

// ---------------- 참고문헌 인덱스 (isInReferences·entryForPosition 동형) ----------------
type RefIndex = {
  start: { pageNum: number; y: number } | null; // References 헤딩 위치(CSS y)
};

const REF_HEADING = /^(references|bibliography|참고\s?문헌)\s*$/i;

/** 목적지 페이지의 textmap에서 References 헤딩 이후인지 판정(참조 구현 isInReferences 동형). */
function isInReferences(idx: RefIndex, pageNum: number, y: number): boolean {
  if (!idx.start) return false;
  if (pageNum < idx.start.pageNum) return false;
  if (pageNum === idx.start.pageNum && y < idx.start.y - 4) return false;
  return true;
}

/** 목적지 y에서 시작해 다음 항목 머리 전까지의 텍스트 블록을 추출(entryForPosition 동형).
 * 참조 구현은 [n] 마커로 항목을 분리했지만, 여기선 목적지 y가 곧 항목 시작이므로 그 항목의
 * 첫 아이템부터 (a) 다음 [n] 마커 또는 (b) 넉넉한 길이(900자, 참조 구현 상한과 동일) 전까지
 * 를 한 항목으로 본다. */
function extractEntryAt(tm: TextMap, y: number): string {
  // 목적지 y에 가장 가까운(그 이상 아래에서 첫) 아이템의 오프셋을 시작점으로.
  let startOffset = 0;
  let bestDy = Infinity;
  for (const it of tm.items) {
    const dy = Math.abs(it.y - y);
    // 목적지 y 근처에서 시작 — 링크 dest는 항목 첫 줄 근처를 가리킨다.
    if (it.y >= y - 6 && dy < bestDy) {
      bestDy = dy;
      startOffset = it.start;
    }
  }
  const flat = tm.flat;
  const from = Math.min(startOffset, flat.length);
  // 다음 항목 머리: 시작 이후 첫 [n] 마커(선두 마커 자신은 건너뛴다).
  const rest = flat.slice(from);
  let end = Math.min(rest.length, 900);
  const nextMarker = /\[\d{1,3}\]/g;
  let m: RegExpExecArray | null;
  while ((m = nextMarker.exec(rest)) !== null) {
    if (m.index > 2) {
      end = m.index;
      break;
    }
  }
  return rest.slice(0, end).replace(/\s+/g, " ").trim();
}

// ---------------- dest 해석 ----------------
type DestLoc = { pageNum: number; yRatio: number };

/** 링크 annotation의 dest(문자열 명명 또는 explicit 배열)를 페이지·yRatio로 해석.
 * 참조 구현 App.resolveDest 동형: 명명 dest는 getDestination으로 explicit 배열을 얻고,
 * 배열의 [0]=페이지 ref → getPageIndex, [1]={name:'XYZ'|...}, [2..]=좌표. 문서 레벨 호출이라
 * pdf(=api.handle.doc)를 받는다. */
async function resolveDest(pdf: PDFDocumentProxy, dest: string | unknown[]): Promise<DestLoc | null> {
  try {
    let arr: unknown[] | null;
    if (typeof dest === "string") arr = await pdf.getDestination(dest);
    else arr = dest;
    if (!arr || arr.length === 0) return null;
    const ref = arr[0] as { num: number; gen: number } | number;
    let pageIndex: number;
    if (typeof ref === "number") pageIndex = ref;
    else pageIndex = await pdf.getPageIndex(ref as never);
    const pageNum = pageIndex + 1;
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    // XYZ dest: arr[3] = y(top, PDF 좌표). 없으면 페이지 상단(yRatio 0).
    const yPdf = typeof arr[3] === "number" ? (arr[3] as number) : viewport.height;
    const yTop = viewport.height - yPdf; // CSS 상단 기준
    const yRatio = Math.max(0, Math.min(1, yTop / viewport.height));
    return { pageNum, yRatio };
  } catch {
    return null;
  }
}

// ---------------- 영역 미리보기 렌더 (showRegionPreview 동형) ----------------
// 미리보기 박스 폭(px) — 참조 구현 boxW=410과 동형(크롭 캔버스 CSS 폭 100%로 축소 표시).
const PREVIEW_BOX_W = 410;
// 크롭 최대 높이(CSS px) — 참조 구현 300px. 2x 렌더이므로 픽셀상 600.
const PREVIEW_MAX_H = 300;
const PREVIEW_CACHE_CAP = 50; // 라우트 캐시 관례와 동형: 상한 초과 시 clear.

/** dest를 캐시 키로 정규화(참조 구현 showRegionPreview의 key = 문자열 dest 또는 JSON). */
function destKey(dest: string | unknown[]): string {
  return typeof dest === "string" ? dest : JSON.stringify(dest);
}

/** 목적지 페이지를 2x 렌더 후 목적지 y 주변을 크롭해 dataURL 반환(showRegionPreview 렌더부 동형).
 * 참조 구현과 바꾼 점: 캔버스가 아니라 dataURL을 만든다(React <img>). renderScale·cropH·cropY
 * 산식은 참조 구현 그대로. onTask로 진행 중 RenderTask를 노출해 호출부가 취소할 수 있게 한다. */
async function renderRegionDataUrl(
  page: PDFPageProxy,
  yRatio: number,
  onTask: (t: RenderTask | null) => void,
): Promise<string | null> {
  const base = page.getViewport({ scale: 1 });
  const renderScale = (PREVIEW_BOX_W / base.width) * 2; // 2x 선명도(참조 구현 동일)
  const viewport = page.getViewport({ scale: renderScale });
  const full = document.createElement("canvas");
  full.width = Math.ceil(viewport.width);
  full.height = Math.ceil(viewport.height);
  const ctx = full.getContext("2d", { alpha: false });
  if (!ctx) return null;
  const task = page.render({ canvasContext: ctx, viewport });
  onTask(task);
  try {
    await task.promise; // 취소되면 reject → catch로 흘러 null 반환
  } catch {
    return null;
  } finally {
    onTask(null);
  }
  // 대상 y 주변 크롭(참조 구현 산식: cropH = min(H, 300*2), cropY = yRatio*H - 30 클램프).
  const cropH = Math.min(full.height, PREVIEW_MAX_H * 2);
  let cropY = yRatio * full.height - 30;
  cropY = Math.max(0, Math.min(cropY, full.height - cropH));
  const crop = document.createElement("canvas");
  crop.width = full.width;
  crop.height = cropH;
  const cctx = crop.getContext("2d");
  if (!cctx) return null;
  cctx.drawImage(full, 0, cropY, full.width, cropH, 0, 0, full.width, cropH);
  return crop.toDataURL("image/png");
}

// 호버 미리보기(§3.5)의 화면 상태 — 앵커 근처 고정 미니 이미지.
type PreviewState = {
  dataUrl: string;
  pageNum: number;
  anchor: { left: number; bottom: number; top: number };
};

// ---------------- 컴포넌트 ----------------
// 리더 2.0 계약: api(ReaderApi — handle.getTextMap/handle.doc/getOverlay/scrollToPage)와
// registerPageRendered(셸 fan-out 구독 등록)만으로 동작한다. 팝오버·미리보기·매칭은 불변.
export function LinkLayer({
  api,
  references,
  registerPageRendered,
}: {
  api: ReaderApi;
  references: ReferenceRow[];
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
}) {
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  // References 인덱스. textmap은 핸들 캐시(api.handle.getTextMap) — 자체 tmCache 폐기.
  const refIndex = useRef<RefIndex>({ start: null });
  const refsScanned = useRef(false);
  const popoverRef = useRef<PopoverState | null>(null);
  popoverRef.current = popover;
  // 최신 references를 이벤트 콜백이 보게(구독은 1회 등록, 데이터는 나중 도착).
  const referencesRef = useRef(references);
  referencesRef.current = references;
  const apiRef = useRef(api);
  apiRef.current = api;
  // 참조 미리보기 상태(참조 구현의 previewCache·hoverTimer·hovering 동형).
  const previewCache = useRef<Map<string, string>>(new Map()); // destKey -> dataURL
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRenderTask = useRef<RenderTask | null>(null);
  // 현재 호버 중인 앵커 — 320ms 지연 콜백/비동기 렌더 사이 마우스 아웃을 판정(참조 구현 hovering).
  const hoveringNode = useRef<HTMLElement | null>(null);

  // References 헤딩을 전 페이지에서 1회 스캔(참조 구현 parseReferences의 헤딩 탐색 동형).
  // 큰 문서에서 전 페이지 getTextContent는 비싸므로 뒤에서부터(서지는 문서 끝) 스캔한다.
  async function ensureRefsScanned() {
    if (refsScanned.current) return;
    refsScanned.current = true;
    const handle = apiRef.current.handle;
    const n = handle.numPages;
    const from = Math.max(1, Math.ceil(n / 2)); // 후반부만(서지는 문서 끝)
    for (let p = from; p <= n; p++) {
      let tm: TextMap;
      try {
        tm = await handle.getTextMap(p);
      } catch {
        continue;
      }
      // 줄 시작 헤딩: textmap.text는 줄 감지로 개행을 넣는다 → 줄 단위로 검사.
      const lines = tm.text.split("\n");
      let offset = 0;
      for (const line of lines) {
        if (REF_HEADING.test(line.trim())) {
          const it = tm.itemAt(offset);
          refIndex.current.start = { pageNum: p, y: it ? it.y : 0 };
          return;
        }
        offset += line.length + 1; // +1 for the \n
      }
    }
  }

  // 한 페이지의 링크 오버레이를 만든다(참조 구현 buildLinkLayer 동형). overlayEl = reader의
  // .reader-overlay 슬롯(pointer-events:none · 절대배치). 이미 붙어 있으면 재구성 생략(리더가
  // 페이지 해제 시 overlayEl.innerHTML을 비우므로 재렌더 시 다시 만들어진다 — 좌표는 %라 줌 무관).
  async function buildForPage(overlayEl: HTMLElement, pageNum: number) {
    if (overlayEl.querySelector(".ah-link-layer")) return;
    const handle = apiRef.current.handle;
    let page: PDFPageProxy;
    let annots;
    try {
      page = await handle.getPage(pageNum);
      annots = await page.getAnnotations();
    } catch {
      return;
    }
    // 렌더 콜백과 실제 부착 사이 페이지가 해제·언마운트됐으면 중단(경합 방지 — 리더가 슬롯을 교체/비움).
    if (apiRef.current.getOverlay(pageNum) !== overlayEl) return;
    const viewport = page.getViewport({ scale: 1 });
    const W = viewport.width;
    const H = viewport.height;
    // 오버레이 안에 링크 레이어 컨테이너(절대배치). 개별 <a>만 pointerEvents:auto.
    let layer = overlayEl.querySelector<HTMLDivElement>(".ah-link-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "ah-link-layer";
      layer.style.position = "absolute";
      layer.style.inset = "0";
      layer.style.zIndex = "4"; // 하이라이트 도색(오버레이 내부) 위 — 클릭 가로채기
      layer.style.pointerEvents = "none"; // 개별 <a>만 이벤트 수신
      overlayEl.appendChild(layer);
    }
    for (const a of annots as Array<Record<string, unknown>>) {
      if (a.subtype !== "Link") continue;
      // 내부 dest 보유만 우리 레이어가 가로챈다. 외부 URL(a.url)은 미표시(리더 코어엔 pdfjs
      // annotationLayer가 없으므로 중복 위험은 없지만, 내부 점프 팝오버가 본 레이어의 책임이다).
      const dest = a.dest as string | unknown[] | undefined;
      if (a.url || !dest) continue;
      const rect = a.rect as number[] | undefined;
      if (!rect || rect.length < 4) continue;
      const [x1, y1, x2, y2] = rect;
      const left = Math.min(x1, x2);
      const width = Math.abs(x2 - x1);
      const topPdf = Math.max(y1, y2);
      const height = Math.abs(y2 - y1);
      const top = H - topPdf; // PDF(하단 원점) → CSS(상단 원점)
      const node = document.createElement("a");
      node.href = "#";
      node.style.position = "absolute";
      node.style.left = `${(left / W) * 100}%`;
      node.style.top = `${(top / H) * 100}%`;
      node.style.width = `${(width / W) * 100}%`;
      node.style.height = `${(height / H) * 100}%`;
      node.style.pointerEvents = "auto";
      node.style.cursor = "pointer";
      node.setAttribute("data-ah-internal-link", "1");
      node.addEventListener("click", (ev) => void onLinkClick(ev, node, dest));
      // 참조 미리보기: 320ms 호버 → 참고문헌이 아닌 목적지면 영역 미니 렌더(mouseenter/leave 동형).
      node.addEventListener("mouseenter", () => onLinkEnter(node, dest));
      node.addEventListener("mouseleave", () => onLinkLeave(node));
      layer.appendChild(node);
    }
  }

  // dest를 해석해 "참고문헌 구간 여부"까지 판정(참조 구현 wireInternalLink의 isCite||isInReferences
  // 분기를 클릭·호버가 공유하도록 추출). loc·해석된 destY·참고문헌 여부를 함께 돌려준다.
  async function classifyDest(
    dest: string | unknown[],
  ): Promise<{ loc: DestLoc; destY: number; inReferences: boolean } | null> {
    await ensureRefsScanned();
    const handle = apiRef.current.handle;
    const loc = await resolveDest(handle.doc, dest);
    if (!loc) return null;
    let pageHeight = 0;
    try {
      const page = await handle.getPage(loc.pageNum);
      pageHeight = page.getViewport({ scale: 1 }).height;
    } catch {
      pageHeight = 0;
    }
    const destY = loc.yRatio * pageHeight;
    const isCite = typeof dest === "string" && /^cite[._:]/i.test(dest);
    const inReferences = isCite || isInReferences(refIndex.current, loc.pageNum, destY);
    return { loc, destY, inReferences };
  }

  // 링크 클릭: 참고문헌 구간이면 팝오버, 아니면 기존 점프(참조 미리보기는 호버 전용).
  async function onLinkClick(ev: MouseEvent, node: HTMLElement, dest: string | unknown[]) {
    ev.preventDefault();
    const c = await classifyDest(dest);
    if (!c) return;
    if (c.inReferences) {
      let tm: TextMap;
      try {
        tm = await apiRef.current.handle.getTextMap(c.loc.pageNum);
      } catch {
        return;
      }
      const rawEntry = extractEntryAt(tm, c.destY);
      const match = toPopoverMatch(rawEntry, referencesRef.current);
      const r = node.getBoundingClientRect();
      setPopover({ match, anchor: { left: r.left, bottom: r.bottom, top: r.top } });
    } else {
      // 참고문헌 구간이 아니면 클릭은 기존 점프 유지(참조 구현 pushHistory+jumpToPage 동형).
      apiRef.current.scrollToPage(c.loc.pageNum, c.loc.yRatio);
    }
  }

  // 진행 중 렌더를 취소하고 320ms 타이머를 정리(문서 교체·다음 호버·마우스 아웃 공통 처리).
  function cancelPreviewWork() {
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    if (activeRenderTask.current) {
      activeRenderTask.current.cancel(); // render().promise가 reject → renderRegionDataUrl이 null 반환
      activeRenderTask.current = null;
    }
  }

  // 호버 진입: 참조 구현 mouseenter 동형 — 320ms 뒤 참고문헌이 아니면 영역 미리보기를 띄운다.
  function onLinkEnter(node: HTMLElement, dest: string | unknown[]) {
    hoveringNode.current = node;
    cancelPreviewWork();
    hoverTimer.current = setTimeout(() => {
      void showPreviewFor(node, dest);
    }, 320); // 참조 구현과 동일 지연
  }

  // 호버 이탈: 타이머·진행 렌더 취소 후 미리보기 제거(참조 구현 mouseleave 동형).
  function onLinkLeave(node: HTMLElement) {
    if (hoveringNode.current === node) hoveringNode.current = null;
    cancelPreviewWork();
    setPreview(null);
  }

  // 320ms 경과 후 실제 미리보기 렌더·표시. 참고문헌 목적지는 미리보기 대상이 아니다(호버는 무시 —
  // 참고문헌은 클릭 팝오버 담당). 캐시 히트면 즉시, 아니면 2x 렌더·크롭해 dataURL 캐시.
  async function showPreviewFor(node: HTMLElement, dest: string | unknown[]) {
    const c = await classifyDest(dest);
    // 비동기 사이 마우스가 이 링크를 떠났으면 중단(참조 구현 !hovering 가드 동형).
    if (!c || hoveringNode.current !== node) return;
    if (c.inReferences) return; // 참고문헌은 호버 미리보기 비대상(클릭 팝오버가 담당)
    const key = destKey(dest);
    let dataUrl = previewCache.current.get(key) ?? null;
    if (!dataUrl) {
      let page: PDFPageProxy;
      try {
        page = await apiRef.current.handle.getPage(c.loc.pageNum);
      } catch {
        return;
      }
      dataUrl = await renderRegionDataUrl(page, c.loc.yRatio, (t) => {
        activeRenderTask.current = t;
      });
      // 렌더 취소(다음 호버·문서 교체)·실패면 null → 표시하지 않는다.
      if (!dataUrl || hoveringNode.current !== node) return;
      // 캐시 상한 초과 시 clear(라우트 캐시 관례와 동형 — 참조 구현은 무제한 Map).
      if (previewCache.current.size >= PREVIEW_CACHE_CAP) previewCache.current.clear();
      previewCache.current.set(key, dataUrl);
    }
    if (hoveringNode.current !== node) return;
    const r = node.getBoundingClientRect();
    setPreview({ dataUrl, pageNum: c.loc.pageNum, anchor: { left: r.left, bottom: r.bottom, top: r.top } });
  }

  // ---------------- reader 렌더 스트림 구독 + 초기 스윕 ----------------
  // MutationObserver 대체 — registerPageRendered로 렌더된 페이지마다 링크 레이어 부착.
  // 구독 등록 이전에 이미 렌더된 페이지는 getOverlay로 훑어 초기 부착(annotation-layer repaintAll 관례 동형).
  useEffect(() => {
    for (let n = 1; n <= api.numPages; n++) {
      const overlay = api.getOverlay(n);
      if (overlay) void buildForPage(overlay, n);
    }
    const unsub = registerPageRendered((pageNum, info) => {
      void buildForPage(info.overlayEl, pageNum);
    });
    return unsub;
    // api 교체(문서 변경) 또는 구독 등록 함수 변경 시 재구독.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, registerPageRendered]);

  // 새 문서(api 교체)로 바뀌면 참고문헌 인덱스·미리보기 캐시·상태 초기화(경합 방지).
  // 참조 구현 document-loaded 핸들러의 previewCache.clear() 동형. refs만 참조해 exhaustive-deps 청정.
  useEffect(() => {
    refIndex.current = { start: null };
    refsScanned.current = false;
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    if (activeRenderTask.current) {
      activeRenderTask.current.cancel();
      activeRenderTask.current = null;
    }
    previewCache.current.clear();
    hoveringNode.current = null;
    setPopover(null);
    setPreview(null);
  }, [api]);

  // 외부 클릭·Esc 로 팝오버 닫기(참조 구현 pointerdown/keydown 동형).
  useEffect(() => {
    function onDown(e: PointerEvent) {
      if (!popoverRef.current) return;
      const t = e.target as Element | null;
      // 팝오버 내부 또는 내부 링크 클릭이면 유지(링크 클릭은 새 팝오버를 연다).
      if (t?.closest("[data-citation-popover]") || t?.closest("[data-ah-internal-link]")) return;
      setPopover(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPopover(null);
    }
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (!popover && !preview) return null;
  return (
    <>
      {popover && <CitationPopover state={popover} onClose={() => setPopover(null)} />}
      {preview && <RegionPreview state={preview} />}
    </>
  );
}

// ---------------- 참조 미리보기 패널 (showRegionPreview 표시부 동형) ----------------
// 앵커(링크) 아래(공간 없으면 위)에 뷰포트 경계 클램프 배치 — CitationPopover.place와 동형 산식.
// 참조 구현은 <canvas>를 직접 붙였으나 여기선 dataURL <img>(캐시가 dataURL이므로). pointerEvents
// none — 미리보기는 순수 표시이며 마우스 이벤트는 아래 링크가 계속 받아야 mouseleave가 온다.
function RegionPreview({ state }: { state: PreviewState }) {
  const IMG_W = 410; // 참조 구현 boxW=410 동형(크롭 캔버스를 이 폭으로 축소 표시)
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;
  const w = Math.min(IMG_W, vw - 24);
  const left = Math.min(Math.max(12, state.anchor.left - 30), vw - w - 12);
  // 최대 높이 300px(참조 구현) + 라벨 여유. 아래 공간 부족 시 위로.
  let top = state.anchor.bottom + 8;
  if (top + 320 > vh - 16) top = Math.max(10, state.anchor.top - 328);
  return (
    <div
      data-region-preview
      style={{
        position: "fixed",
        left,
        top,
        zIndex: 2147483000,
        width: w,
        background: "rgba(12,16,32,0.98)",
        border: "1px solid #26304e",
        borderRadius: 10,
        boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
        padding: 6,
        boxSizing: "border-box",
        pointerEvents: "none", // 아래 링크가 mouseleave를 받도록 이벤트 투과
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={state.dataUrl}
        alt={`p.${state.pageNum} 미리보기`}
        style={{ display: "block", width: "100%", maxHeight: PREVIEW_MAX_H, objectFit: "cover", borderRadius: 6 }}
      />
      <div style={{ fontSize: 11, color: "#7683ab", marginTop: 4, textAlign: "right" }}>p.{state.pageNum} 미리보기</div>
    </div>
  );
}
