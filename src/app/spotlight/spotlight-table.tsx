"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { apiCall, type EntityApiResult } from "@/app/api-call";
import { withFrom } from "@/app/nav-back";
import { BAR_W, CHIP_MIN_H, FS, FS_BADGE, GAP, LIST_ROW_H, LIST_TIME_W, RADIUS, ROW_BAR_ALPHA } from "@/app/home/home-scale";
import { timeLabel, toneColor } from "@/app/home/spotlight-rotation";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { isUuid } from "@/lib/uuid";
import type { CardFactors, CardView, LiveFactors } from "@/spotlight/types";
import type { FeedbackAction } from "@/app/api/spotlight/shared";
import type { MenuAction } from "@/app/home/spotlight-rotation";
import { FAMILY_LABEL, type KindId } from "@/spotlight/kinds";

/**
 * /spotlight 표(스펙 §7 · SP13) — 전 카드 점수순 + 행 펼침 요인 내역 + 종류별 조절 되돌리기 + 숨긴 카드 복구 + 기록 초기화.
 *
 * 행은 홈 "서재 소식" 목록 행과 같은 모양이다(스펙 §5 요소 11 — 48px 두 줄 · 오른쪽 시각 폭 56 · 왼쪽 3px 앵커 막대 0.6 ·
 * 가 본 것 흐림). 같은 카드를 두 화면이 다르게 그리면 "이게 그 카드인가"를 다시 맞춰야 한다. 치수는 home-scale 표 한 벌.
 * 행 오른쪽 끝의 점수가 곧 펼침 버튼이다 — 점수(정보)를 누르면 그 점수가 어떻게 나왔는지가 펼쳐진다("내역" 글자 버튼을
 * 행마다 되풀이하지 않는다).
 * 요인 내역은 요인 이름과 값을 한 칩에 짝지어 스펙의 곱셈식 순서대로 두 줄로 세운다(잡이 계산한 기본 점수 / 지금 곱하는 요인).
 * 1.0(영향 없음)인 요인은 흐리게, 움직인 요인은 진하게 — 어느 요인이 이 카드를 올리고 내렸는지가 한눈에 읽힌다.
 * 행 DOM id = 카드 id: 홈 카드 ⋯ "왜 이 카드인가"가 /spotlight#<id>로 오면 그 행을 펼치고 표시한다(브라우저가 그 자리로 스크롤).
 * 그 카드가 지금 행에 없으면(방문으로 빠짐·숨김·만료) 표 위에 한 줄로 알린다 — 말없이 맨 위만 보여 주지 않게(hashTargetOf).
 * 쓰기는 전부 apiCall → 성공이면 router.refresh()(서버 컴포넌트가 다시 읽는다), 실패는 그 조작이 있는 섹션 머리의 인라인
 * 문구(alias-table 관례 — 페이지 맨 위에 띄우면 어느 조작이 실패했는지 화면에서 짝이 안 맞는다).
 * 0건인 섹션(조절·숨긴 카드·기록)은 제목째 그리지 않는다 — 정보 없는 자리표시를 두지 않는다.
 * 기록 초기화만 확인 한 번(window.confirm — 되돌릴 수 없는 일괄 삭제, author-identity-controls 관례).
 */

export type SpotlightRow = {
  view: CardView; factors: CardFactors; baseScore: number; live: LiveFactors; score: number; seenCount: number;
};
/** cards = 그 종류의 지금 활성 카드 수(조절이 실제로 몇 장에 걸리는지). */
export type PrefRow = { kind: KindId; label: string; glyph: string; multiplier: number; cards: number };
export type HiddenRow = { id: string; kindLabel: string; glyph: string; subject: string };
/** 초기화가 지우는 기록의 양 — seen = 노출 합계, clicked = 눌러 본 카드 수, visited = 방문한 대상 수. */
export type RecordCounts = { seen: number; clicked: number; visited: number };

/** 기본 점수 요인(잡이 계산 — 스펙 §3 "요인" 첫 표)과 요청 시 요인(둘째 표) — 낱말은 스펙 §7 요인 내역 예 그대로. */
const BASE_FACTORS: readonly (readonly [Exclude<keyof CardFactors, "demote">, string])[] = [
  ["kind", "종류"], ["magnitude", "크기"], ["rarity", "드묾"], ["distance", "거리"], ["verify", "확인"],
];
const LIVE_FACTORS: readonly (readonly [keyof LiveFactors, string])[] = [
  ["freshness", "신선도"], ["seen", "본 횟수"], ["pref", "내 조절"], ["novelty", "안 가본 곳"],
];

