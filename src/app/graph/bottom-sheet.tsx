"use client";

// 아래 시트(지도 UX 스펙 2026-10-23 §3.3 — 폴드 터치 레이아웃, 데스크톱 검수는 `?layout=touch`). Google/Apple Maps 관습(Material "Bottom sheets"·HIG "Sheets").
//   3단: peek(손잡이 + TABLE_ROW_H×3) · half(지도 영역 높이 SHEET_HALF_PCT%) · full(SHEET_FULL_PCT%). 열려 있어도 위쪽 지도는 보인다.
//   손잡이를 끌어 단계 전환(pointer events) — 손가락을 떼면 가장 가까운 단계로 MEDIUM·EASE_STANDARD 스냅, 0에 가장 가까우면 닫힘.
//   손잡이 탭 = 다음 단계(허용 단계 안에서 돈다). 내용은 세로 스크롤(손잡이만 끌기 — 내용 스크롤과 다투지 않게).
//   닫힘(open=false)에도 MEDIUM 동안 마지막 내용을 그린 채 내려간다(내용이 먼저 사라지지 않게).
//   치수는 home-scale, 시간은 motion.ts — 리터럴 없음. 색은 카드와 같은 CARD.bg·var(--border)·var(--muted)(새 색 없음).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  GAP, BAR_W, ROW_BAR_ALPHA, TABLE_ROW_H, TOUCH_TARGET, SHEET_HALF_PCT, SHEET_FULL_PCT, SHEET_HANDLE_H,
} from "@/app/home/home-scale";
import { motionOf, EASE_STANDARD_CSS } from "@/graph/motion";
import { CARD } from "./card-shell";

export type SheetStage = "peek" | "half" | "full";
const ORDER: SheetStage[] = ["peek", "half", "full"];

/** 단계 높이(px) — 부모(지도 영역) 높이 H 기준. peek = 손잡이 띠 + 표 행 3줄(제목·메타·들어온 때 + 논문 열기). */
export function sheetHeight(stage: SheetStage, H: number): number {
  switch (stage) {
    case "peek": return SHEET_HANDLE_H + TABLE_ROW_H * 3;
    case "half": return (H * SHEET_HALF_PCT) / 100;
    case "full": return (H * SHEET_FULL_PCT) / 100;
  }
}

