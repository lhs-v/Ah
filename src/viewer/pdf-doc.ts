// 뷰어 코어 — pdfjs-dist(4.4.168) 직접 구동. 리더 2.0의 문서 로드·페이지 렌더 기반.
// 참조 구현 C:\Claude\Pdfreader\js\app.js(loadDocument·_setDocument·renderPage·_buildIndex·
// getTextMap)와 pdfjs.js(openDocument·workerSrc)의 로직 시멘틱을 React/pdfjs-dist로 포팅.
//
// 참조 구현과 의도적으로 다른 지점(상세는 각 함수 주석):
//  1) 워커 로더: 참조는 vendor 사본(../vendor/pdfjs)을 썼다. 여기선 기존 pdf-viewer.tsx가 쓰던
//     것과 같은 해석 경로 — pdfjs-dist/build/pdf.worker.min.mjs를 GlobalWorkerOptions.workerSrc로
//     설정한다(react-pdf-highlighter가 내부에서 쓰던 워커와 동일 번들 → 버전 어긋남 없음).
//  2) 페이지 렌더 스케줄: 참조는 IntersectionObserver + rootMargin으로 가시 페이지를 감지했다.
//     여기선 순수 함수 visibleWindow/renderQueue(스크롤 계산식·이진탐색)로 분리한다 —
//     테스트 가능성 우선(플랜 §Task2: 순수부만 TDD, DOM/pdfjs는 수동 E2E). reader.tsx의 스크롤
//     핸들러가 이 두 함수를 호출해 렌더/해제 목록을 얻는다.
//  3) textmap CSS 좌표 변환 승격: 참조/link-layer는 소비자(link-layer.toCssTextItems)가 pdfjs
//     항목을 CSS 좌표(y = viewportH - tx[5] - h)로 바꿔 buildTextMap에 넘겼다. 플랜은 이 변환
//     책임을 여기(getTextMap)로 승격 — 오버레이(Task 4의 link-layer, Task 3의 annotation-layer)가
//     동일 캐시·동일 좌표계를 공유한다. 페이지별 캐시(Map)는 참조 App.pages[].textMap 동형.
//  4) RenderTask 취소: 같은 페이지에 렌더가 진행 중이면 새 렌더 전에 cancel한다(link-layer의
//     activeRenderTask.cancel + RenderingCancelledException 삼킴 패턴 재사용). 참조 renderPage는
//     p.renderTask 존재 시 조기 반환했으나, 줌/스케일 변경 재렌더를 위해 취소-후-재시작로 바꾼다.

