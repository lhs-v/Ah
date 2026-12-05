"use client";
/**
 * 카드의 요약·소개 한 칸(지도 UX 스펙 §15 · 2026-11-26) — 지도 논문 카드(요약)와 기관·저자 카드(소개)가 같은 부품을 쓴다.
 *   첫 문장(lib/first-sentence) + `더 보기`(그 자리에서 나머지를 편다 — 다른 화면으로 가지 않는다). 완결된 문장에서 끊는다(스펙 §15.1 R12).
 *   시안 셋(첫 문장 · 전부 · 접힘) 중 이것으로 확정(사용자 11-26 "지금 기본 괜찮은 거 같고") — 주소 토글 `?card=`는 걷었다.
 * 모양은 논문 페이지 TL;DR 상자와 같은 왼쪽 금색 줄 + 작은 머리(출처 낱말) — 같은 종류의 글이 화면마다 같은 모양.
 */
import { useEffect, useState } from "react";
import { splitFirstSentence } from "@/lib/first-sentence";
import { FS, FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";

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

export function LeadText({ head, text = "", touch = false, children }: {
  /** 작은 머리 — `요약 · 정리 노트` · `소개` 등 */
  head: string;
  text?: string;
  /** 폴드 시트 — 단추 누르는 높이 */
  touch?: boolean;
  /** 본문을 그린 채로 받으면 그대로 싣는다(첫 문장 자르기·더 보기 없음) — 상세 페이지 머리 끝 소개 칸(app/entity-leads.tsx — 2026-11-27):
   *  카드는 미리보기라 첫 문장 + 더 보기, 페이지는 그 사람·곳을 알려고 온 곳이라 원문 전문(출처 링크가 산다). */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [text]);
  if (children != null) {
    return (
      <div style={BOX} data-lead-text="">
        <div style={HEAD}>{head}</div>
        {children}
      </div>
    );
  }
  const { first, rest } = splitFirstSentence(text);
  return (
    <div style={BOX} data-lead-text="">
      <div style={HEAD}>{head}</div>
      <div style={BODY}>
        {open || rest === "" ? text : first}
        {rest !== "" && <TextToggle onClick={() => setOpen((v) => !v)} touch={touch} expanded={open}>{open ? "접기" : "더 보기"}</TextToggle>}
      </div>
    </div>
  );
}
