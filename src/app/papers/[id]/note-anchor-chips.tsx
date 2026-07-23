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
        const match = a.match ?? (a.verified ? "exact" : "none");
        if (match === "none") {
          // 미배치: Claude가 인용이라 제출했으나 원문에서 근사조차 못 찾음 — 할루시네이션 후보, 갈 곳 없음.
          return (
            <span
              key={i}
              title={`원문 대조 실패(미배치 — 원문에서 이 표현을 찾지 못함): ${a.quote}`}
              style={{
                fontSize: 11, padding: "2px 9px", borderRadius: 999,
                border: "1px dashed var(--err)", color: "var(--err)", opacity: 0.85,
                maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}
            >
              ⚠ 미배치
            </span>
          );
        }
        // exact=정확(중립색)·near=근사(주의 — 앰버, 표현 변형이라 원문과 대조 권장). 둘 다 페이지 점프 가능.
        const isNear = match === "near";
        const label = `${isNear ? "≈ " : ""}“${a.quote.length > 50 ? `${a.quote.slice(0, 49)}…` : a.quote}”${a.page != null ? ` · p.${a.page}` : ""}`;
        // 점프 가능 여부는 클릭 시점에 판정한다(bridge.jumpTo는 useRef라 채워져도 재렌더를 안 일으킴 —
        // 렌더 시점 고정 판정은 첫 렌더 null이면 死버튼이 된다. 하이라이트 목록과 같은 옵셔널 체이닝 패턴).
        const hasPage = a.page != null;
        return (
          <button
            key={i}
            type="button"
            title={
              (isNear ? "근사 일치(표현 변형 — 원문과 대조 권장): " : "") +
              a.quote + (hasPage ? `\n\n클릭 → 원문 p.${a.page}로 이동` : "")
            }
            onClick={hasPage ? () => bridge?.jumpTo?.(a.page!, a.yRatio ?? 0) : undefined}
            style={{
              font: "inherit", fontSize: 11, padding: "2px 9px", borderRadius: 999,
              border: `1px solid ${isNear ? "var(--accent-gold)" : "var(--border)"}`,
              background: "transparent",
              color: hasPage ? (isNear ? "var(--accent-gold)" : "var(--link)") : "var(--muted)",
              cursor: hasPage ? "pointer" : "default",
              maxWidth: 340, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              textAlign: "left",
            }}
          >
            {hasPage ? "↳ " : ""}{label}
          </button>
        );
      })}
    </div>
  );
}
