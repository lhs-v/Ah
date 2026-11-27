"use client";
/**
 * 카드의 요약·소개 한 칸(지도 UX 스펙 §12 · 2026-11-26) — 지도 논문 카드(요약)와 기관·저자 카드(소개)가 같은 부품을 쓴다.
 *   첫 문장(lib/first-sentence) + `더 보기`(그 자리에서 나머지를 편다 — 다른 화면으로 가지 않는다). 완결된 문장에서 끊는다(스펙 §12.1 R12).
 *   시안 셋(첫 문장 · 전부 · 접힘) 중 이것으로 확정(사용자 11-26 "지금 기본 괜찮은 거 같고") — 주소 토글 `?card=`는 걷었다.
 * 모양은 논문 페이지 TL;DR 상자와 같은 왼쪽 금색 줄 + 작은 머리(출처 낱말) — 같은 종류의 글이 화면마다 같은 모양.
 */
import { useEffect, useState } from "react";
import { splitFirstSentence } from "@/lib/first-sentence";
import { FS, FS_BADGE, FS_READ, GAP, READ_MEASURE_W, TOUCH_TARGET } from "@/app/home/home-scale";

const BOX: React.CSSProperties = { marginTop: GAP.inner, borderLeft: "2px solid var(--accent-gold)", paddingLeft: GAP.inner };
const HEAD: React.CSSProperties = { fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3 };
const BODY: React.CSSProperties = { fontSize: FS[0], color: "var(--text)", lineHeight: 1.5, marginTop: 2, wordBreak: "keep-all", overflowWrap: "anywhere" };
/** 머리말(bare) — 이름(FS[1]) 아래, 메타 줄(FS[0]) 위의 읽기 글 크기(FS_READ) · 글 열 폭 안. */
const BARE: React.CSSProperties = { fontSize: FS_READ, color: "var(--text)", lineHeight: 1.6, marginTop: 4, maxWidth: READ_MEASURE_W, wordBreak: "keep-all", overflowWrap: "anywhere" };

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

export function LeadText({ head, text, touch = false, bare = false, full = false }: {
  /** 작은 머리 — `요약 · 정리 노트` · `소개` 등 */
  head: string;
  text: string;
  /** 폴드 시트 — 단추 누르는 높이 */
  touch?: boolean;
  /** 칸·머리 낱말 없이 글만 — 저자 페이지 이름 바로 아래(소개 자리 시안 a, 2026-11-27 · src/authors/intro.ts) */
  bare?: boolean;
  /** 전문 — 접지 않는다(더 보기 없음). 카드는 미리보기라 첫 문장 + 더 보기, 상세 페이지는 그 글을 읽으러 온 곳이라 전문
   *  (사용자 2026-11-27 "저자 페이지에서도 [더보기]로 보여줄 필요가 있어?" — 저자 소개는 보통 220자 · 가장 길어도 536자). */
  full?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [text]);
  const { first, rest } = full ? { first: text, rest: "" } : splitFirstSentence(text);
  const body = (
    <>
      {open || rest === "" ? text : first}
      {rest !== "" && <TextToggle onClick={() => setOpen((v) => !v)} touch={touch} expanded={open}>{open ? "접기" : "더 보기"}</TextToggle>}
    </>
  );
  if (bare) return <div style={BARE} data-lead-text="bare">{body}</div>;
  return (
    <div style={BOX} data-lead-text="">
      <div style={HEAD}>{head}</div>
      <div style={BODY}>{body}</div>
    </div>
  );
}
