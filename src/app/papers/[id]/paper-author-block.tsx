"use client";

/**
 * 논문 저자 블록(기관 스펙 §17.4 논문 — 메타 줄 바로 아래 · 출처 보이기 B "사람 미리보기" — 2026-11-18 사용자 결정). 기관 칩 레인 · "논문 첫 쪽에
 * 적힌 소속" 기준 줄 · 뒤 기록 줄 · 메타 줄 기관 꼬리를 이 블록 하나로 합쳤다(감사 §2-1).
 *   - 줄(저자 순서): `이름 · 그때 소속 · 길` — 이름은 저자 페이지 링크 · 그때 소속은 그때 이름만(§17.1 규칙 6 — `지금은 X` 없음) · 길은
 *     `→ OpenAI 2021 (2026년 11월 확인)`(확인 달은 괄호 — 옮긴 달이 아니다) · 그때 소속과 같은 계열의 확인은 이름 없이 `OpenAI (2026년 11월 확인)`.
 *     길이 누르는 곳(점선 밑줄 · 44) — 누르면 사람 카드(person-card.tsx — 넓으면 길 아래 작은 칸, 화면 599 이하면 아래 시트).
 *   - 저자 7명 이상이면 요약 줄(`OpenAI 31명 · …` / `이 논문 뒤 다른 기관에 소속으로 적힌 저자 8명 — …` / `지금 소속이 확인된 저자 7명 — …`) 뒤로 접고
 *     `저자 N명 모두 보기 ▾`로 편다(접힌 줄도 문서에 있다 — hidden). 팀 이름만 적힌 논문은 `저자 N명 · 논문에는 팀 이름 Qwen Team만 적힘`
 *     (저자 목록에 사람이 없으면 수 없이 — 저자 스펙 §17.7).
 *   - 블록 끝 합쳐진 기관 덧말 한 번(`Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다.` — 기관이 주어).
 * 재료는 서버가 세운다(institutions/position-view.ts paperAuthorBlock) — 이 부품은 펼침과 카드 상태만 든다. 줄은 덩이(이름 · 그때 소속 · 길)로 접힌다:
 * 덩이가 남은 폭에 안 들면 통째로 다음 줄로(확인 달이 말줄임으로 지워지지 않게) · 칸이 599 이하면 이름이 한 줄을 갖는다(배치 클래스 pa-*는 globals.css).
 */
import { useState } from "react";
import type { PaperAuthorBlock, PaperAuthorRow } from "@/institutions/position-view";
import { showAllAuthors } from "@/institutions/position-words";
import { MergeNote, Segs } from "@/app/position-parts";
import { CardPop, CardTap, TrailText, useCardHost, type CardHost } from "@/app/person-card";
import { FS, GAP, TOUCH_TARGET } from "@/app/home/home-scale";

/** 덩이 뒤 구분 — 앞 덩이에 붙는다(줄 머리에 `·`가 오지 않게 — position-view UNIT_SEP과 같은 규칙). */
const Dot = () => <span className="pa-dot">{" ·"}</span>;
/** 덩이 사이 빈칸 — flex 줄은 빈칸만인 글을 그리지 않아 모양은 그대로이고, 글(복사·낭독)에서만 낱말이 띄어진다. */
const GAP_TEXT = " ";

function AuthorRow(props: { row: PaperAuthorRow; host: CardHost; from: string }) {
  const { row: r, host, from } = props;
  const hasTrail = r.trail.length > 0 && r.card != null;
  // 길의 첫 점이 그때 소속과 같은 계열의 확인뿐이면(`OpenAI (2026년 11월 확인)`) 그때 소속 바로 뒤에 `·` 없이 붙인다
  const attached = hasTrail && r.then != null && r.trail[0].sameAsThen;
  return (
    <div role="listitem" className="pa-row">
      <span className="pa-item pa-name">
        <Segs segs={r.name} base="text" from={from} />
        {(r.then != null || hasTrail) && <Dot />}
      </span>
      {r.then && GAP_TEXT}
      {r.then && (
        <span className="pa-item">
          <Segs segs={r.then} base="text" from={from} />
          {hasTrail && !attached && <Dot />}
        </span>
      )}
      {hasTrail && GAP_TEXT}
      {hasTrail && (
        <span className="pa-item">
          <CardTap host={host} cardKey={r.key}><span><TrailText trail={r.trail} more={r.trailMore} /></span></CardTap>
        </span>
      )}
      <CardPop host={host} cardKey={r.key} card={r.card} from={from} />
    </div>
  );
}

export function PaperAuthorBlockView(props: { block: PaperAuthorBlock; from: string }) {
  const { block, from } = props;
  const [open, setOpen] = useState(false);
  const host = useCardHost("paper-author");
  // 사람이 없는 논문도 팀 이름 요약(`논문에는 팀 이름 Qwen Team만 적힘` — 저자 스펙 §17.7)이 있으면 선다.
  if (block.total === 0 && block.notes.length === 0 && block.summary.length === 0) return null;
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
        <div className="pa-list" role="list" aria-label="저자">
          {block.rows.map((r) => <AuthorRow key={r.key} row={r} host={host} from={from} />)}
        </div>
      </div>
      <MergeNote facts={block.merged} style={{ marginTop: 4 }} />
    </section>
  );
}