/** 요인 값 — 소수 둘째 자리에서 끝 0 하나만 뗀다(1.0 · 0.5 · 1.15). 자릿수가 들쭉날쭉하지 않아 칩끼리 비교가 된다. */
export function fmtFactor(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2).replace(/0$/, "") : "—";
}

/** 점수 — 소수 둘째 자리 고정. 0이 아닌데 0.01 미만이면 "<0.01"("0.00"은 "점수 없음"으로 읽힌다 — 신선도가 거의 끝난 카드). */
export function fmtScore(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return n > 0 && n < 0.005 ? "<0.01" : n.toFixed(2);
}

type Term = { label: string; value: number; neutral: boolean };
type Terms = { base: Term[]; baseScore: number; live: Term[]; score: number };

/** 곱셈식의 항. kind(종류 기본값)는 곱하는 배수가 아니라 출발값이라 "영향 없음"으로 흐리게 하지 않는다. */
function factorTerms(r: Pick<SpotlightRow, "factors" | "baseScore" | "live" | "score">): Terms {
  const term = (label: string, value: number, multiplier: boolean): Term => ({ label, value, neutral: multiplier && fmtFactor(value) === "1.0" });
  // 낮춤(demote)은 수집기가 낮춘 카드에만 있다(옛 행·보통 카드엔 키가 없다) — 1이 아닐 때만 확인 뒤에 한 항으로 붙인다.
  const demote = r.factors.demote;
  const demoteTerm = demote != null && fmtFactor(demote) !== "1.0" ? [term("낮춤", demote, true)] : [];
  return {
    base: [...BASE_FACTORS.map(([k, label]) => term(label, r.factors[k], k !== "kind")), ...demoteTerm],
    baseScore: r.baseScore,
    live: LIVE_FACTORS.map(([k, label]) => term(label, r.live[k], true)),
    score: r.score,
  };
}

/** 요인 내역 두 줄의 글자판(스펙 §7) — 우변은 저장·계산된 점수다(반올림한 요인을 다시 곱하지 않는다 — 표기 오차를 점수로
 *  만들지 않게). 화면은 같은 항을 칩으로 그리고, 이 글자판은 행의 title(복사·보조기기용)이 된다. */
export function factorLine(r: Pick<SpotlightRow, "factors" | "baseScore" | "live" | "score">): { base: string; live: string } {
  const t = factorTerms(r);
  const join = (ts: Term[]) => ts.map((x) => `${x.label} ${fmtFactor(x.value)}`).join(" × ");
  return { base: `${join(t.base)} = 기본 ${fmtScore(t.baseScore)}`, live: `× ${join(t.live)} = ${fmtScore(t.score)}` };
}

const btn: React.CSSProperties = {
  fontSize: FS_BADGE, minHeight: CHIP_MIN_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS,
  border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer", flex: "0 0 auto",
};
const h2: React.CSSProperties = { fontSize: FS[1], margin: `${GAP.block}px 0 ${GAP.inner}px` };
const note: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: 0 };
const listReset: React.CSSProperties = { margin: 0, padding: 0, listStyle: "none" };
const muted: React.CSSProperties = { color: "var(--muted)" };
const nums: React.CSSProperties = { fontVariantNumeric: "tabular-nums" };
const lineRow: React.CSSProperties = { display: "flex", alignItems: "center", flexWrap: "wrap", gap: GAP.inner };
const simpleRow: React.CSSProperties = { display: "flex", alignItems: "center", gap: GAP.inner, fontSize: FS[0], minHeight: LIST_ROW_H, borderBottom: "1px solid var(--border)" };

/** 요인 칩 — 이름(작게, 흐리게)과 값(본문 크기)이 한 칸에 붙는다. 값이 1.0이면 그 요인은 이 카드에 아무 일도 하지 않았다. */
function Chip(props: { label: string; value: string; strong?: boolean; neutral?: boolean }) {
  const { label, value, strong, neutral } = props;
  return (
    <span
      style={{
        display: "inline-flex", alignItems: "baseline", gap: GAP.inner, padding: `0 ${GAP.inner}px`, whiteSpace: "nowrap",
        border: "1px solid var(--border)", borderRadius: RADIUS, background: "var(--surface)",
      }}
    >
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{label}</span>
      <span style={{ fontSize: strong ? FS[1] : FS[0], ...nums, color: neutral ? "var(--muted)" : "var(--text)", fontWeight: neutral ? 400 : 600 }}>{value}</span>
    </span>
  );
}

