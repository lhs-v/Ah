"use client";

/**
 * 논문 저자 블록(기관 스펙 §17.4 논문 — 메타 줄 바로 아래). 기관 칩 레인 · "논문 첫 쪽에 적힌 소속" 기준 줄 · 뒤 기록 줄 · 메타 줄 기관 꼬리를
 * 이 블록 하나로 합쳤다(감사 §2-1: 사람과 기관이 다른 블록에 살았고 "어?"를 전할 줄이 가장 약했다). 줄은 자리 줄 부품(app/position-line.tsx —
 * 저자 순서) · 저자 7명 이상이면 요약 두 줄(`OpenAI 31명 · …` / `이 논문 뒤 다른 기관에 소속으로 적힌 저자 8명 — …`) 뒤로 접고
 * `저자 N명 모두 보기 ▾`로 편다. 팀 이름만 적힌 논문은 `저자 N명 · 논문에는 팀 이름 Qwen Team만 적힘`. 접힌 줄도 문서에 있다(hidden).
 * 재료는 서버가 세운다(institutions/position-view.ts paperAuthorBlock) — 이 부품은 펼침 상태만 든다.
 */
import { useState } from "react";
import type { PaperAuthorBlock } from "@/institutions/position-view";
import { showAllAuthors } from "@/institutions/position-words";
import { PositionLines, Segs } from "@/app/position-line";
import { FS, GAP, TOUCH_TARGET } from "@/app/home/home-scale";

export function PaperAuthorBlockView(props: { block: PaperAuthorBlock; from: string }) {
  const { block, from } = props;
  const [open, setOpen] = useState(false);
  if (block.total === 0 && block.notes.length === 0) return null;
  const linesId = "paper-author-lines";
  return (
    <section aria-label="저자" style={{ marginTop: GAP.inner, fontSize: FS[0], wordBreak: "keep-all" }}>
      {block.notes.map((n) => <div key={n} style={{ color: "var(--muted)", lineHeight: 1.5 }}>{n}</div>)}
      {block.summary.map((line, i) => (
        <div key={i} data-summary-line="" style={{ color: "var(--muted)", lineHeight: 1.5, marginTop: i === 0 && block.notes.length > 0 ? 4 : 0 }}>
          <Segs segs={line} base="muted" from={from} />
        </div>
      ))}
      {block.collapsed && (
        <button type="button" aria-expanded={open} aria-controls={linesId} onClick={() => setOpen(!open)}
          style={{
            display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, padding: 0, border: 0, background: "transparent",
            fontFamily: "inherit", fontSize: FS[0], color: "var(--link)", cursor: "pointer",
          }}>
          {showAllAuthors(block.total, open)}
          <span aria-hidden style={{ marginLeft: 4 }}>{open ? "▴" : "▾"}</span>
        </button>
      )}
      <div id={linesId} hidden={block.collapsed && !open}>
        <PositionLines rows={block.lines} mode="line" from={from} idPrefix="paper-author" label="저자" />
      </div>
    </section>
  );
}
