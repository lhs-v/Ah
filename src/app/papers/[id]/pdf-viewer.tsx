"use client";

import { PdfLoader, PdfHighlighter, Highlight, Popup } from "react-pdf-highlighter";
import type { IHighlight, ScaledPosition } from "react-pdf-highlighter";
import "react-pdf-highlighter/dist/style.css";
import type { HighlightRow } from "./viewer-shell";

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

export default function PdfViewer({
  pdfUrl,
  highlights,
  onCreate,
  onSelect,
}: {
  pdfUrl: string;
  highlights: HighlightRow[];
  onCreate: (input: { page: number; position: Record<string, unknown>; selectedText: string; comment?: string }) => void;
  onSelect: (id: string) => void;
}) {
  const ihighlights = highlights.filter(hasRenderablePosition).map(toIHighlight);

  return (
    <PdfLoader
      workerSrc={workerSrc}
      url={pdfUrl}
      beforeLoad={<div style={{ padding: "2rem" }}>PDF 불러오는 중…</div>}
    >
      {(pdfDocument) => (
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
              <div onClick={() => onSelect(String(highlight.id))}>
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
      )}
    </PdfLoader>
  );
}
