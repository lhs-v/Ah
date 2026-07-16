"use client";

// 방출 도크(F-1 §6.6 ③) — 좌하단 "지도 밖 대기 궤도".
//   휴지통이 아니다: 코퍼스 관측 공간(레이아웃)에서 방출된 노드들이 머무는 곳.
//   셸브 = 노드가 이쪽으로 방출(부모의 방출 점 비행 + 도착 펄스), 복원 = 여기서 지도로 재진입
//   (부모가 도크 좌표를 재배분 lerp의 시작점으로 주입 — 도크에서 자기 링 자리로 날아든다).
//   0편이면 렌더 없음(도크 자체가 "방출된 것이 있다"는 신호). 기존 패널 다크 토큰 문법만 사용.

import { useEffect, useRef, useState } from "react";
import type { DockItem } from "@/graph/singularity";

export function ShelfDock({
  items, pulse, reducedMotion, onRestore,
}: {
  items: DockItem[];
  pulse: number;            // 방출 점 도착 카운터 — 증가할 때마다 필 1회 펄스
  reducedMotion: boolean;
  onRestore: (paperId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const pillRef = useRef<HTMLButtonElement | null>(null);

  // 방출 점 도착 펄스: 도크가 "받았다"는 촉각 — 확대-복귀 1회. reduced-motion이면 생략.
  useEffect(() => {
    if (pulse === 0 || reducedMotion) return;
    pillRef.current?.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }],
      { duration: 360, easing: "ease-out" },
    );
  }, [pulse, reducedMotion]);

  if (items.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
      {open && (
        <div
          style={{
            background: "rgba(12,16,32,0.94)", color: "#cbd2ea", padding: 8, borderRadius: 8,
            border: "1px solid var(--border)", width: 250, maxWidth: "calc(100vw - 32px)",
            maxHeight: "40vh", overflowY: "auto", fontSize: 12,
          }}
        >
          <div style={{ fontSize: 11, color: "var(--muted)", padding: "0 6px 6px", lineHeight: 1.5 }}>
            지도 밖 대기 궤도 — 누르면 지도로 재진입
          </div>
          {items.map((it) => (
            <button
              key={it.id}
              onClick={() => onRestore(it.id)}
              onMouseEnter={() => setHoverId(it.id)}
              onMouseLeave={() => setHoverId(null)}
              title={`${it.title} — 지도로 재진입`}
              style={{
                display: "flex", alignItems: "center", gap: 6, width: "100%",
                background: hoverId === it.id ? "rgba(78,206,203,0.10)" : "transparent",
                border: "none", color: "#cbd2ea", padding: "5px 6px", borderRadius: 6,
                cursor: "pointer", fontSize: 12, textAlign: "left", minHeight: 30,
              }}
            >
              <span style={{ color: "var(--muted)", fontSize: 11, flexShrink: 0, width: 30 }}>{it.year ?? "—"}</span>
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
              <span style={{ color: "var(--accent-teal)", fontSize: 11, flexShrink: 0, opacity: hoverId === it.id ? 1 : 0 }}>
                재진입 ↗
              </span>
            </button>
          ))}
        </div>
      )}
      <button
        ref={pillRef}
        onClick={() => setOpen((o) => !o)}
        title="지도 밖 — 내려둔 논문의 대기 궤도. 열어서 항목을 누르면 지도로 재진입."
        style={{
          display: "flex", alignItems: "center", gap: 6,
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: "6px 12px",
          borderRadius: 999, border: "1px solid #2e3a66", fontSize: 12,
          cursor: "pointer", minHeight: 32,
        }}
      >
        {/* 점선 원 글리프 — 유령(점선 윤곽)과 같은 문법: "실물이 아닌 자리" */}
        <span
          aria-hidden
          style={{
            width: 10, height: 10, borderRadius: "50%", border: "1.5px dashed var(--muted)",
            display: "inline-block", flexShrink: 0,
          }}
        />
        지도 밖 <strong style={{ color: "var(--accent-teal)", fontWeight: 600 }}>{items.length}</strong>
      </button>
    </div>
  );
}
