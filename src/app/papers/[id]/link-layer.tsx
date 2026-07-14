"use client";

// 뷰어 인용 팝오버의 링크 레이어 (§3.4 Step 1~3) + 참조 미리보기 (§3.5 1군 ③, Task 7).
// 참조 구현 C:\Claude\Pdfreader\js\features\links.js (wireInternalLink·isInReferences·
// entryForPosition·buildLinkLayer·showRegionPreview)의 로직 시멘틱을 React/pdfjs-dist(4.4.168)로 포팅.
//
// 참조 구현과 의도적으로 바꾼 지점(요약 — 상세는 각 함수 주석):
//  1) 페이지 관찰: 참조 구현은 자체 렌더러의 'page-rendered' 이벤트에 훅했다. 여기선
//     react-pdf-highlighter가 내부 PDFViewer로 그린 .page[data-page-number] DOM을
//     MutationObserver로 관찰해 렌더 완료 페이지마다 링크 레이어를 만든다(컴포넌트가
//     eventBus/ref를 노출하지 않으므로 DOM 관찰이 유일한 외부 훅 — 플랜 §Task6 Step1 명시).
//  2) 좌표: 참조 구현은 page.viewport1(scale 1) 픽셀을 % 로 환산했다. 여기선 실제 렌더된
//     페이지 div의 clientWidth/Height 대비 getViewport({scale:1}) 비율로 % 배치(줌 무관).
//  3) 참고문헌 판정·항목 추출: isInReferences/entryForPosition 시멘틱을 유지하되, textmap
//     (Task 5)로 목적지 페이지 텍스트를 인덱싱하고 목적지 y 이하 항목 텍스트를 추출한다.
//     hasEOL이 없으므로 "References" 헤딩은 줄 감지(textmap.text의 개행)로 판정한다.
//  4) 매칭: 참조 구현엔 없던 층. 추출 텍스트를 (a) [n] 번호 (b) 제목 지문 포함으로
//     ReferenceRow에 대응시킨다. references API가 상태·인용수로 재정렬하므로 [n] 인덱스
//     대응은 신뢰할 수 없다 → 지문 매칭을 1차로, [n]은 보조 힌트로만 쓴다(§Task6 주의).
//  5) 참조 미리보기(Task 7): 참고문헌 구간이 "아닌" 목적지(Figure/Table/식/섹션)는 320ms
//     호버 시 목적지 영역을 오프스크린 캔버스에 2x 렌더·크롭(최대 300px)해 dataURL 미니
//     프리뷰로 표시한다(showRegionPreview 동형). 클릭은 기존 점프 유지. 참조 구현과 바꾼 점:
//     (a) 참조 구현은 캔버스 노드를 캐시했으나(DOM 재부착) 여기선 React 렌더라 dataURL을
//         캐시한다(<img src>) — 상한 50 초과 시 clear(라우트 캐시 관례와 동형).
//     (b) 참조 구현엔 없던 렌더 취소: 호버 중 문서 교체·다음 호버가 겹치면 진행 중 RenderTask를
//         cancel하고 render().promise reject를 삼킨다(경합 방지).
//
// 게이트(Task 7): tsc 클린 · vitest 412 그린 · curl 스모크 논문 상세 200(dev :3000
// /papers/<id> 2건 200). 캔버스 미니 렌더의 육안 확인(호버 320ms·크롭 위치·마우스 아웃 제거)은
// 캔버스 수동 E2E 관행대로 사용자 E2E 목록으로 이관 — 여기선 렌더·좌표 산식을 참조 구현과 동형
// 유지하고 취소 경합만 보강했다.

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { buildTextMap, type TextItem, type TextMap } from "@/viewer/textmap";
import { normalizeFingerprint } from "@/citations/structure";
import { SHORT_FP } from "@/citations/detect";
import type { ReferenceRow } from "@/citations/references-view";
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

// ---------------- pdfjs 항목 → textmap TextItem (CSS 좌표) ----------------
// Task 5 인계: 호출부가 pdfjs 항목을 CSS 좌표(좌상단 원점, y = viewportHeight - tx[5] - h)로
// 변환해 넘겨야 textmap의 줄 감지가 맞는다. tx = item.transform (a,b,c,d,e,f).
type PdfTextItemLike = { str?: string; transform?: number[]; width?: number; height?: number };

