"use client";

import { memo, useRef } from "react";
import { PdfLoader, PdfHighlighter, Highlight, Popup } from "react-pdf-highlighter";
import type { IHighlight, ScaledPosition } from "react-pdf-highlighter";
import "react-pdf-highlighter/dist/style.css";
import type { HighlightRow } from "./viewer-shell";
import type { ReferenceRow } from "@/citations/references-view";
import { LinkLayer } from "./link-layer";

// react-pdf-highlighter가 내장한 pdfjs-dist(4.4.168)와 같은 해석 경로의 워커를 쓴다
// PdfLoader가 workerSrc prop을 통해 직접 워커를 설정하므로 GlobalWorkerOptions 직접 설정 불필요
const workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

function toIHighlight(h: HighlightRow): IHighlight {
  return {
    id: h.id,
    position: h.position as unknown as ScaledPosition,
    content: { text: h.selectedText },
    comment: { text: h.comment ?? "", emoji: "" },
  };
}

// position이 손상된 행(수동 API 삽입 등)은 렌더링에서 제외 — 한 행 때문에 뷰어 전체가 죽지 않도록
function hasRenderablePosition(h: HighlightRow): boolean {
  const pos = h.position as { boundingRect?: unknown; rects?: unknown } | null;
  return Boolean(pos && typeof pos === "object" && pos.boundingRect && Array.isArray(pos.rects));
}

function PdfViewer({
  pdfUrl,
  highlights,
  references,
  onCreate,
  onSelect,
}: {
  pdfUrl: string;
  highlights: HighlightRow[];
  references: ReferenceRow[];
  onCreate: (input: { page: number; position: Record<string, unknown>; selectedText: string; comment?: string }) => void;
  onSelect: (id: string) => void;
}) {
  const ihighlights = highlights.filter(hasRenderablePosition).map(toIHighlight);
  // 인용 팝오버 링크 레이어가 .page DOM을 관찰·스크롤하기 위한 wrapper ref (§3.4).
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  return (
    <div ref={wrapperRef} style={{ position: "absolute", inset: 0 }}>
    <PdfLoader
      workerSrc={workerSrc}
      url={pdfUrl}
      beforeLoad={<div style={{ padding: "2rem" }}>PDF 불러오는 중…</div>}
    >
      {(pdfDocument) => (
        <>
        <PdfHighlighter
          pdfDocument={pdfDocument}
          enableAreaSelection={() => false}
          onScrollChange={() => {}}
          scrollRef={() => {}}
          // onSelectionFinished has 4 params in 8.0.0-rc.0: position, content, hideTipAndSelection, transformSelection
          onSelectionFinished={(position, content, hideTipAndSelection, _transformSelection) => (
            <button
              style={{ background: "#333", color: "#fff", padding: "4px 10px", borderRadius: 4 }}
              onClick={() => {
                onCreate({
                  page: position.pageNumber ?? 1,
                  position: position as unknown as Record<string, unknown>,
                  selectedText: content.text ?? "",
                });
                hideTipAndSelection();
              }}
            >
              하이라이트 저장
            </button>
          )}
          // highlightTransform receives T_ViewportHighlight (viewport Position coords, not ScaledPosition)
          highlightTransform={(highlight, _index, _setTip, _hideTip, _viewportToScaled, _screenshot, isScrolledTo) => (
            <Popup
              popupContent={<div style={{ padding: 4, fontSize: 12 }}>{highlight.comment?.text || "코멘트 없음"}</div>}
              onMouseOver={(content) => _setTip(highlight, () => content)}
              onMouseOut={_hideTip}
              key={highlight.id}
            >
              <div
                onClick={() => {
                  // 드래그 선택 직후 발생하는 click(mouseup 잔여)은 무시 — 저장 팁을 죽이지 않도록
                  const sel = typeof window !== "undefined" ? window.getSelection() : null;
                  if (sel && !sel.isCollapsed) return;
                  onSelect(String(highlight.id));
                }}
              >
                <Highlight
                  isScrolledTo={isScrolledTo}
                  position={highlight.position}
                  comment={highlight.comment}
                />
              </div>
            </Popup>
          )}
          highlights={ihighlights}
        />
        {/* 참고문헌 링크 인용 팝오버 — pdfDocument·wrapper ref·references 전달 (§3.4) */}
        <LinkLayer pdfDocument={pdfDocument} containerRef={wrapperRef} references={references} />
        </>
      )}
    </PdfLoader>
    </div>
  );
}

// 셸의 무관한 상태 변경(질문 입력 등)이 선택 팁을 리셋하지 않도록 props가 같으면 리렌더 생략
export default memo(PdfViewer);
