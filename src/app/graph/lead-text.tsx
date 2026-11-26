"use client";
/**
 * 카드의 요약·소개 한 칸(지도 UX 스펙 §12 · 2026-11-26) — 지도 논문 카드(요약)와 기관·저자 카드(소개)가 같은 부품·같은 시안을 쓴다.
 *   first(기본 시안) = 첫 문장(lib/first-sentence) + `더 보기`(그 자리에서 나머지를 편다 — 다른 화면으로 가지 않는다)
 *   full = 전부 · fold = 머리 한 줄(`요약 ▸`)로 접어 두고 누르면 전부.
 * 모양은 논문 페이지 TL;DR 상자와 같은 왼쪽 금색 줄 + 작은 머리(출처 낱말) — 같은 종류의 글이 화면마다 같은 모양.
 * 시안 비교는 주소 `?card=first|full|fold`(graph/lead-mode.ts · graph/page.tsx) — 고르면 하나만 남기고 이 토글은 지운다.
 */
import { useEffect, useState } from "react";
import { splitFirstSentence } from "@/lib/first-sentence";
import { FS, FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";
import type { LeadMode } from "@/graph/lead-mode";

export type { LeadMode };

const BOX: React.CSSProperties = { marginTop: GAP.inner, borderLeft: "2px solid var(--accent-gold)", paddingLeft: GAP.inner };
const HEAD: React.CSSProperties = { fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3 };
const BODY: React.CSSProperties = { fontSize: FS[0], color: "var(--text)", lineHeight: 1.5, marginTop: 2, wordBreak: "keep-all", overflowWrap: "anywhere" };

/** 글 단추(더 보기·접기) — 링크 색 · 폴드 시트에서는 누르는 높이 TOUCH_TARGET(안쪽 여백 + 같은 크기 바깥 음수 여백 — 줄 높이는 그대로). */
function TextToggle({ onClick, touch, children, expanded }: { onClick: () => void; touch: boolean; children: React.ReactNode; expanded: boolean }) {
  const pad = touch ? (TOUCH_TARGET - 20) / 2 : 0;
  return (
    <button
      type="button" onClick={onClick} aria-expanded={expanded}
      style={{
        background: "none", border: "none", color: "var(--link)", cursor: "pointer", font: "inherit", fontSize: FS_BADGE,
        padding: `${pad}px 0 ${pad}px 4px`, margin: `-${pad}px 0`, whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

export function LeadText({ head, text, mode, touch = false }: {
  /** 작은 머리 — `요약 · 정리 노트` · `소개` 등 */
  head: string;
  text: string;
  mode: LeadMode;
  /** 폴드 시트 — 단추 누르는 높이 */
  touch?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [text, mode]);
  const { first, rest } = splitFirstSentence(text);
  if (mode === "fold") {
    return (
      <div style={BOX} data-lead-mode="fold">
        <TextToggle onClick={() => setOpen((v) => !v)} touch={touch} expanded={open}>
          <span style={{ ...HEAD, color: "var(--link)" }}>{head} {open ? "▾" : "▸"}</span>
        </TextToggle>
        {open && <div style={BODY}>{text}</div>}
      </div>
    );
  }
  const whole = mode === "full" || open || rest === "";
  return (
    <div style={BOX} data-lead-mode={mode}>
      <div style={HEAD}>{head}</div>
      <div style={BODY}>
        {whole ? text : first}
        {mode === "first" && rest !== "" && (
          <TextToggle onClick={() => setOpen((v) => !v)} touch={touch} expanded={open}>{open ? "접기" : "더 보기"}</TextToggle>
        )}
      </div>
    </div>
  );
}
