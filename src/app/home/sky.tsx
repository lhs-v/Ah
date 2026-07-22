"use client";

// "오늘의 하늘"(G-2c §4) — 홈 시그니처 비주얼(구 미니맵 대체, C4: /api/graph 전량 로드 제거).
//   /api/sky(컬럼 투영) 1회 fetch → skyLayout(순수) → 정적 캔버스 1회 그리기.
//   별=논문: x=시간·y=결정적 jitter·색=분야 hue·이정표=금 테두리·최근 2주 신규=밝은 글로우.
//   애니메이션 없음(정적 스냅숏 — reduced-motion 고민 자체가 없음). 클릭=지도(from 부착).

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { skyLayout, SKY_NEW_MS, type SkyRow } from "@/graph/sky";
import { withFrom } from "@/app/nav-back";

const W = 560; // 캔버스 논리 크기 — 가로로 넓은 하늘(1차 화면 1열 절반)
const H = 150;
const GOLD = "#d4af37";

export default function Sky() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rows, setRows] = useState<SkyRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/sky")
      .then((r) => r.json())
      .then((d: { stars: SkyRow[] }) => {
        if (alive) setRows(d.stars);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!rows) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    const stars = skyLayout(rows, { width: W, height: H, now: Date.now() });
    for (const s of stars) {
      // 신규 글로우: 부드러운 후광(그라데이션 없는 저비용 2겹 원).
      if (s.isNew) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = s.hue;
        ctx.globalAlpha = 0.25;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.isNew ? 2.2 : 1.7, 0, Math.PI * 2);
      ctx.fillStyle = s.hue;
      ctx.fill();
      if (s.milestone) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3.4, 0, Math.PI * 2);
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }, [rows]);

  const total = rows?.length ?? 0;
  const weekNew = rows ? rows.filter((r) => Date.now() - r.createdAtMs <= SKY_NEW_MS / 2).length : 0;

  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.8rem 0.9rem",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {/* 관측소 은유 문구 1줄 — "오늘의 하늘 — 논문 N편 · 이번 주 +M" */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>
          오늘의 하늘{total > 0 ? ` — 논문 ${total}편${weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}` : ""}
        </div>
        <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--muted)" }}>지도 열기 →</span>
      </div>
      {loadFailed ? (
        <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", padding: "1rem 0" }}>
          하늘 데이터를 불러오지 못했습니다
        </div>
      ) : (
        <button
          onClick={() => router.push(withFrom("/graph", "/"))}
          aria-label="지도 열기"
          style={{ background: "transparent", border: "none", padding: 0, cursor: "pointer" }}
        >
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            style={{ width: "100%", maxWidth: W, height: "auto", display: "block", margin: "0 auto" }}
          />
        </button>
      )}
    </section>
  );
}