function toCssTextItems(items: PdfTextItemLike[], viewportHeight: number): TextItem[] {
  const out: TextItem[] = [];
  for (const it of items) {
    if (typeof it.str !== "string") continue; // TextMarkedContent 등 제외
    const tx = it.transform ?? [1, 0, 0, 1, 0, 0];
    const h = it.height || Math.abs(tx[3]) || 8;
    const w = it.width || 0;
    const xPdf = tx[4];
    const yPdf = tx[5];
    out.push({ str: it.str, x: xPdf, y: viewportHeight - yPdf - h, w, h });
  }
  return out;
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
 * 를 한 항목으로 본다. firstRectFor(o)=rectsForRange(o,o+1)[0]?? null (Task 5 인계). */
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
 * 배열의 [0]=페이지 ref → getPageIndex, [1]={name:'XYZ'|...}, [2..]=좌표. */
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

// react-pdf-highlighter의 스크롤 컨테이너(.pdfViewer의 부모, overflow:auto)를 wrapper에서 찾는다.
// 컨테이너 클래스는 CSS 모듈 해시라 이름으로 못 잡으므로 .pdfViewer의 부모로 해석한다.
function resolveScroller(wrapper: HTMLElement): HTMLElement | null {
  const viewer = wrapper.querySelector<HTMLElement>(".pdfViewer");
  return (viewer?.parentElement as HTMLElement | null) ?? null;
}

// 호버 미리보기(§3.5 Task 7)의 화면 상태 — 앵커 근처 고정 미니 이미지.
type PreviewState = {
  dataUrl: string;
  pageNum: number;
  anchor: { left: number; bottom: number; top: number };
};

// ---------------- 컴포넌트 ----------------
export function LinkLayer({
  pdfDocument,
  containerRef,
  references,
}: {
  pdfDocument: PDFDocumentProxy;
  containerRef: React.RefObject<HTMLElement | null>;
  references: ReferenceRow[];
}) {
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  // 페이지별 textmap 캐시 · References 인덱스. 레이어 존재 여부는 DOM(.ah-link-layer)으로 판정.
  const tmCache = useRef<Map<number, TextMap>>(new Map());
  const refIndex = useRef<RefIndex>({ start: null });
  const refsScanned = useRef(false);
  const popoverRef = useRef<PopoverState | null>(null);
  popoverRef.current = popover;
  // 참조 미리보기 상태(참조 구현의 previewCache·hoverTimer·hovering 동형).
  const previewCache = useRef<Map<string, string>>(new Map()); // destKey -> dataURL
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRenderTask = useRef<RenderTask | null>(null);
  // 현재 호버 중인 앵커 — 320ms 지연 콜백/비동기 렌더 사이 마우스 아웃을 판정(참조 구현 hovering).
  const hoveringNode = useRef<HTMLElement | null>(null);

  // 목적지 페이지 textmap(캐시). CSS 좌표 변환은 toCssTextItems가 담당.
  async function getTextMap(pageNum: number): Promise<TextMap | null> {
    const hit = tmCache.current.get(pageNum);
    if (hit) return hit;
    try {
      const page = await pdfDocument.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const tm = buildTextMap(toCssTextItems(content.items as PdfTextItemLike[], viewport.height));
      tmCache.current.set(pageNum, tm);
      return tm;
    } catch {
      return null;
    }
  }

  // References 헤딩을 전 페이지에서 1회 스캔(참조 구현 parseReferences의 헤딩 탐색 동형).
  // 큰 문서에서 전 페이지 getTextContent는 비싸므로 뒤에서부터(서지는 문서 끝) 스캔한다.
  async function ensureRefsScanned() {
    if (refsScanned.current) return;
    refsScanned.current = true;
    const n = pdfDocument.numPages;
    const from = Math.max(1, Math.ceil(n / 2)); // 후반부만(서지는 문서 끝)
    for (let p = from; p <= n; p++) {
      const tm = await getTextMap(p);
      if (!tm) continue;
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

  // 한 페이지의 링크 오버레이를 만든다(참조 구현 buildLinkLayer 동형).
  async function buildForPage(pageDiv: HTMLElement, pageNum: number) {
    // 이미 이 pageDiv에 레이어가 살아있으면 재구성 생략. pdfjs가 재렌더로 레이어를 지웠거나
    // 페이지 div가 교체됐으면(레이어 부재) 다시 만든다(좌표는 %라 줌 무관).
    if (pageDiv.querySelector(".ah-link-layer")) return;
    let page;
    let annots;
    try {
      page = await pdfDocument.getPage(pageNum);
      annots = await page.getAnnotations();
    } catch {
      return;
    }
    const viewport = page.getViewport({ scale: 1 });
    const W = viewport.width;
    const H = viewport.height;
    // 오버레이 컨테이너(페이지 div 자식, 절대배치). 페이지 div는 position:relative(pdfjs).
    let layer = pageDiv.querySelector<HTMLDivElement>(".ah-link-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "ah-link-layer";
      layer.style.position = "absolute";
      layer.style.inset = "0";
      layer.style.zIndex = "4"; // 하이라이트 레이어(3) 위 — 클릭 가로채기
      layer.style.pointerEvents = "none"; // 개별 <a>만 이벤트 수신
      pageDiv.appendChild(layer);
    }
    for (const a of annots as Array<Record<string, unknown>>) {
      if (a.subtype !== "Link") continue;
      // 내부 dest 보유만 우리 레이어가 가로챈다. 외부 URL(a.url)은 기존 pdfjs annotationLayer가
      // 처리하므로 건드리지 않는다(중복 오버레이 금지 — 플랜 §Task6 Step1).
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
      // 참조 미리보기(Task 7): 320ms 호버 → 참고문헌이 아닌 목적지면 영역 미니 렌더(mouseenter/leave 동형).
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
    const loc = await resolveDest(pdfDocument, dest);
    if (!loc) return null;
    let pageHeight = 0;
    try {
      const page = await pdfDocument.getPage(loc.pageNum);
      pageHeight = page.getViewport({ scale: 1 }).height;
    } catch {
      pageHeight = 0;
    }
    const destY = loc.yRatio * pageHeight;
    const isCite = typeof dest === "string" && /^cite[._:]/i.test(dest);
    const inReferences = isCite || isInReferences(refIndex.current, loc.pageNum, destY);
    return { loc, destY, inReferences };
  }

  // 링크 클릭: 참고문헌 구간이면 팝오버, 아니면 기존 점프(참조 미리보기는 호버 전용 — Task 7).
  async function onLinkClick(ev: MouseEvent, node: HTMLElement, dest: string | unknown[]) {
    ev.preventDefault();
    const c = await classifyDest(dest);
    if (!c) return;
    if (c.inReferences) {
      const tm = await getTextMap(c.loc.pageNum);
      if (!tm) return;
      const rawEntry = extractEntryAt(tm, c.destY);
      const match = toPopoverMatch(rawEntry, references);
      const r = node.getBoundingClientRect();
      setPopover({ match, anchor: { left: r.left, bottom: r.bottom, top: r.top } });
    } else {
      // 참고문헌 구간이 아니면 클릭은 기존 점프 유지(참조 구현 pushHistory+jumpToPage 동형).
      scrollToDest(c.loc);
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
        page = await pdfDocument.getPage(c.loc.pageNum);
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

  // 목적지로 스크롤 — react-pdf-highlighter의 스크롤 컨테이너를 직접 스크롤(내부 scrollTo 미노출).
  function scrollToDest(loc: DestLoc) {
    const wrapper = containerRef.current;
    if (!wrapper) return;
    const scroller = resolveScroller(wrapper);
    const pageDiv = wrapper.querySelector<HTMLElement>(`.page[data-page-number='${loc.pageNum}']`);
    if (!scroller || !pageDiv) return;
    const target = pageDiv.offsetTop + loc.yRatio * pageDiv.clientHeight - 40;
    scroller.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }

  // 페이지 DOM 관찰 — 렌더된 .page 마다 링크 레이어 부착.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    function scan() {
      const pages = container!.querySelectorAll<HTMLElement>(".page[data-page-number]");
      pages.forEach((pageDiv) => {
        const num = Number(pageDiv.dataset.pageNumber);
        if (!num) return;
        // 텍스트/캔버스 레이어가 실제로 렌더된 페이지만(빈 껍데기 제외).
        if (!pageDiv.querySelector(".textLayer") && !pageDiv.querySelector("canvas")) return;
        void buildForPage(pageDiv, num);
      });
    }

    scan();
    const mo = new MutationObserver(() => scan());
    mo.observe(container, { childList: true, subtree: true });
    return () => mo.disconnect();
    // pdfDocument·references 변경 시 재구성(문서 교체·데이터 도착).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfDocument, references, containerRef]);

  // 새 문서로 교체되면 캐시·상태 초기화. 진행 중 미리보기 렌더가 있으면 취소(경합 방지 — refs만
  // 참조해 exhaustive-deps 청정). 참조 구현 document-loaded 핸들러의 previewCache.clear() 동형.
  useEffect(() => {
    tmCache.current.clear();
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
  }, [pdfDocument]);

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
