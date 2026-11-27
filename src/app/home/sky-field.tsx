"use client";

// 배경 별밭(G-3 G) — 구 "오늘의 하늘" 위젯을 홈 전체 배경 질감으로 승격(위젯 폐지).
//   기존 /api/sky 경량 투영을 그대로 재사용해 fixed full-bleed 캔버스 1장에 그린다.
//   위젯이 아니라 질감이다: 클릭 무효(pointer-events:none)·저채도(globalAlpha)·
//   상단 비니엣(어둡게 눌러 텍스트 대비 확보)·정적 1회 렌더(애니메이션 없음 — reduced-motion 무관).
//   리사이즈 시 재그리기는 정지 이미지의 재생성일 뿐 모션이 아니다. 로드 실패 시 빈 배경(무해).

import { useEffect, useRef, useState } from "react";
import { skyLayout, type SkyRow } from "@/graph/sky";
import { BAND_VH } from "./home-scale";
import { anchorInks } from "@/graph/light-color";
import { apiCall } from "@/app/api-call";

const GOLD = "#d4af37";
const BG = "11,14,26"; // var(--bg) #0b0e1a — 캔버스 그라데이션은 CSS 변수를 못 읽어 rgb 직기입.
// 별밭 높이(§6.3) — 구현이 쓰던 `inset: 0`이 곧 "뷰포트 전체 높이"였다. 그 암묵값을 상수로 끌어내
//   compact가 그 **절반**임을 값으로 못박는다(0.5 곱 리터럴이 아니라 같은 표의 다른 칸).
const FIELD_VH = 100;
const COMPACT_FIELD_VH = 50;

/**
 * band(Home 비율 설계 H5) — 별지도를 1/3 띠로 더 물러나게 한다. 홈의 첫 고정점은 스포트라이트 카드지
 * 별밭이 아니고(F 패턴의 좌상단), 절반 높이의 질감은 카드·히어로와 대비를 다툰다.
 * compact(50vh)를 지우지 않는 이유는 다른 화면이 그 높이를 쓸 수 있어서고, 둘이 같은 표의
 * 다른 칸임은 home-scale의 BAND_VH가 말한다. 둘 다 주면 더 물러난 쪽(band)이 이긴다.
 */
export default function SkyField({ compact = false, band = false }: { compact?: boolean; band?: boolean } = {}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rows, setRows] = useState<SkyRow[] | null>(null);
  const heightVh = band ? BAND_VH : compact ? COMPACT_FIELD_VH : FIELD_VH;

  useEffect(() => {
    let alive = true;
    // 실패 = 별 없는 배경(질감 부재일 뿐 기능 무손실)
    void apiCall<{ stars?: SkyRow[] }>("/api/sky", "GET").then((r) => {
      if (alive && r.ok && r.data.stars) setRows(r.data.stars);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!rows) return;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = window.innerWidth;
      const h = Math.round((window.innerHeight * heightVh) / 100);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const stars = skyLayout(rows, { width: w, height: h, now: Date.now() });
      for (const s of stars) {
        if (s.fade <= 0) continue; // 가장자리 녹이기(graph/sky edgeFade) — 띠 끝은 그리지 않는다
        // 신규 후광(위젯 시절 문법 유지 — 단 배경 질감이라 더 옅게).
        if (s.isNew) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
          ctx.fillStyle = s.hue;
          ctx.globalAlpha = 0.1 * s.fade;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.isNew ? 2.1 : 1.6, 0, Math.PI * 2);
        ctx.fillStyle = anchorInks(s.hue).core; // 지도 별 코어와 같은 색(앵커 색 정본) — 후광은 위의 hue 그대로
        ctx.globalAlpha = 0.42 * s.fade; // 저채도 — 다크 배경과 섞여 본문 대비를 해치지 않는다
        ctx.fill();
        if (s.milestone) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2);
          ctx.strokeStyle = GOLD;
          ctx.lineWidth = 1;
          ctx.globalAlpha = 0.3 * s.fade;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      // 상단 비니엣: 상태 한 줄·큐 제목이 놓이는 위쪽을 배경색으로 눌러 텍스트 대비 확보.
      const g = ctx.createLinearGradient(0, 0, 0, h * 0.55);
      g.addColorStop(0, `rgba(${BG},0.92)`);
      g.addColorStop(1, `rgba(${BG},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h * 0.55);
    };
    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [rows, heightVh]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: "100%",
        height: `${heightVh}vh`,
        zIndex: 0,
        pointerEvents: "none",
      }}
    />
  );
}
