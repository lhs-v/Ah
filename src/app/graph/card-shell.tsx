"use client";
import type React from "react";
import { useEffect, useRef } from "react";
import { FS, FS_BADGE, GAP, GRAPH_CARD_W } from "@/app/home/home-scale";

// 카드 공통 색 토큰(단일 출처). 관계 방향: 금=Cites(이 논문/출처가 인용·출발)·청록=Cited by(피인용).
export const CARD = {
  gold: "var(--accent-gold)",
  teal: "var(--accent-teal)",
  muted: "var(--muted)",
  neutral: "#c4ccea",          // 중립 회백(최초/최신 등 — 피인용 청록과 구분)
  border: "var(--border)",
  rowBorder: "#1c2338",
  bg: "rgba(12,16,32,0.98)",
} as const;

/** 2줄 클램프 + 말줄임 스타일(모든 긴 텍스트 통일). title 툴팁은 사용처에서 붙인다. */
export const clamp2: React.CSSProperties = {
  display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
  overflow: "hidden", lineHeight: 1.35,
};

/** 카드 컨테이너 — 우측 사이드, 전체 높이. kind로 좌측 스트립 색 결정(논문=hue, 출처=금).
 *  variant="sheet"(지도 UX §3.3 폴드): 아래 시트(bottom-sheet.tsx)가 틀·배경·스크롤을 맡으므로 흐름 안 블록 — 자리·폭·배경만 다르고 내용 문법은 같다. */
export function CardShell({ stripHue, onClose, children, variant = "side" }: { stripHue: string; onClose: () => void; children: React.ReactNode; variant?: "side" | "sheet" }) {
  if (variant === "sheet") {
    return (
      <div style={{ color: "var(--text)", padding: `0 ${GAP.inner * 2}px ${GAP.inner * 2}px`, boxSizing: "border-box" }}>
        <button onClick={onClose} aria-label="닫기" style={{ float: "right", background: "none", border: "none", color: CARD.muted, fontSize: FS[1], cursor: "pointer" }}>×</button>
        <div style={{ display: "flex", gap: 10 }}>
          <span style={{ flex: "0 0 4px", alignSelf: "stretch", background: stripHue, borderRadius: 2 }} />
          <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
        </div>
      </div>
    );
  }
  return (
    <div style={{
      position: "absolute", top: 0, right: 0, zIndex: 5, width: GRAPH_CARD_W, maxWidth: "90vw", height: "100%",
      background: CARD.bg, color: "var(--text)", padding: 16,
      borderLeft: "1px solid var(--border)", overflowY: "auto", boxSizing: "border-box",
    }}>
      <button onClick={onClose} aria-label="닫기" style={{ float: "right", background: "none", border: "none", color: CARD.muted, fontSize: FS[1], cursor: "pointer" }}>×</button>
      <div style={{ display: "flex", gap: 10 }}>
        <span style={{ flex: "0 0 4px", alignSelf: "stretch", background: stripHue, borderRadius: 2 }} />
        <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
      </div>
    </div>
  );
}

/** 제목(FS[1]·600, 2줄 클램프) + 메타 줄(칩·중립 텍스트). */
/** titleHref = 그 실체의 페이지 — 제목 이름 자체가 링크다(기관 스펙 §17.5: 이름이 1차 링크, 버튼꼴 "… 페이지 →"는 없앤다). */
export function CardHead({ kindLabel, title, titleHref, meta }: { kindLabel?: string; title: string; titleHref?: string; meta?: React.ReactNode }) {
  return (
    <div>
      {kindLabel && <div style={{ fontSize: FS_BADGE, letterSpacing: ".05em", textTransform: "uppercase", color: CARD.muted, marginBottom: 2 }}>{kindLabel}</div>}
      <h3 style={{ margin: 0, fontSize: FS[1], fontWeight: 600, ...clamp2 }} title={title}>
        {titleHref ? <a href={titleHref} style={{ color: "inherit", textDecoration: "underline", textDecorationColor: CARD.border, textUnderlineOffset: 3 }}>{title}</a> : title}
      </h3>
      {meta != null && <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: 5, lineHeight: 1.5 }}>{meta}</div>}
    </div>
  );
}

/** 카드 안 작은 행동 단추(테두리만) — 계보 카드의 논문 보기·수집·다시 불러오기가 같은 모양. */
export const CARD_ACTION_BTN: React.CSSProperties = {
  background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
  fontSize: FS[0], padding: "3px 8px", cursor: "pointer", whiteSpace: "nowrap",
};

