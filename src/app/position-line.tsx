"use client";

/**
 * 자리 줄 목록 — "사람 · 기관 · 때" 줄(기관 스펙 §17.2 · 방향 A). 재료는 서버가 자리 한 벌에서 세운 보이는 재료(institutions/position-view.ts —
 * 직렬화 가능한 조각)이고 이 부품은 그리기만 한다 — 저자 칸을 다시 접지 않는다. 조각 · 출처 줄 · 합쳐진 기관 덧말은 position-parts.tsx, 사람 카드는
 * person-card.tsx(논문 저자 블록은 paper-author-block.tsx가 같은 카드로 그린다).
 *   - 페이지 주인 쪽은 뺀다 — 기관 페이지·지도는 사람 이름으로, 저자 페이지는 기관 이름으로 시작한다.
 *   - 글자: 이름·기관 FS[0] --text(이름이 링크 — 같은 글 링크 모양: --text + 옅은 밑줄) · 해와 덧말 FS[0] --muted · 덧말 안의 기관 이름만 --text.
 *   - 출처 보이기(§17.3 · 2026-11-18 사용자 결정 B): 줄의 때 부분이 누르는 곳(점선 밑줄 · 누르는 높이 44 · 키보드 초점 · 호버 전용 정보 없음):
 *     표 꼴(기관 사람 표)·카드 꼴(지도 오간 사람)은 사람 카드를 띄우고, 줄 꼴(저자 소속 이력)과 저자 머리(NowLine)는 그 줄 바로 아래 출처 줄을
 *     편다(디스클로저 — 한 번에 하나 · Enter·Space로 열고 Esc로 닫는다 · 초점은 누른 곳으로). 옛 줄 끝 `출처 ▾` 알약은 걷었다.
 *   - 행 계약(감사 §4-12): 높이는 꼴이 정한다 — 줄 안에 칩·배지 없음 · 칸은 한 줄에서 말줄임(전체는 카드 · 펼친 칸) · 줄 높이 = 누르는 높이 44.
 *     좁은 칸(GRAPH_COVER_MAX_W 599 이하 — globals.css 컨테이너 질의)에서는 두 줄(`이름` / `기관 · 해 · 덧말`) · 표 꼴은 둘째 줄이 화살 사슬.
 *   - 이름 옆 기호(†·*·✓) 없음 — 확실성은 낱말("확인")과 출처 줄이 진다.
 * 링크는 경로만 받아 ?from=을 싣는다(withFrom). 클래스(pl-* · pc-*)는 globals.css의 배치 규칙이고, 글자 크기·색은 home-scale 상수·CSS 변수다.
 */
import { useEffect, useState, type ReactNode } from "react";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { Segs, SourceList, plainText } from "@/app/position-parts";
import { CardPop, CardTap, useCardHost } from "@/app/person-card";
import type { PositionLineView, Seg, SourcePanel } from "@/institutions/position-view";
import { EMPTY_CELL } from "@/institutions/position-words";

/** 그 자리에서 펴는 칸 — 한 번에 하나 · Esc로 닫는다(초점은 누른 곳으로). 바깥 누름으로는 닫지 않는다(디스클로저 — 읽는 동안 그대로). */
function useDisclosure(prefix: string) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (open == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      requestAnimationFrame(() => document.getElementById(`${prefix}-tap-${open}`)?.focus());
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, prefix]);
  return {
    open,
    ids: (key: string) => ({ tap: `${prefix}-tap-${key}`, panel: `${prefix}-src-${key}` }),
    toggle: (key: string) => setOpen(open === key ? null : key),
  };
}

/** 줄 머리 뒤의 칸들(` · ` 구분 — 앞 칸이 덧말보다 늦게 줄어든다). plain = 누르는 곳 안(링크를 글로). */
function RestCells(props: { cells: readonly Seg[][]; from: string; plain?: boolean }) {
  return (
    <>
      {props.cells.map((c, i) => (
        <span key={i} className="pl-cell">
          <span className="pl-sep">{" · "}</span>
          <Segs segs={c} base={i === 0 ? "text" : "muted"} from={props.from} plain={props.plain} />
        </span>
      ))}
    </>
  );
}

/** 표 사슬의 칸 셋(적힌 해 · 오기 전 · 떠난 뒤 — 열 머리 아래 서는 하위 격자) + 좁은 칸 사슬. 줄지 않는 꼬리(fixed — `(2017년)`)는 끝에 두고
 *  앞(기관 이름)이 먼저 말줄임된다. 셋이 한 칸(aria-colspan 3)이라 칸 역할은 바깥 칸이 진다. */
