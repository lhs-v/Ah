"use client";

/**
 * 기관 페이지의 고르는 블록 둘(기관 스펙 §17.4 기관) — 재료는 서버가 자리 한 벌에서 세운다(institutions/position-view.ts) · 말은 §17.1 용어집.
 *   - 논문: 고르기 둘(`X가 소속으로 적힌 논문 N편` · `저자가 X로 오기 전에 쓴 논문 N편` — 세로 목록, §17.1 규칙 5) + 행 두 줄 고정
 *     (`해 · 제목(두 줄까지)` / `사람 셋 + 외 N명` 또는 `팀 이름으로만 적힘` · 둘째 목록은 `Łukasz Kaiser · 2021년 논문부터 OpenAI 소속으로 적힘`).
 *     둘째 목록의 설명은 한 번(`이 논문들에는 X가 소속으로 적혀 있지 않습니다. …`). 따로 선 '오기 전' 절과 점프 곁말은 없앴다(감사 §2-2).
 *   - 사람: 고르기 넷(논문에 적힌 · 온 · 간 · 지금 확인된 사람) → 흐름 요약 + `지도에서 오간 사람 보기 →`(한눈 자리 — 표 위, 사용자 11-18) →
 *     열 머리 도움말 한 번 → 표 한 벌(자리 줄 부품 — 표 꼴 · 앞 15명 + `N명 모두 보기 ▾` · 적힌 해부터 떠난 뒤까지의 사슬을 누르면 사람 카드 —
 *     출처 보이기 B, 2026-11-18) → 표 끝 합쳐진 기관 덧말 한 번(지금 보이는 줄의 그때 이름 — §17.1 규칙 6). 서재 저자 표·유입 표·유출 표는 이 표 한
 *     벌로 합쳤다.
 *   - 긴 목록은 접는다: 논문 20편 · 사람 15명 뒤로 `N편/N명 모두 보기 ▾`(사용자 11-18 — Google 논문 50편 · OpenAI 사람 103명).
 * 고르기는 이 화면 안의 상태다(주소를 바꾸지 않는다 — 범위 고르기만 주소 ?scope=).
 */
import { useState } from "react";
import RowLink from "@/app/row-link";
import { withFrom } from "@/app/nav-back";
import { ChoiceList, PositionLines } from "@/app/position-line";
import { MergeNote, Segs } from "@/app/position-parts";
import { FS, GAP, TOUCH_TARGET } from "@/app/home/home-scale";
import type { InstitutionPaperRowView, PeopleRowView, Seg } from "@/institutions/position-view";
import { firstPeopleView, showAllText, unionMergeFacts, type PeopleView } from "@/institutions/position-words";

/** 접힌 목록의 앞 몇 줄(사용자 11-18). */
export const PAPERS_SHOWN = 20;
export const PEOPLE_SHOWN = 15;

/** `N편 모두 보기 ▾` / `N편 접기 ▴` — 누르는 높이 44 · aria-expanded. text를 주면 그 말(저자 페이지 · /institutions 오간 사람). */
export function ShowAll(props: { n: number; unit: "명" | "편"; open: boolean; onToggle: () => void; controls: string; text?: string }) {
  return (
    <button type="button" aria-expanded={props.open} aria-controls={props.controls} onClick={props.onToggle}
      style={{ display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, padding: 0, border: 0, background: "transparent", fontFamily: "inherit", fontSize: FS[0], color: "var(--link)", cursor: "pointer" }}>
      {props.text ?? showAllText(props.n, props.unit, props.open)}
      <span aria-hidden style={{ marginLeft: 4 }}>{props.open ? "▴" : "▾"}</span>
    </button>
  );
}

const H2: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };

/** 논문 행 하나 — 해 · 제목(두 줄까지) / 둘째 줄. external = 원문 링크(새 창 · 제목 끝 ↗ — 저자 대표 논문). 저자 서재 논문·대표 논문도 이 행이다. */
export function PaperRow(props: { row: InstitutionPaperRowView & { external?: boolean }; from: string }) {
  const { row, from } = props;
  return (
    <div className="pl-paper" style={{ fontSize: FS[0] }}>
      <span style={{ color: "var(--muted)" }}>{row.year ?? "—"}</span>
      {row.external ? (
        <a href={row.href} target="_blank" rel="noopener noreferrer" className="pl-paper-title" style={{ color: "var(--text)", textDecoration: "none", lineHeight: 1.45 }}>
          {`${row.title} ↗`}
        </a>
      ) : (
        <RowLink href={withFrom(row.href, from)} className="pl-paper-title" style={{ color: "var(--text)", textDecoration: "none", lineHeight: 1.45 }}>
          {row.title}
        </RowLink>
      )}
      <span className="pl-paper-second" style={{ color: "var(--muted)", marginTop: 2 }}>
        <Segs segs={row.second} base="muted" from={from} />
      </span>
    </div>
  );
}

