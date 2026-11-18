"use client";

/**
 * 자리 줄 — "사람 · 기관 · 때" 한 줄 부품(기관 스펙 §17.2 · 방향 A). 논문 저자 블록(줄 꼴)과 기관 사람 표(표 꼴)가 이 부품 하나를 쓴다
 * (저자 소속 이력 · 지도 오간 사람 카드 · /institutions 오간 사람 목록은 2단계에서 같은 부품으로 옮긴다). 재료는 서버가 자리 한 벌에서 세운
 * 보이는 재료(institutions/position-view.ts — 직렬화 가능한 조각)이고 이 부품은 그리기만 한다 — 저자 칸을 다시 접지 않는다.
 *   - 페이지 주인 쪽은 뺀다 — 논문·기관 페이지는 사람 이름으로 시작한다.
 *   - 글자: 이름·기관 FS[0] --text(이름이 링크 — 같은 글 링크 모양: --text + 옅은 밑줄) · 해와 덧말 FS[0] --muted · 덧말 안의 기관 이름만 --text.
 *   - 행 계약(감사 §4-12): 높이는 꼴이 정한다 — 줄 안에 칩·배지 없음 · 칸은 한 줄에서 말줄임(전체는 출처 칸) · 줄 높이 = 누르는 높이 44.
 *     좁은 칸(GRAPH_COVER_MAX_W 599 이하 — globals.css 컨테이너 질의)에서는 두 줄(`이름` / `기관 · 해 · 덧말`) · 표 꼴은 둘째 줄이 화살 사슬.
 *   - `출처 ▾`(§17.3): 줄 끝 단추(누르는 높이 44) — 그 자리의 원문·판·확인 페이지를 줄 바로 아래 편다(페이지를 떠나지 않는다). 한 번에 하나 ·
 *     바깥 누름·Esc로 닫힘(옛 기관 칩 펼침과 같은 규칙 — WAI-ARIA disclosure · Apple HIG popovers). 호버 전용 정보는 없다.
 *   - 이름 옆 기호(†·*·✓) 없음 — 확실성은 낱말("확인")과 출처 칸이 진다.
 * 링크는 경로만 받아 ?from=을 싣는다(withFrom). 클래스(pl-*)는 globals.css의 배치 규칙이고, 글자 크기·색은 home-scale 상수·CSS 변수다.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { FS, FS_BADGE, RADIUS } from "@/app/home/home-scale";
import type { PositionLineView, Seg, SourcePanel } from "@/institutions/position-view";
import { sourceButtonText } from "@/institutions/position-words";

/** 이름 링크 — 같은 글 링크 모양(사람·기관 공통): 글 색 그대로 + 옅은 밑줄(호버 없이도 링크로 읽히게). */
export const NAME_LINK: CSSProperties = {
  color: "var(--text)", textDecoration: "underline", textDecorationColor: "var(--border)", textUnderlineOffset: 3,
};
const PANEL_LINK: CSSProperties = { color: "var(--link)", textDecoration: "none" };
const toneColor = (tone: Seg["tone"], base: "text" | "muted"): string => `var(--${tone ?? base})`;
const UNIT: CSSProperties = { display: "inline-block" };

/** 조각들 — 글(색은 tone 또는 칸의 기본) · 안 링크(?from=) · 밖 링크(새 창). join 조각은 다음 조각과 줄바꿈 없는 한 덩이(`기관 이름 N명`). */
export function Segs(props: { segs: readonly Seg[]; base: "text" | "muted"; from: string; panel?: boolean }) {
  const { segs, base, from, panel } = props;
  const one = (s: Seg, i: number) => {
    // unit = 한 덩이(inline-block — 줄은 덩이 앞뒤에서만 바뀐다)
    if (s.href == null) return <span key={i} style={{ color: toneColor(s.tone, base), ...(s.unit ? UNIT : null) }}>{s.text}</span>;
    const style = panel ? PANEL_LINK : NAME_LINK;
    return s.external
      ? <a key={i} href={s.href} target="_blank" rel="noopener noreferrer" style={style}>{s.text}</a>
      : <Link key={i} href={withFrom(s.href, from)} style={style}>{s.text}</Link>;
  };
  const out: ReactNode[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].join && i + 1 < segs.length) {
      out.push(<span key={`j${i}`} style={{ whiteSpace: "nowrap" }}>{one(segs[i], i)}{one(segs[i + 1], i + 1)}</span>);
      i++;
    } else out.push(one(segs[i], i));
  }
  return <>{out}</>;
}