function ChainCells(props: { row: PositionLineView; from: string; plain: boolean }) {
  const { row, from, plain } = props;
  return (
    <>
      {row.cells.slice(1, 4).map((c, i) => {
        const head = c.filter((sg) => !sg.fixed);
        const tail = c.filter((sg) => sg.fixed);
        // 빈칸(`—`)은 누르는 곳 안에서도 밑줄을 긋지 않는다(사슬의 글만 밑줄)
        const empty = plainText(c) === EMPTY_CELL;
        return (
          <span key={i} className={`pl-c pl-c${i + 1}${tail.length > 0 ? " pl-split" : ""}${empty ? " pl-empty" : ""}`}>
            {tail.length > 0 ? (
              <>
                <span className="pl-shrink"><Segs segs={head} base="muted" from={from} plain={plain} /></span>
                <span className="pl-keep"><Segs segs={tail} base="muted" from={from} plain={plain} /></span>
              </>
            ) : <Segs segs={c} base="muted" from={from} plain={plain} />}
          </span>
        );
      })}
      <span className="pl-c pl-compact"><Segs segs={row.compact ?? row.cells.slice(1).flat()} base="muted" from={from} plain={plain} /></span>
    </>
  );
}

/**
 * 자리 줄 목록. mode
 *   - line(저자 소속 이력 — `기관 · 적힌 해 · 함께 적힌 기관`, role head·sub로 회사 묶음): 기관 이름 뒤가 누르는 곳 — 그 줄 바로 아래 출처 줄을 편다.
 *   - table(기관 사람 표 — columns 넷: 사람 · 적힌 해 · 오기 전 · 떠난 뒤): 적힌 해부터 떠난 뒤까지가 한 누르는 곳(좁은 칸은 둘째 줄 사슬) — 사람 카드.
 *   - card(지도 오간 사람 카드 — `이름` / `2020–2022 → 2022–2023 · 저자 페이지`): 해 사슬이 누르는 곳 — 사람 카드.
 * idPrefix = 누르는 곳·칸 id의 앞(한 페이지에 목록이 둘이어도 겹치지 않게). renderLead = 줄 머리를 링크 대신 다른 것으로(지도 카드의 이름 =
 * 지도에서 그 사람의 선만 — 단추) · renderEnd = 줄 끝(카드의 작은 글 링크 `저자 페이지`) · activeKey = 지금 고른 줄(옅게 밝힌다) · short = 누르는 곳을
 * 글 높이로(지도 옆 카드 — 마우스 자리 · 지도 시트는 44).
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
  short?: boolean;
}) {
  const { rows, mode, from, idPrefix } = props;
  const host = useCardHost(idPrefix);
  const disclosure = useDisclosure(idPrefix);
  if (rows.length === 0) return <>{props.empty ?? null}</>;

  if (mode === "card") {
    return (
      <div className="pl-list" role="list" aria-label={props.label} style={{ fontSize: FS[0] }}>
        {rows.map((r) => {
          const rest = r.cells.slice(1);
          return (
            <div key={r.key} role="listitem" className="pl-item">
              <div className="pl-crow" data-active={props.activeKey === r.key ? "true" : undefined}>
                <span className="pl-clead">{props.renderLead ? props.renderLead(r) : <Segs segs={r.cells[0] ?? []} base="text" from={from} />}</span>
                <span className="pl-crest">
                  {r.card ? (
                    <CardTap host={host} cardKey={r.key} className="pl-ctext" short={props.short}>
                      <span>{rest.map((c, i) => <span key={i}>{i > 0 && " · "}<Segs segs={c} base="muted" from={from} plain /></span>)}</span>
                    </CardTap>
                  ) : (
                    <span className="pl-ctext">{rest.map((c, i) => <span key={i}>{i > 0 && " · "}<Segs segs={c} base="muted" from={from} /></span>)}</span>
                  )}
                  {props.renderEnd && <span className="pl-cend">{props.renderEnd(r)}</span>}
                </span>
              </div>
              <CardPop host={host} cardKey={r.key} card={r.card} from={from} />
            </div>
          );
        })}
      </div>
    );
  }

  if (mode === "line") {
    return (
      <div className="pl-list" role="list" aria-label={props.label} style={{ fontSize: FS[0] }}>
        {rows.map((r) => {
          if (r.role === "head") {
            // 회사 묶음 머리(저자 소속 이력) — 이름 한 줄 · 출처 없음(아래 줄마다 출처가 있다)
            return (
              <div key={r.key} role="listitem" className="pl-item pl-head">
                <span className="pl-lead"><Segs segs={r.cells[0] ?? []} base="text" from={from} /></span>
              </div>
            );
          }
          const rest = r.cells.slice(1);
          const { tap, panel } = disclosure.ids(r.key);
          const isOpen = disclosure.open === r.key && r.sources != null;
          return (
            <div key={r.key} role="listitem" className={r.role === "sub" ? "pl-item pl-sub" : "pl-item"}>
              <div className="pl-row">
                <div className="pl-main">
                  <span className="pl-lead"><Segs segs={r.cells[0] ?? []} base="text" from={from} /></span>
                  {rest.length > 0 && (r.sources ? (
                    <button id={tap} type="button" className="pl-rest pc-tap" aria-expanded={isOpen} aria-controls={panel} onClick={() => disclosure.toggle(r.key)}>
                      <RestCells cells={rest} from={from} plain />
                    </button>
                  ) : <span className="pl-rest"><RestCells cells={rest} from={from} /></span>)}
                </div>
              </div>
              {isOpen && <SourceList id={panel} label={`${plainText(r.cells[0] ?? [])} 출처`} panel={r.sources!} from={from} />}
            </div>
          );
        })}
      </div>
    );
  }

  const columns = props.columns ?? [];
  return (
    <div className="pl-list" style={{ fontSize: FS[0] }}>
      <div role="table" aria-label={props.label}>
        <div role="rowgroup">
          <div role="row" className="pl-thead" style={{ color: "var(--muted)", fontSize: FS_BADGE }}>
            {columns.map((c, i) => <span key={i} role="columnheader" className={`pl-th pl-c${i}`}>{c}</span>)}
          </div>
        </div>
        <div role="rowgroup">
          {rows.map((r) => (
            <div key={r.key} className="pl-item">
              <div role="row" className="pl-trow">
                <span role="cell" className="pl-c pl-c0"><Segs segs={r.cells[0] ?? []} base="text" from={from} /></span>
                {/* 사슬 — 적힌 해 · 오기 전 · 떠난 뒤(좁은 칸은 둘째 줄 화살 사슬)가 한 누르는 곳: 사람 카드 */}
                {r.card ? (
                  <span role="cell" aria-colspan={3} className="pl-chain">
                    <CardTap host={host} cardKey={r.key} className="pl-chain-in"><ChainCells row={r} from={from} plain /></CardTap>
                  </span>
                ) : (
                  <span role="cell" aria-colspan={3} className="pl-chain"><span className="pl-chain-in"><ChainCells row={r} from={from} plain={false} /></span></span>
                )}
              </div>
              <CardPop host={host} cardKey={r.key} card={r.card} from={from} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 홀로 선 한 줄(저자 머리 `지금 소속: X (2026년 11월 확인)` — §17.3). 마지막 링크 뒤의 글(괄호 확인 달 · 링크가 없으면 줄 전체 — `지금 소속: 확인된
 * 기록 없음`)이 누르는 곳 — 그 줄 바로 아래 출처 줄을 편다(소속 이력과 같은 디스클로저). 출처가 없으면 글만.
 */