import type {
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from "pdfjs-dist";
import { getDocument, GlobalWorkerOptions, TextLayer } from "pdfjs-dist";
import { buildTextMap, type TextItem, type TextMap } from "@/viewer/textmap";

// ---------------- 순수 스케줄러(테스트 대상 · pdfjs/DOM 무관) ----------------

/** 가시 페이지 창을 이진탐색으로 구한다(±pad, 0-베이스 포함 인덱스).
 * pageTops[i] = i번째 페이지 상단 y(스크롤 좌표), pageHeights[i] = 높이.
 * 가시 판정: 페이지 하단 > scrollTop(위 경계 통과) 그리고 상단 < scrollTop+viewportH(아래 경계 전).
 * 그 뒤 앞뒤로 pad만큼 넓히고 [0, n-1]로 클램프. 페이지가 없으면 빈 창 {first:0,last:-1}.
 * (참조 IntersectionObserver rootMargin 대체 — 산식으로 옮겨 테스트 가능.) */
export function visibleWindow(
  scrollTop: number,
  viewportH: number,
  pageTops: number[],
  pageHeights: number[],
  pad = 2,
): { first: number; last: number } {
  const n = pageTops.length;
  if (n === 0) return { first: 0, last: -1 };
  const bottomEdge = scrollTop + viewportH;

  // 첫 가시 페이지: 하단(top+height)이 scrollTop을 지난 첫 인덱스(이진탐색 — tops 단조증가 전제).
  let lo = 0;
  let hi = n - 1;
  let firstVisible = n; // 못 찾으면 n(가시 없음)
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pageTops[mid] + pageHeights[mid] > scrollTop) {
      firstVisible = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  // 마지막 가시 페이지: 상단이 아래 경계 전인 마지막 인덱스(이진탐색).
  lo = 0;
  hi = n - 1;
  let lastVisible = -1; // 못 찾으면 -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pageTops[mid] < bottomEdge) {
      lastVisible = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // 아무 페이지도 겹치지 않으면(문서가 완전히 화면 밖) 가장 가까운 쪽으로 폴백.
  if (firstVisible > lastVisible) {
    const anchor = Math.max(0, Math.min(n - 1, lastVisible >= 0 ? lastVisible : firstVisible - 1));
    firstVisible = anchor;
    lastVisible = anchor;
  }

  const first = Math.max(0, firstVisible - pad);
  const last = Math.min(n - 1, lastVisible + pad);
  return { first, last };
}

/** 현재 렌더된 페이지 집합과 원하는 창으로 새로 렌더할/해제할 페이지를 산출한다.
 * render = [first..last] 중 current에 없는 것, release = current 중 창 밖인 것.
 * 빈 창(last < first)이면 render=[], release=current 전체(참조 _maybeUnload 일괄판.) */
export function renderQueue(
  current: Set<number>,
  want: { first: number; last: number },
): { render: number[]; release: number[] } {
  const render: number[] = [];
  const release: number[] = [];
  for (let i = want.first; i <= want.last; i++) {
    if (!current.has(i)) render.push(i);
  }
  for (const i of current) {
    if (i < want.first || i > want.last) release.push(i);
  }
  return { render, release };
}

// ---------------- pdfjs 항목 → textmap TextItem(CSS 좌표) ----------------
// link-layer.toCssTextItems에서 승격. tx = item.transform(a,b,c,d,e,f). PDF는 하단 원점이므로
// CSS 상단 원점으로: y = viewportHeight - tx[5] - h. TextMarkedContent(str 없음)는 제외.
type PdfTextItemLike = { str?: string; transform?: number[]; width?: number; height?: number };

function toCssTextItems(items: PdfTextItemLike[], viewportHeight: number): TextItem[] {
  const out: TextItem[] = [];
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const tx = it.transform ?? [1, 0, 0, 1, 0, 0];
    const h = it.height || Math.abs(tx[3]) || 8;
    const w = it.width || 0;
    const xPdf = tx[4];
    const yPdf = tx[5];
    out.push({ str: it.str, x: xPdf, y: viewportHeight - yPdf - h, w, h });
  }
  return out;
}

// ---------------- 워커 설정(모듈 1회) ----------------
// 기존 pdf-viewer.tsx와 동일 해석 경로. GlobalWorkerOptions는 getDocument 직접 호출용.
// 브라우저에서만 설정(SSR에서 import.meta.url 워커 해석 회피).
if (typeof window !== "undefined" && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
}

// ---------------- 문서 핸들 ----------------
export type PdfDocHandle = {
  numPages: number;
  /** 원본 문서 프록시. dest 해석(getDestination·getPageIndex)은 문서 레벨이라
   *  link-layer가 이 접근자로 명명/explicit dest를 페이지·좌표로 푼다(Task 4 인계). */
  doc: PDFDocumentProxy;
  /** 페이지 프록시(pdfjs 1-베이스). 내부 캐시. */
  getPage(n: number): Promise<PDFPageProxy>;
  /** 페이지별 textmap(CSS 좌표). 캐시 — 오버레이들이 공유(참조 App.pages[].textMap 동형). */
  getTextMap(n: number): Promise<TextMap>;
  /** 페이지를 canvas에 렌더(scale = CSS px/‌PDF 단위). 진행 중 같은 페이지 렌더는 취소 후 재시작. */
  renderPage(n: number, canvas: HTMLCanvasElement, scale: number): Promise<PDFPageProxy>;
  /** scale=1 뷰포트 크기(레이아웃 선계산용 — 페이지 비율 placeholder). */
  pageSizeAt1(n: number): Promise<{ width: number; height: number }>;
  destroy(): void;
};