/** 곱셈식 기호(× =) — 꾸밈이 아니라 식의 일부라 보조기기에도 읽힌다(줄에 aria-label을 따로 달지 않는다). */
const Op = ({ children }: { children: string }) => <span style={muted}>{children}</span>;

/** 펼친 행 — 곱셈식 두 줄 + 메타 줄(갈래 · 앵커 · 근거 · 자동 · 노출) + 이 카드에서 바로 조절. 갈래 이름은 행의 종류 낱말이
 *  어느 묶음인지(반감기·본 횟수 원복이 갈래로 정해진다) 말한다 — 아래 신선도·본 횟수 칩을 읽는 열쇠. */
export function FactorBreakdown(props: { row: SpotlightRow; busy?: boolean; onAction?: (action: MenuAction) => void }) {
  const { row, busy = false, onAction } = props;
  const v = row.view;
  const t = factorTerms(row);
  const text = factorLine(row);
  // 메타 조각 — 빈 근거 조각은 자리를 비운다(구분점만 남기지 않는다 — R40).
  const meta: React.ReactNode[] = [<span key="family"><span aria-hidden>{v.glyph}</span> {FAMILY_LABEL[v.family]}</span>];
  if (v.anchor) meta.push(<span key="anchor"><span aria-hidden style={{ color: v.anchor.hue }}>●</span> {v.anchor.name}</span>);
  if (v.reason !== "") meta.push(<span key="reason">{v.reason}</span>);
  if (v.auto) meta.push(<span key="auto" title="LLM·큐레이터가 한 변경">자동</span>);
  meta.push(<span key="seen" style={nums}>노출 {row.seenCount}회</span>);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, padding: `${GAP.inner}px ${GAP.inner}px ${GAP.inner}px ${BAR_W + GAP.inner}px`, fontSize: FS[0] }}>
      <div style={lineRow} title={text.base}>
        {t.base.map((x, i) => (
          <span key={x.label} style={{ display: "contents" }}>
            {i > 0 && <Op>×</Op>}
            <Chip label={x.label} value={fmtFactor(x.value)} neutral={x.neutral} />
          </span>
        ))}
        <Op>=</Op>
        <Chip label="기본" value={fmtScore(t.baseScore)} />
      </div>
      <div style={lineRow} title={text.live}>
        {t.live.map((x) => (
          <span key={x.label} style={{ display: "contents" }}>
            <Op>×</Op>
            <Chip label={x.label} value={fmtFactor(x.value)} neutral={x.neutral} />
          </span>
        ))}
        <Op>=</Op>
        <Chip label="점수" value={fmtScore(t.score)} strong />
      </div>
      <div style={{ ...lineRow, ...muted }}>
        {meta.map((m, i) => (
          <span key={i} style={{ display: "contents" }}>
            {i > 0 && <span aria-hidden>·</span>}
            {m}
          </span>
        ))}
      </div>
      {onAction && (
        <div style={lineRow}>
          <button type="button" disabled={busy} onClick={() => onAction("less")} style={btn}>이 종류 덜 보기</button>
          <button type="button" disabled={busy} onClick={() => onAction("more")} style={btn}>이 종류 더 보기</button>
          <button type="button" disabled={busy} onClick={() => onAction("dismiss")} style={btn}>이 카드 그만 보기</button>
        </div>
      )}
    </div>
  );
}

