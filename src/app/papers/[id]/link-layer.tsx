"use client";

// 뷰어 인용 팝오버의 링크 레이어 (§3.4 Step 1~3).
// 참조 구현 C:\Claude\Pdfreader\js\features\links.js (wireInternalLink·isInReferences·
// entryForPosition·buildLinkLayer)의 로직 시멘틱을 React/pdfjs-dist(4.4.168)로 포팅.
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

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { buildTextMap, type TextItem, type TextMap } from "@/viewer/textmap";
import { normalizeFingerprint } from "@/citations/structure";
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
    // 아주 짧은 제목 지문은 오탐 위험(§detect SHORT_FP 정신) — 6자 미만 단독 매칭 금지.
    if (titleFp.length < 6) continue;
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

// react-pdf-highlighter의 스크롤 컨테이너(.pdfViewer의 부모, overflow:auto)를 wrapper에서 찾는다.
// 컨테이너 클래스는 CSS 모듈 해시라 이름으로 못 잡으므로 .pdfViewer의 부모로 해석한다.
function resolveScroller(wrapper: HTMLElement): HTMLElement | null {
  const viewer = wrapper.querySelector<HTMLElement>(".pdfViewer");
  return (viewer?.parentElement as HTMLElement | null) ?? null;
}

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
  // 페이지별 textmap 캐시 · References 인덱스. 레이어 존재 여부는 DOM(.ah-link-layer)으로 판정.
  const tmCache = useRef<Map<number, TextMap>>(new Map());
  const refIndex = useRef<RefIndex>({ start: null });
  const refsScanned = useRef(false);
  const popoverRef = useRef<PopoverState | null>(null);
  popoverRef.current = popover;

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
      layer.appendChild(node);
    }
  }

  // 링크 클릭: 참고문헌 구간이면 팝오버, 아니면 기본 점프(Task 7이 미리보기로 확장).
  async function onLinkClick(ev: MouseEvent, node: HTMLElement, dest: string | unknown[]) {
    ev.preventDefault();
    await ensureRefsScanned();
    const loc = await resolveDest(pdfDocument, dest);
    if (!loc) return;
    const tm = await getTextMap(loc.pageNum);
    let pageHeight = 0;
    try {
      const page = await pdfDocument.getPage(loc.pageNum);
      pageHeight = page.getViewport({ scale: 1 }).height;
    } catch {
      pageHeight = 0;
    }
    const destY = loc.yRatio * pageHeight;
    const isCite = typeof dest === "string" && /^cite[._:]/i.test(dest);
    if (tm && (isCite || isInReferences(refIndex.current, loc.pageNum, destY))) {
      const rawEntry = extractEntryAt(tm, destY);
      const match = toPopoverMatch(rawEntry, references);
      const r = node.getBoundingClientRect();
      setPopover({ match, anchor: { left: r.left, bottom: r.bottom, top: r.top } });
    } else {
      // 참고문헌 구간이 아니면 이 태스크에선 기존 점프 유지(Task 7 미리보기 확장 자리).
      scrollToDest(loc);
    }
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

  // 새 문서로 교체되면 캐시·상태 초기화.
  useEffect(() => {
    tmCache.current.clear();
    refIndex.current = { start: null };
    refsScanned.current = false;
    setPopover(null);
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

  if (!popover) return null;
  return <CitationPopover state={popover} onClose={() => setPopover(null)} />;
}