/** 문서를 연다(참조 openDocument 동형 — isEvalSupported 유지).
 *
 * standardFontDataUrl 주의(§3.6 Task 4 전환에서 확인): rph 제거 전에는 pdfjs가 rph 내부에서
 * 구동돼 base-14 폰트 데이터가 그 번들 경로로 해석됐다. 이제 pdfjs를 직접 구동하는데,
 * `new URL("pdfjs-dist/standard_fonts/", import.meta.url)`는 Turbopack이 "디렉터리"를 모듈로
 * 해석하려다 빌드 실패한다(개별 파일만 에셋으로 방출 가능 · pdfjs는 런타임에 디렉터리 베이스에
 * 폰트 파일명을 이어붙임). 옵션을 생략하면 pdfjs는 시스템 폴백 폰트로 base-14를 렌더한다(경고만,
 * 크래시 없음). 대부분 논문 PDF는 폰트를 임베드하므로 영향은 base-14 미임베드 문서에 한정 ·
 * 텍스트 레이어/선택은 무관. 완전 충실도는 후속으로 standard_fonts를 public/에 복사해 정적 제공. */
export async function openDocument(url: string): Promise<PdfDocHandle> {
  const pdf: PDFDocumentProxy = await getDocument({
    url,
    isEvalSupported: false,
  }).promise;

  const pageCache = new Map<number, PDFPageProxy>();
  const tmCache = new Map<number, TextMap>();
  // 페이지별 진행 중 RenderTask(link-layer의 activeRenderTask 패턴 — 페이지 단위로 확장).
  const renderTasks = new Map<number, RenderTask>();

  async function getPage(n: number): Promise<PDFPageProxy> {
    const hit = pageCache.get(n);
    if (hit) return hit;
    const page = await pdf.getPage(n);
    pageCache.set(n, page);
    return page;
  }

  async function getTextMap(n: number): Promise<TextMap> {
    const hit = tmCache.get(n);
    if (hit) return hit;
    const page = await getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    // CSS 좌표 변환 책임을 여기로 승격(§의도적 차이 3) — buildTextMap은 CSS 좌표 TextItem을 받는다.
    const tm = buildTextMap(toCssTextItems(content.items as PdfTextItemLike[], viewport.height));
    tmCache.set(n, tm);
    return tm;
  }

  async function pageSizeAt1(n: number): Promise<{ width: number; height: number }> {
    const page = await getPage(n);
    const v = page.getViewport({ scale: 1 });
    return { width: v.width, height: v.height };
  }

  async function renderPage(
    n: number,
    canvas: HTMLCanvasElement,
    scale: number,
  ): Promise<PDFPageProxy> {
    // 같은 페이지 렌더가 진행 중이면 취소(줌/재렌더 경합 — link-layer cancel 패턴).
    const prev = renderTasks.get(n);
    if (prev) {
      prev.cancel();
      renderTasks.delete(n);
    }
    const page = await getPage(n);
    const viewport = page.getViewport({ scale });
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return page;
    const task = page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    renderTasks.set(n, task);
    try {
      await task.promise;
    } catch (e) {
      // 취소는 정상 흐름(다음 렌더가 진행) — 그 외만 경고.
      if ((e as { name?: string })?.name !== "RenderingCancelledException") {
        console.warn("렌더 실패 p." + n, e);
      }
    } finally {
      if (renderTasks.get(n) === task) renderTasks.delete(n);
    }
    return page;
  }

  function destroy(): void {
    for (const t of renderTasks.values()) {
      try {
        t.cancel();
      } catch {
        // 이미 완료/취소된 태스크
      }
    }
    renderTasks.clear();
    pageCache.clear();
    tmCache.clear();
    try {
      void pdf.destroy();
    } catch {
      // 이미 파괴됨
    }
  }

  return {
    numPages: pdf.numPages,
    doc: pdf,
    getPage,
    getTextMap,
    renderPage,
    pageSizeAt1,
    destroy,
  };
}

// reader.tsx가 pdfjs TextLayer를 렌더할 때 재사용(문서 핸들과 같은 pdfjs 번들 보장).
export { TextLayer };
export type { PDFPageProxy };