function CardRow(props: {
  row: SpotlightRow; now: number; open: boolean; target: boolean; busy: boolean;
  onToggle: () => void; onAction: (action: MenuAction) => void;
}) {
  const { row, now, open, target, busy, onToggle, onAction } = props;
  const v = row.view;
  // 시각은 홈 목록과 같은 판정(timeLabel 한 벌 — 발견 갈래는 빈 칸, 폭은 남는다).
  const when = timeLabel(v, now);
  const panelId = `factors-${v.id}`;
  const line = factorLine(row);
  return (
    <li id={v.id} style={{ borderBottom: "1px solid var(--border)", background: target ? "var(--surface)" : undefined }}>
      <div style={{ display: "flex", alignItems: "stretch", height: LIST_ROW_H, boxSizing: "border-box", minWidth: 0 }}>
        {/* 앵커 막대(스펙 §5 요소 4·11) — 기본 ROW_BAR_ALPHA, #로 가리킨 행은 1.0(홈 목록의 "떠 있는 행"과 같은 문법). */}
        <span aria-hidden style={{ width: BAR_W, flex: "0 0 auto", background: v.anchor?.hue ?? RESIDUAL_HUE, opacity: target ? 1 : ROW_BAR_ALPHA }} />
        <Link
          href={withFrom(v.href, "/spotlight")}
          style={{
            flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center",
            padding: `0 ${GAP.inner}px`, textDecoration: "none",
          }}
        >
          <span style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, minWidth: 0 }}>
            <span
              title={v.subject}
              style={{
                flex: 1, minWidth: 0, fontSize: FS[0], whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                color: v.visited ? "var(--muted)" : "var(--text)", fontWeight: v.visited ? 400 : 600,
              }}
            >
              {v.subject}
            </span>
            <span title={when.title} style={{ width: LIST_TIME_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[0], ...muted, ...nums, whiteSpace: "nowrap" }}>
              {when.text}
            </span>
          </span>
          {/* 아랫줄 = 종류 낱말 + 변화 값 + 증감(스펙 §5 요소 11 — 홈 목록 행과 같은 글자, 글리프·구분점 없음). */}
          <span style={{ fontSize: FS[0], ...muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {`${v.kindLabel} ${v.payload}`}
            {v.delta && <span style={{ color: toneColor(v.delta.tone) }}>{` ${v.delta.text}`}</span>}
          </span>
        </Link>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={`점수 ${fmtScore(row.score)} — 요인 내역 ${open ? "접기" : "펼치기"}`}
          title={`${line.base}\n${line.live}`}
          onClick={onToggle}
          style={{ ...btn, fontSize: FS[0], ...nums, alignSelf: "center", minWidth: LIST_TIME_W, marginRight: GAP.inner, background: "none" }}
        >
          <span>{fmtScore(row.score)}</span> <span aria-hidden style={muted}>{open ? "▾" : "▸"}</span>
        </button>
      </div>
      {open && (
        <div id={panelId}>
          <FactorBreakdown row={row} busy={busy} onAction={onAction} />
        </div>
      )}
    </li>
  );
}

/**
 * /spotlight#<카드 id>의 대상 — 해시가 없거나 디코드할 수 없거나(잘못된 %) 카드 id 모양(uuid)이 아니면(#sp-prefs 같은 섹션
 * 앵커) null. present = 그 카드가 지금 행에 있나(없으면 방문으로 빠졌거나 숨겼거나 만료 — 표 위에 한 줄로 알린다).
 */
export function hashTargetOf(hash: string, ids: readonly string[]): { id: string; present: boolean } | null {
  let id: string;
  try {
    id = decodeURIComponent(hash.startsWith("#") ? hash.slice(1) : hash);
  } catch {
    return null;
  }
  return isUuid(id) ? { id, present: ids.includes(id) } : null;
}

/** 쓰기 조작이 있는 자리 — 실패 문구를 그 섹션 머리에 띄운다. */
type Section = "cards" | "prefs" | "hidden" | "records";

