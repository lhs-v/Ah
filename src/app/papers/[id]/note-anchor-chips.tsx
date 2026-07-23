"use client";

// 노트 앵커 칩(H-1b) — verified 칩은 클릭 시 리더를 그 페이지로 점프(ReaderBridgeContext.jumpTo 재사용,
// 하이라이트 점프 목록과 동일 배선). yRatio는 검증기가 근사 저장(verify-anchors) — 없으면 페이지 상단(0).
// 미배치 칩(verified=false)은 클릭 불가 — 원문 대조 실패라 갈 곳이 없다(§4 정직 표기). H-1 서버 렌더에서 분리.
import { useContext } from "react";
import { ReaderBridgeContext } from "./reader-shell";
import type { NoteAnchor } from "@/notes/types";

export default function NoteAnchorChips({ anchors }: { anchors: NoteAnchor[] }) {
  const bridge = useContext(ReaderBridgeContext);
  if (anchors.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
      {anchors.map((a, i) => {
        if (!a.verified) {
          // 미배치: Claude가 인용이라 제출했으나 원문 문자열 대조 실패(표현 변형 or 날조) — 갈 곳 없음.
          return (
            <span
              key={i}
              title={`원문 대조 실패(미배치): ${a.quote}`}
              style={{
                fontSize: 11, padding: "2px 9px", borderRadius: 999,
                border: "1px dashed var(--err)", color: "var(--err)", opacity: 0.85,
                maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}
            >
              ⚠ 미배치 인용
            </span>
          );
        }
        const label = `“${a.quote.length > 52 ? `${a.quote.slice(0, 51)}…` : a.quote}”${a.page != null ? ` · p.${a.page}` : ""}`;
        const jumpable = bridge?.jumpTo != null && a.page != null;
        return (
          <button
            key={i}
            type="button"
            title={jumpable ? `${a.quote}\n\n클릭 → 원문 p.${a.page}로 이동` : a.quote}
            onClick={jumpable ? () => bridge!.jumpTo!(a.page!, a.yRatio ?? 0) : undefined}
            style={{
              font: "inherit", fontSize: 11, padding: "2px 9px", borderRadius: 999,
              border: "1px solid var(--border)", background: "transparent",
              color: jumpable ? "var(--link)" : "var(--muted)",
              cursor: jumpable ? "pointer" : "default",
              maxWidth: 340, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              textAlign: "left",
            }}
          >
            {jumpable ? "↳ " : ""}{label}
          </button>
        );
      })}
    </div>
  );
}