export function InstitutionPaperLists(props: {
  ownLabel: string;
  own: readonly InstitutionPaperRowView[];
  ownEmpty: string;
  beforeLabel: string;
  before: readonly InstitutionPaperRowView[];
  beforeNote: string;
  from: string;
}) {
  const [list, setList] = useState<"own" | "before">("own");
  const [all, setAll] = useState(false);
  const hasBefore = props.before.length > 0;
  const rows = list === "own" || !hasBefore ? props.own : props.before;
  const shown = all ? rows : rows.slice(0, PAPERS_SHOWN);
  return (
    <section id="papers" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
      <h2 style={H2}>논문</h2>
      {hasBefore ? (
        <ChoiceList
          label="논문 목록 고르기"
          options={[{ key: "own" as const, text: props.ownLabel }, { key: "before" as const, text: props.beforeLabel }]}
          value={list}
          onChange={(v) => { setList(v); setAll(false); }}
        />
      ) : (
        <p style={{ fontSize: FS[0], color: "var(--text)", margin: "0 0 8px" }}>{props.ownLabel}</p>
      )}
      {list === "before" && hasBefore && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", lineHeight: 1.5 }}>{props.beforeNote}</p>}
      <div id="papers-rows">
        {rows.length === 0
          ? <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{props.ownEmpty}</p>
          : shown.map((r) => <PaperRow key={r.paperId} row={r} from={props.from} />)}
      </div>
      {rows.length > PAPERS_SHOWN && <ShowAll n={rows.length} unit="편" open={all} onToggle={() => setAll(!all)} controls="papers-rows" />}
    </section>
  );
}

export function InstitutionPeople(props: {
  options: readonly { key: PeopleView; text: string }[];
  columns: readonly string[];
  help: string;
  rows: readonly PeopleRowView[];
  teamNote: string | null;
  flows: readonly (readonly Seg[])[];
  mapHref: string | null;
  mapText: string;
  empty: string;
  from: string;
}) {
  // 처음 고른 것 = 사람이 있는 첫 고르기(팀 이름으로만 적힌 기관은 "논문에 적힌 사람"이 0이라 빈 표로 열리지 않게)
  const [view, setView] = useState<PeopleView>(() => firstPeopleView(props.rows)); // 지도 기관 카드와 같은 첫 보기(position-words)
  const [all, setAll] = useState(false);
  const rows = props.rows.filter((r) => r.views.includes(view));
  const shown = all ? rows : rows.slice(0, PEOPLE_SHOWN);
  return (
    <section id="people" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
      <h2 style={H2}>사람</h2>
      <ChoiceList label="사람 고르기" options={props.options} value={view} onChange={(v) => { setView(v); setAll(false); }} />
      {/* 한눈 자리 — 흐름 요약과 지도 링크는 표 위(표가 100줄이어도 먼저 보인다) */}
      {props.flows.length > 0 && (
        <div style={{ margin: "0 0 4px", fontSize: FS[0], lineHeight: 1.6 }}>
          {props.flows.map((f, i) => <div key={i}><Segs segs={f} base="muted" from={props.from} /></div>)}
        </div>
      )}
      {props.mapHref && (
        <p style={{ fontSize: FS[0], margin: "0 0 8px" }}>
          <a href={withFrom(props.mapHref, props.from)} style={{ color: "var(--link)", textDecoration: "none" }}>{props.mapText}</a>
        </p>
      )}
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", lineHeight: 1.5 }}>{props.help}</p>
      <div id="people-rows">
        <PositionLines
          rows={shown} mode="table" columns={props.columns} from={props.from} idPrefix={`people-${view}`} label="사람"
          empty={<p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{props.empty}</p>}
        />
      </div>
      {rows.length > PEOPLE_SHOWN && <ShowAll n={rows.length} unit="명" open={all} onToggle={() => setAll(!all)} controls="people-rows" />}
      {/* 표 끝 합쳐진 기관 덧말 한 번 — 지금 보이는 줄(고르기 · 접기를 따른다)의 그때 이름만 */}
      <MergeNote facts={unionMergeFacts(shown.map((r) => r.merged))} style={{ marginTop: 8 }} />
      {props.teamNote && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "8px 0 0", lineHeight: 1.5 }}>{props.teamNote}</p>}
    </section>
  );
}