/** 출처 칸 — 항목(앞말 · "원문" · 링크) + 덧말. */
export function SourcePanelBox(props: { id: string; label: string; panel: SourcePanel; from: string }) {
  const { panel, from } = props;
  return (
    <div id={props.id} role="region" aria-label={props.label} className="pl-panel"
      style={{ fontSize: FS[0], padding: "8px 12px", margin: "0 0 8px", border: "1px solid var(--border)", borderRadius: RADIUS, background: "var(--surface)" }}>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        {panel.items.map((it, i) => (
          <li key={i} style={{ color: "var(--muted)", lineHeight: 1.5 }}>
            <Segs segs={it.parts} base="muted" from={from} panel />
            {it.quote != null && <>{it.quoteJoin ?? " — "}<span style={{ color: "var(--text)" }}>&quot;{it.quote}&quot;</span></>}
            {it.links.map((l) => (
              <span key={l.href}>
                {"  "}
                {l.external
                  ? <a href={l.href} target="_blank" rel="noopener noreferrer" aria-label={l.aria} style={{ ...PANEL_LINK, whiteSpace: "nowrap" }}>{l.label}</a>
                  : <Link href={withFrom(l.href, from)} aria-label={l.aria} style={{ ...PANEL_LINK, whiteSpace: "nowrap" }}>{l.label}</Link>}
              </span>
            ))}
            {it.tail && <span>{` · ${it.tail}`}</span>}
          </li>
        ))}
      </ul>
      {panel.notes.length > 0 && (
        <ul style={{ listStyle: "none", margin: panel.items.length > 0 ? "8px 0 0" : 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          {panel.notes.map((n) => <li key={n} style={{ color: "var(--muted)" }}>{n}</li>)}
        </ul>
      )}
    </div>
  );
}

/** 출처 단추 — 누르는 높이 44(보이는 알약은 글 크기). 출처가 없는 줄은 같은 폭의 빈자리(줄 높이가 꼴로 같게). */
function SourceButton(props: { open: boolean; controls: string; label: string; onToggle: () => void }) {
  return (
    <button type="button" className="pl-src" aria-expanded={props.open} aria-controls={props.controls} aria-label={`${props.label} 출처`} onClick={props.onToggle}>
      <span style={{
        fontSize: FS[0], color: props.open ? "var(--text)" : "var(--muted)", border: "1px solid var(--border)", borderRadius: 999, padding: "2px 10px",
        background: props.open ? "var(--surface)" : "transparent", whiteSpace: "nowrap",
      }}>
        {sourceButtonText(props.open)}
      </span>
    </button>
  );
}

/** 한 번에 하나 열린 출처 — 바깥 누름·Esc로 닫는다. */
function useOneOpen() {
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open == null) return;
    const onDown = (e: PointerEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(null); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
  return { open, setOpen, rootRef, onKeyDown };
}

const plainText = (segs: readonly Seg[]): string => segs.map((s) => s.text).join("");

/**
 * 자리 줄 목록. mode line(논문 저자 블록 — `이름 · 그때 소속 · 다른 때 소속 · 출처 ▾` · 저자 소속 이력 — `기관 · 적힌 해 · 함께 적힌 기관 · 출처 ▾`,
 * role head·sub로 회사 묶음) | table(기관 사람 표 — columns 다섯: 사람 · 적힌 해 · 오기 전 · 떠난 뒤 · 출처) | card(지도 오간 사람 카드 —
 * 둘째 줄이 카드 폭 전체: `이름 … 출처 ▾` / `2020–2022 → 2022–2023 · 저자 페이지`). idPrefix = 펼친 칸 id의 앞(한 페이지에 목록이 둘이어도 겹치지 않게).
 * renderLead = 줄 머리를 링크 대신 다른 것으로(지도 카드의 이름 = 지도에서 그 사람의 선만 — 단추) · renderEnd = 줄 끝(카드의 작은 글 링크
 * `저자 페이지`) · activeKey = 지금 고른 줄(옅게 밝힌다).
 */
export function PositionLines(props: {
  rows: readonly PositionLineView[];
  mode: "line" | "table" | "card";
  from: string;
  idPrefix: string;
  label: string;
  columns?: readonly string[];
  empty?: ReactNode;
  renderLead?: (row: PositionLineView) => ReactNode;
  renderEnd?: (row: PositionLineView) => ReactNode;
  activeKey?: string | null;
}) {
  const { rows, mode, from, idPrefix } = props;
  const { open, setOpen, rootRef, onKeyDown } = useOneOpen();
  const panelId = (key: string) => `${idPrefix}-src-${key}`;
  const toggle = (key: string) => setOpen(open === key ? null : key);
  if (rows.length === 0) return <>{props.empty ?? null}</>;

  if (mode === "card") {
    return (
      <div ref={rootRef} onKeyDown={onKeyDown} className="pl-list" role="list" aria-label={props.label} style={{ fontSize: FS[0] }}>
        {rows.map((r) => {
          const name = plainText(r.cells[0] ?? []);
          const isOpen = open === r.key && r.sources != null;
          return (
            <div key={r.key} role="listitem" className="pl-item">
              <div className="pl-crow" data-active={props.activeKey === r.key ? "true" : undefined}>
                <span className="pl-clead">{props.renderLead ? props.renderLead(r) : <Segs segs={r.cells[0] ?? []} base="text" from={from} />}</span>
                {r.sources
                  ? <SourceButton open={isOpen} controls={panelId(r.key)} label={name} onToggle={() => toggle(r.key)} />
                  : <span className="pl-src" aria-hidden />}
                <span className="pl-crest">
                  <span className="pl-ctext">
                    {r.cells.slice(1).map((c, i) => (
                      <span key={i}>{i > 0 && <span className="pl-sep">{" · "}</span>}<Segs segs={c} base="muted" from={from} /></span>
                    ))}
                  </span>
                  {props.renderEnd && <span className="pl-cend">{props.renderEnd(r)}</span>}
                </span>
              </div>
              {isOpen && <SourcePanelBox id={panelId(r.key)} label={`${name} 출처`} panel={r.sources!} from={from} />}
            </div>
          );
        })}
      </div>
    );
  }

  if (mode === "line") {
    return (
      <div ref={rootRef} onKeyDown={onKeyDown} className="pl-list" role="list" aria-label={props.label} style={{ fontSize: FS[0] }}>
        {rows.map((r) => {
          const name = plainText(r.cells[0] ?? []);
          const isOpen = open === r.key && r.sources != null;
          if (r.role === "head") {
            // 회사 묶음 머리(저자 소속 이력) — 이름 한 줄 · 출처 없음(아래 줄마다 출처가 있다)
            return (
              <div key={r.key} role="listitem" className="pl-item pl-head">
                <span className="pl-lead"><Segs segs={r.cells[0] ?? []} base="text" from={from} /></span>
              </div>
            );
          }
          return (
            <div key={r.key} role="listitem" className={r.role === "sub" ? "pl-item pl-sub" : "pl-item"}>
              <div className="pl-row">
                <div className="pl-main">
                  <span className="pl-lead"><Segs segs={r.cells[0] ?? []} base="text" from={from} /></span>
                  {r.cells.length > 1 && (
                    <span className="pl-rest">
                      {r.cells.slice(1).map((c, i) => (
                        <span key={i} className={`pl-cell ${i === 0 && r.cells.length > 2 ? "pl-place" : "pl-aside"}`}>
                          <span className="pl-sep">{" · "}</span>
                          <Segs segs={c} base={i === 0 ? "text" : "muted"} from={from} />
                        </span>
                      ))}
                    </span>
                  )}
                </div>
                {r.sources
                  ? <SourceButton open={isOpen} controls={panelId(r.key)} label={name} onToggle={() => toggle(r.key)} />
                  : <span className="pl-src" aria-hidden />}
              </div>
              {isOpen && <SourcePanelBox id={panelId(r.key)} label={`${name} 출처`} panel={r.sources!} from={from} />}
            </div>
          );
        })}
      </div>
    );
  }

  const columns = props.columns ?? [];
  return (
    <div ref={rootRef} onKeyDown={onKeyDown} className="pl-list" style={{ fontSize: FS[0] }}>
      <div role="table" aria-label={props.label}>
        <div role="rowgroup">
          <div role="row" className="pl-thead" style={{ color: "var(--muted)", fontSize: FS_BADGE }}>
            {columns.map((c, i) => <span key={i} role="columnheader" className={`pl-th pl-c${i}`}>{c}</span>)}
          </div>
        </div>
        <div role="rowgroup">
          {rows.map((r) => {
            const name = plainText(r.cells[0] ?? []);
            const isOpen = open === r.key && r.sources != null;
            return (
              <div key={r.key} className="pl-item">
                <div role="row" className="pl-trow">
                  {r.cells.slice(0, 4).map((c, i) => {
                    // 줄지 않는 꼬리(fixed — `(2017년)`)는 끝에 두고 앞(기관 이름)이 먼저 말줄임된다(§17.2 "기관 이름은 한 줄에서 말줄임").
                    const head = c.filter((sg) => !sg.fixed);
                    const tail = c.filter((sg) => sg.fixed);
                    return (
                      <span key={i} role="cell" className={`pl-c pl-c${i}${tail.length > 0 ? " pl-split" : ""}`}>
                        {tail.length > 0 ? (
                          <>
                            <span className="pl-shrink"><Segs segs={head} base={i === 0 ? "text" : "muted"} from={from} /></span>
                            <span className="pl-keep"><Segs segs={tail} base="muted" from={from} /></span>
                          </>
                        ) : <Segs segs={c} base={i === 0 ? "text" : "muted"} from={from} />}
                      </span>
                    );
                  })}
                  <span role="cell" className="pl-c pl-compact"><Segs segs={r.compact ?? r.cells.slice(1).flat()} base="muted" from={from} /></span>
                  <span role="cell" className="pl-c4">
                    {r.sources
                      ? <SourceButton open={isOpen} controls={panelId(r.key)} label={name} onToggle={() => toggle(r.key)} />
                      : <span className="pl-src" aria-hidden />}
                  </span>
                </div>
                {isOpen && <SourcePanelBox id={panelId(r.key)} label={`${name} 출처`} panel={r.sources!} from={from} />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * 출처 칸이 딸린 한 줄(저자 머리 `지금 소속: X (2026년 11월 확인)` — §17.3). 줄 끝 `출처 ▾`(출처가 없으면 단추 없이) · 펼치면 줄 바로 아래.
 * 바깥 누름·Esc로 닫힘은 목록과 같다.
 */
export function SourceLine(props: { segs: readonly Seg[]; sources: SourcePanel | null; from: string; id: string; label: string }) {
  const { open, setOpen, rootRef, onKeyDown } = useOneOpen();
  const isOpen = open === props.id && props.sources != null;
  return (
    <div ref={rootRef} onKeyDown={onKeyDown} className="pl-list" style={{ fontSize: FS[0] }}>
      <div className="pl-row pl-solo">
        <div className="pl-main"><span className="pl-lead"><Segs segs={props.segs} base="text" from={props.from} /></span></div>
        {props.sources && (
          <SourceButton open={isOpen} controls={props.id} label={props.label} onToggle={() => setOpen(isOpen ? null : props.id)} />
        )}
      </div>
      {isOpen && <SourcePanelBox id={props.id} label={`${props.label} 출처`} panel={props.sources!} from={props.from} />}
    </div>
  );
}

/**
 * 세로 고르기 목록(§17.1 규칙 5) — 라벨이 길면 좁은 탭에 욱여넣지 않고 한 문장짜리 항목을 세로로 쌓는다(460에서도 글이 잘리지 않게).
 * 항목마다 누르는 높이 44 · 고른 것 = aria-checked + 굵게 + 왼쪽 막대(색만으로 가르지 않는다). 링크로 고르는 범위 고르기(서버)는
 * 같은 클래스(pl-choice)를 쓴다.
 */
export function ChoiceList<K extends string>(props: {
  label: string;
  options: readonly { key: K; text: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div role="radiogroup" aria-label={props.label} className="pl-choices">
      {props.options.map((o) => {
        const on = o.key === props.value;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={on} className="pl-choice" onClick={() => props.onChange(o.key)}
            style={{ fontSize: FS[0], fontWeight: on ? 600 : 400 }}>
            {o.text}
          </button>
        );
      })}
    </div>
  );
}