export function BottomSheet({ open, stage, stages = ORDER, onStage, onClose, reduced, label, children, header, handleDecor }: {
  open: boolean;
  stage: SheetStage;
  /** 허용 단계(필터 시트 = ["half"]). */
  stages?: SheetStage[];
  onStage: (s: SheetStage) => void;
  /** 아래로 끌어 닫힘. 부모가 open=false로 내린다(선택 해제 등). */
  onClose: () => void;
  reduced: boolean;
  /** 접근성 이름(dialog 아님 — 지도와 같이 쓰는 비모달 영역). */
  label: string;
  children: ReactNode;
  /** 스크롤되지 않는 머리 — 손잡이 띠 바로 아래(별빛 띠 §10: 읽는 선과 지도의 별이 빛실로 이어지려면 띠가 스크롤에 밀려나면 안 된다). */
  header?: ReactNode;
  /** 손잡이 띠 안의 장식(누를 수 없다 — 손잡이가 받는다). 별빛 띠 §10의 peek 줄무늬. */
  handleDecor?: ReactNode;
}) {
  const dur = motionOf(reduced).MEDIUM;
  const ref = useRef<HTMLDivElement | null>(null);
  const [H, setH] = useState(0);            // 부모(지도 영역) 높이
  const [rendered, setRendered] = useState(open);
  const [raised, setRaised] = useState(false); // 열림 첫 프레임은 0에서 올라오게
  const [dragH, setDragH] = useState<number | null>(null);
  const drag = useRef<{ id: number; y0: number; h0: number; moved: boolean } | null>(null);
  // 닫히는 동안 마지막 내용을 그린다(부모가 내용을 먼저 비워도 시트가 빈 채로 내려가지 않게).
  const lastChildren = useRef<ReactNode>(children);
  if (open) lastChildren.current = children;

  // 부모 높이 — 회전(펼침 세로↔가로)·리사이즈를 따른다.
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const read = () => setH(parent.clientHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [rendered]);

  useEffect(() => {
    if (open) {
      setRendered(true);
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setRaised(true)));
      return () => cancelAnimationFrame(id);
    }
    setRaised(false);
    setDragH(null);
    if (dur === 0) { setRendered(false); return; }
    const t = window.setTimeout(() => setRendered(false), dur);
    return () => window.clearTimeout(t);
  }, [open, dur]);

  if (!rendered) return null;

  const target = open && raised ? sheetHeight(stage, H) : 0;
  const height = dragH ?? target;
  const maxH = sheetHeight("full", H);

  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y0: e.clientY, h0: height, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dy) < GAP.inner) return; // 손 떨림은 탭으로 둔다
    d.moved = true;
    setDragH(Math.max(0, Math.min(maxH, d.h0 - dy)));
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) {
      // 탭 = 다음 단계(허용 단계 안에서 돈다 — 한 단계뿐이면 그대로).
      const i = stages.indexOf(stage);
      onStage(stages[(i + 1) % stages.length]);
      return;
    }
    const h = dragH ?? height;
    // 가장 가까운 단계로(0 = 닫힘 후보).
    let best: SheetStage | null = null;
    let bestD = h; // 닫힘(0)까지 거리
    for (const s of stages) {
      const dd = Math.abs(sheetHeight(s, H) - h);
      if (dd < bestD) { bestD = dd; best = s; }
    }
    setDragH(null);
    if (best) onStage(best);
    else onClose();
  };

  return (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      style={{
        position: "absolute", zIndex: 6, left: 0, right: 0, bottom: 0, height,
        display: "flex", flexDirection: "column", boxSizing: "border-box",
        background: CARD.bg, color: "var(--text)", borderTop: "1px solid var(--border)",
        borderRadius: `${GAP.inner}px ${GAP.inner}px 0 0`,
        transition: dragH != null || dur === 0 ? "none" : `height ${dur}ms ${EASE_STANDARD_CSS}`,
      }}
    >
      {/* 손잡이: 보이는 띠는 SHEET_HANDLE_H, 누르는 영역은 위로 TOUCH_TARGET까지(지도 쪽으로 늘린 투명 영역). */}
      <div
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => { drag.current = null; setDragH(null); }}
        aria-label="시트 높이 — 끌거나 누르기"
        style={{
          position: "absolute", left: 0, right: 0, top: SHEET_HANDLE_H - TOUCH_TARGET, height: TOUCH_TARGET,
          touchAction: "none", cursor: "grab", display: "flex", alignItems: "flex-end", justifyContent: "center",
        }}
      >
        <span
          style={{
            width: TOUCH_TARGET, height: BAR_W, borderRadius: BAR_W, marginBottom: (SHEET_HANDLE_H - BAR_W) / 2,
            background: "var(--muted)", opacity: ROW_BAR_ALPHA,
          }}
        />
      </div>
      <div style={{ flex: "0 0 auto", height: SHEET_HANDLE_H, position: "relative", pointerEvents: "none" }}>{handleDecor}</div>
      {header != null && <div style={{ flex: "0 0 auto" }}>{header}</div>}
      {/* peek은 높이 고정(TABLE_ROW_H×3) — 넘치는 것은 잘라 스크롤 손잡이가 생기지 않게(폴드 실측). half·full은 세로 스크롤. */}
      <div style={{ flex: 1, minHeight: 0, overflowY: stage === "peek" && dragH == null ? "hidden" : "auto", overscrollBehavior: "contain" }}>
        {lastChildren.current}
      </div>
    </div>
  );
}