/** 카드 재료를 못 받았을 때 한 줄 — 무엇을 못 받았는지 + [다시 불러오기]. 계보 카드 `관계`와 기관·저자 찾기 목록이 같은 줄이다
 *  (2026-12-02 — 목록 응답이 500이던 동안 "불러오는 중"에 멈춰 있었다: 실패를 말하고 다시 부를 손잡이를 준다). */
export function LoadFailedLine({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <p style={{ opacity: 0.6, color: "var(--err)", fontSize: FS[0], margin: 0 }}>
      {text}{" "}
      <button onClick={onRetry} style={CARD_ACTION_BTN}>다시 불러오기</button>
    </p>
  );
}

/** 섹션 — 상단 단일 구분선 + 라벨(11px·600·대문자) + 우측 aside. */
export function CardSection({ label, aside, children }: { label?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ borderTop: `1px solid ${CARD.border}`, marginTop: 12, paddingTop: 12 }}>
      {(label || aside) && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: FS_BADGE, fontWeight: 600, letterSpacing: ".03em", textTransform: "uppercase", color: CARD.muted, marginBottom: 6 }}>
          <span>{label}</span>{aside != null && <span style={{ fontWeight: 400 }}>{aside}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

/** 관계/대표작 공용 행 — [방향+연도 34px 고정][제목(2줄 클램프)+신호 열][우측 action].
 *  onClick=점화, onHover=스포트라이트. action(W1-A6)은 행 본체 클릭과 별개의 우측 상시 액션
 *  (예: 허브 ↗) — 전파를 막아 행 클릭(점화)과 충돌하지 않는다. 기존 소비처는 생략 가능(optional). */
export function CardRow({ dir, dirColor, title, insight, signals, onClick, onHover, action, active = false, note }: {
  dir: string; dirColor?: string; title: string; insight?: string | null;
  signals?: React.ReactNode; onClick?: () => void; onHover?: (on: boolean) => void;
  action?: React.ReactNode;
  /** 지금 읽는 행(별빛 띠 §10 — 띠·지도와 같은 논문) — 옅게 밝히고 보이는 자리로 스크롤. */
  active?: boolean;
  /** 제목 아래 한 줄(2줄 클램프) — "왜 이어졌나" 본문 인용 문장. */
  note?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView?.({ block: "nearest" }); }, [active]);
  return (
    <div
      ref={ref}
      onClick={onClick}
      onMouseEnter={onHover ? () => onHover(true) : undefined}
      onMouseLeave={onHover ? () => onHover(false) : undefined}
      style={{
        padding: "7px 0", borderTop: `1px solid ${CARD.rowBorder}`, cursor: onClick ? "pointer" : "default",
        background: active ? "rgba(255,255,255,0.06)" : undefined, borderRadius: active ? 6 : undefined,
      }}
    >
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        {dir ? <span style={{ flex: "0 0 34px", fontSize: FS_BADGE, color: dirColor ?? CARD.muted }}>{dir}</span> : null}
        <span style={{ flex: 1, minWidth: 0, fontSize: FS[0], ...clamp2 }} title={insight ?? title}>{title}</span>
        {action != null && (
          <span onClick={(e) => e.stopPropagation()} style={{ flex: "0 0 auto" }}>{action}</span>
        )}
      </div>
      {note != null && <div style={{ marginLeft: dir ? 42 : 0, marginTop: 4, fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.45, ...clamp2 }}>{note}</div>}
      {signals != null && <div style={{ marginLeft: dir ? 42 : 0, marginTop: 4, display: "flex", gap: 5, flexWrap: "wrap" }}>{signals}</div>}
    </div>
  );
}

/** 신호 칩 — 충족=밝음(중립)/미충족=흐림. G-2b(C5): 금은 "방향(조상)" 전용 채널이라 상태 표현에서 분리
 *  ("충족=밝음, 방향=금/청" 원칙). 밝은 중립은 CARD.neutral 계열 재사용. */
export function SigChip({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span style={{
      fontSize: FS_BADGE, borderRadius: 5, padding: "0 5px", whiteSpace: "nowrap", lineHeight: "16px",
      border: `1px solid ${on ? "#4a5578" : CARD.border}`, color: on ? CARD.neutral : CARD.muted, opacity: on ? 1 : 0.5,
    }}>{children}</span>
  );
}

/** 메타 칩(Area/Task 등 작은 라벨). */
export function MetaChip({ children }: { children: React.ReactNode }) {
  return <span style={{ fontSize: FS_BADGE, border: `1px solid ${CARD.border}`, borderRadius: 5, padding: "1px 6px", color: "#aeb6d6" }}>{children}</span>;
}
