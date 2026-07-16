"use client";

// 방출 도크(F-1 §6.6 ③, 07-16 재설계) — 좌하단 "지도 밖"의 조용한 별도 공간.
//   리스트가 아니다: 내린 논문 하나하나가 자기 내 Area 색이 꺼진 "무광 점(꺼진 별)"으로
//   느슨하게 모여 조용히 머문다. 점선 테두리 = "실물 아닌 자리" 문법(관측 공간 밖).
//   호버 = 위쪽에 이름·연도 티커, 클릭 = 지도로 재진입(부모가 도크→링 자리 lerp).
//   0편이면 렌더 없음(공간의 존재 자체가 "방출된 것이 있다"는 신호). 도착 펄스 = 테두리가
//   한 번 살아났다 가라앉는다. reduced-motion이면 펄스 생략.

import { useEffect, useRef, useState } from "react";
import type { DockItem } from "@/graph/singularity";

// 결정적 소요동: id 해시 → ±3px 오프셋. 정렬된 격자가 아니라 "흩어져 머무는" 느낌을 만들되,
// 세션·리렌더와 무관하게 같은 논문은 항상 같은 자리(위치=정보 고정 문법의 축소판).
function driftOf(id: string): { dx: number; dy: number } {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return { dx: ((h & 0xff) / 255 - 0.5) * 6, dy: (((h >> 8) & 0xff) / 255 - 0.5) * 6 };
}

export function ShelfDock({
  items, pulse, reducedMotion, onRestore,
}: {
  items: DockItem[];
  pulse: number;            // 방출 점 도착 카운터 — 증가할 때마다 공간 테두리 1회 펄스
  reducedMotion: boolean;
  onRestore: (paperId: string) => void;
}) {
  const spaceRef = useRef<HTMLDivElement | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  // 방출 점 도착 펄스: 공간이 "받았다" — 테두리가 잠깐 살아났다 가라앉는다.
  useEffect(() => {
    if (pulse === 0 || reducedMotion) return;
    spaceRef.current?.animate(
      [{ borderColor: "rgba(140,155,205,0.75)" }, { borderColor: "rgba(90,102,144,0.35)" }],
      { duration: 700, easing: "ease-out" },
    );
  }, [pulse, reducedMotion]);

  if (items.length === 0) return null;
  const hovered = hoverId != null ? items.find((i) => i.id === hoverId) ?? null : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
      {/* 호버 티커: 공간 위에 이름·연도 — 목록 대신 점이 스스로 말하게 한다. */}
      {hovered && (
        <div
          style={{
            background: "rgba(12,16,32,0.96)", color: "#cbd2ea", padding: "5px 10px",
            borderRadius: 6, border: "1px solid var(--border)", fontSize: 11,
            maxWidth: 280, lineHeight: 1.5, pointerEvents: "none",
          }}
        >
          {hovered.title}
          <span style={{ color: "var(--muted)" }}>{hovered.year != null ? ` · ${hovered.year}` : ""}</span>
          <span style={{ color: "var(--accent-teal)" }}> — 클릭하면 지도로 재진입</span>
        </div>
      )}
      <div
        ref={spaceRef}
        style={{
          display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4,
          maxWidth: 210, padding: "7px 10px",
          background: "rgba(11,14,26,0.55)",
          border: "1px dashed rgba(90,102,144,0.35)", borderRadius: 12,
        }}
      >
        <span style={{ fontSize: 10, color: "var(--muted)", marginRight: 4, userSelect: "none" }}>
          지도 밖 {items.length}
        </span>
        {items.map((it) => {
          const d = driftOf(it.id);
          const hot = hoverId === it.id;
          return (
            <button
              key={it.id}
              onClick={() => onRestore(it.id)}
              onMouseEnter={() => setHoverId(it.id)}
              onMouseLeave={() => setHoverId((cur) => (cur === it.id ? null : cur))}
              onFocus={() => setHoverId(it.id)}
              onBlur={() => setHoverId((cur) => (cur === it.id ? null : cur))}
              aria-label={`${it.title} — 지도로 재진입`}
              title={`${it.title}${it.year != null ? ` (${it.year})` : ""} — 지도로 재진입`}
              style={{
                // 히트 타깃 18px 안에 10px 점 — 공간은 조용하게, 클릭은 관대하게.
                width: 18, height: 18, padding: 0, background: "transparent", border: "none",
                cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center",
                transform: `translate(${d.dx}px, ${d.dy}px)`,
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 10, height: 10, borderRadius: "50%",
                  background: it.hue,
                  // 꺼진 별: 평소 저채도·저알파로 조용히. 호버 시에만 원색으로 살아난다(재진입 예감).
                  opacity: hot ? 0.95 : 0.4,
                  filter: hot ? "none" : "saturate(0.55)",
                  boxShadow: hot ? `0 0 8px ${it.hue}` : "none",
                  transform: hot ? "scale(1.25)" : "scale(1)",
                  transition: "opacity 160ms, transform 160ms, filter 160ms",
                }}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