export function SpotlightTable(props: { rows: SpotlightRow[]; prefs: PrefRow[]; hidden: HiddenRow[]; records: RecordCounts; now: number }) {
  const { rows, prefs, hidden, records, now } = props;
  const router = useRouter();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [hash, setHash] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ section: Section; message: string } | null>(null);
  const rowIds = rows.map((r) => r.view.id);

  // 홈 카드 ⋯ "왜 이 카드인가"(스펙 §5 끝)는 /spotlight#<카드 id>로 온다 — 그 행을 펼치고 표시한 채로 보여 준다.
  // 해시는 마운트 때 한 번 읽는다(그 뒤 행이 바뀌어도 사용자가 접은 행을 다시 펼치지 않는다). 행에 있나는 렌더마다 다시
  // 판정한다 — 조작 뒤 refresh로 그 카드가 빠지면 표시가 "지금 후보가 아닙니다" 한 줄로 바뀐다.
  useEffect(() => {
    const h = window.location.hash;
    const t = hashTargetOf(h, rowIds);
    setHash(h);
    if (t?.present) setOpen(new Set([t.id]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const hashTarget = hashTargetOf(hash, rowIds);
  const target = hashTarget?.present ? hashTarget.id : null;

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function run(key: string, section: Section, call: () => Promise<EntityApiResult<unknown>>) {
    if (busy) return;
    setBusy(key);
    setError(null);
    const r = await call();
    setBusy(null);
    if (!r.ok) {
      setError({ section, message: r.error });
      return;
    }
    router.refresh();
  }

  const feedback = (cardId: string, action: FeedbackAction) =>
    void run(`${action}:${cardId}`, action === "restore" ? "hidden" : "cards", () => apiCall("/api/spotlight/feedback", "POST", { cardId, action }));

  function resetAll() {
    if (!window.confirm("노출·클릭·방문 기록과 종류별 조절을 모두 지우고 숨긴 카드를 되살릴까요? 되돌릴 수 없습니다.")) return;
    void run("reset", "records", () => apiCall("/api/spotlight/reset", "POST", {}));
  }

  /** 그 섹션의 조작이 실패했을 때만 — 섹션 머리(제목 아래·내용 위)에 한 줄. */
  const alertFor = (section: Section) =>
    error?.section === section ? <p role="alert" style={{ ...note, color: "var(--err)", marginBottom: GAP.inner }}>{error.message}</p> : null;

  const recordParts = [
    `노출 ${records.seen}회`, `클릭 ${records.clicked}장`, `방문 ${records.visited}곳`,
    `조절 ${prefs.length}종`, `숨긴 카드 ${hidden.length}장`,
  ];
  const hasRecords = records.seen + records.clicked + records.visited + prefs.length + hidden.length > 0;

  return (
    <>
      <section aria-label="카드">
        {alertFor("cards")}
        {hashTarget && !hashTarget.present && <p style={{ ...note, marginBottom: GAP.inner }}>이 카드는 지금 후보가 아닙니다</p>}
        {rows.length === 0 ? (
          <p style={note}>
            아직 카드가 없습니다 — 스포트라이트 잡이 서재의 변화와 발견을 모으면 여기에 점수순으로 쌓입니다(
            <Link href={withFrom("/status/jobs", "/spotlight")} style={{ color: "var(--link)" }}>잡 관리</Link>).
          </p>
        ) : (
          <ul style={{ ...listReset, borderTop: "1px solid var(--border)" }}>
            {rows.map((r) => (
              <CardRow
                key={r.view.id}
                row={r}
                now={now}
                open={open.has(r.view.id)}
                target={target === r.view.id}
                busy={busy != null}
                onToggle={() => toggle(r.view.id)}
                onAction={(action) => feedback(r.view.id, action)}
              />
            ))}
          </ul>
        )}
      </section>

      {prefs.length > 0 && (
        <section aria-labelledby="sp-prefs">
          <h2 id="sp-prefs" style={h2}>종류별 조절</h2>
          {alertFor("prefs")}
          <ul style={{ ...listReset, borderTop: "1px solid var(--border)" }}>
            {prefs.map((p) => (
              <li key={p.kind} style={simpleRow}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span aria-hidden style={muted}>{p.glyph}</span> {p.label}
                </span>
                <span style={{ ...muted, ...nums }}>카드 {p.cards}장</span>
                <span style={{ ...nums, fontWeight: 600, minWidth: LIST_TIME_W, textAlign: "right" }}>×{fmtFactor(p.multiplier)}</span>
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void run(`pref:${p.kind}`, "prefs", () => apiCall("/api/spotlight/reset", "POST", { kind: p.kind }))}
                  style={btn}
                >
                  되돌리기
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hidden.length > 0 && (
        <section aria-labelledby="sp-hidden">
          <h2 id="sp-hidden" style={h2}>숨긴 카드</h2>
          {alertFor("hidden")}
          <ul style={{ ...listReset, borderTop: "1px solid var(--border)" }}>
            {hidden.map((h) => (
              <li key={h.id} style={simpleRow}>
                <span style={{ ...muted, flex: "0 0 auto" }}>
                  <span aria-hidden>{h.glyph}</span> {h.kindLabel}
                </span>
                <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={h.subject}>
                  {h.subject}
                </span>
                <button type="button" disabled={busy != null} onClick={() => feedback(h.id, "restore")} style={btn}>
                  복구
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {hasRecords && (
        <section aria-labelledby="sp-reset">
          <h2 id="sp-reset" style={h2}>기록</h2>
          {alertFor("records")}
          <div style={{ ...lineRow, fontSize: FS[0] }}>
            <span style={{ ...muted, ...nums, flex: 1, minWidth: 0 }}>
              {recordParts.join(" · ")} — 본 횟수 할인·안 가본 곳·종류별 조절의 재료입니다.
            </span>
            <button type="button" disabled={busy != null} onClick={resetAll} style={btn}>
              기록 초기화
            </button>
          </div>
        </section>
      )}
    </>
  );
}