export function NowLine(props: { segs: readonly Seg[]; sources: SourcePanel | null; from: string; id: string; label: string }) {
  const { segs, sources, from, id } = props;
  const disclosure = useDisclosure(id);
  const lastLink = segs.reduce((at, s, i) => (s.href != null ? i : at), -1);
  const lead = segs.slice(0, lastLink + 1);
  // 꼬리의 앞 빈칸(` (2026년 11월 확인)`)은 따로 선 칸의 머리라 접혀 사라진다 — 빈칸 하나를 칸 사이에 따로 둔다
  const tail = segs.slice(lastLink + 1).map((s, i) => (i === 0 && lead.length > 0 ? { ...s, text: s.text.replace(/^\s+/, "") } : s));
  const { tap, panel } = disclosure.ids("now");
  const isOpen = disclosure.open === "now" && sources != null;
  return (
    <div className="pl-list" style={{ fontSize: FS[0] }}>
      <div className="pl-row pl-solo">
        <div className="pl-main">
          {lead.length > 0 && <span className="pl-lead"><Segs segs={lead} base="text" from={from} /></span>}
          {lead.length > 0 && tail.length > 0 && <span className="pl-sep">{" "}</span>}
          {sources && tail.length > 0 ? (
            <button id={tap} type="button" className="pl-rest pc-tap" aria-expanded={isOpen} aria-controls={panel} onClick={() => disclosure.toggle("now")}>
              <span className="pl-cell"><Segs segs={tail} base="text" from={from} plain /></span>
            </button>
          ) : tail.length > 0 && <span className="pl-rest"><span className="pl-cell"><Segs segs={tail} base="text" from={from} /></span></span>}
        </div>
      </div>
      {isOpen && <SourceList id={panel} label={`${props.label} 출처`} panel={sources!} from={from} />}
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
