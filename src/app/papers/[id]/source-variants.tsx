"use client";

/**
 * 출처 보이기 시안(2026-11-18 — 사용자 물음 "출처를 경험을 깨지 않게 보여줄 수 있는 UX 방법이 있지 않을까?") — 논문 저자 블록을 주소
 * `?src=words|card|notes`로 바꿔 그린다. 기본(`?src=` 없음 · `pill`)은 지금의 `출처 ▾`(paper-author-block.tsx) 그대로라 운영 화면은 사용자가
 * 고르기 전까지 바뀌지 않는다. 세 시안 모두 출처(페이지 주소 · 문장)가 있는 지금 소속 확인을 그 저자의 마지막 자리로 세운다(출처 없는 확인은
 * 어디에도 서지 않는다 — 재료는 institutions/position-view.ts paperSourceRows):
 *   A words — "말 속 출처": 덧말이 스스로 근거 종류를 말하고(`2017년 개정판엔 OpenAI에도 소속` · `OpenAI (2026년 11월 noamshazeer.com에서 확인)`)
 *             그 덧말 전체가 단추(점선 밑줄 · 누르는 높이 44). 누르면 바로 아래 작은 칸: 기관(링크) · 원문 · 때와 종류 · ↗. 단추(알약)는 없다.
 *   B card  — "사람 미리보기": 줄은 짧게(이름 · 그때 소속 · `→ OpenAI 2021 · 2026년 11월 확인`) · 길을 누르면 사람 카드(소속 이력 + 줄마다 근거 한
 *             줄 + `저자 페이지`). 화면이 599 이하면 아래 시트. 이름은 그대로 저자 페이지 링크.
 *   C notes — "각주": 덧말 뒤 작은 숫자(이름 옆에는 달지 않는다) · 블록 아래 번호 목록(`출처`).
 * 레퍼런스: reports/institutions/2026-11-18-source-display/sources.md. 사용자가 하나를 고르면 나머지 시안과 전환 막대(SourceVariantSwitch)를 걷는다.
 * 계약: 글자 FS[0](13)·FS_BADGE(11)만 · 새 색 없음(--text·--muted·--link·--border·--surface와 기존 그림자·막) · 누르는 높이 44(TOUCH_TARGET) ·
 * 호버 전용 정보 없음(누름·키보드 — Enter/Space로 열고 Esc로 닫는다) · 한 번에 하나 · 바깥 누름으로 닫힘. 배치 클래스(sv-*)는 globals.css.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { NAME_LINK, Segs } from "@/app/position-line";
import { FS, FS_BADGE, GAP, GRAPH_COVER_MAX_W, RADIUS, SHEET_FULL_PCT, TOUCH_TARGET } from "@/app/home/home-scale";
import type { CardLine, ClaimEvidence, PaperAuthorBlock, PersonCard, Seg, SourceClaim, SourceItem, SourceRow, TrailPoint } from "@/institutions/position-view";
import {
  AUTHOR_PAGE, CLOSE, CO_LISTED_SHORT, NOTES_TITLE, SOURCE_SWITCH_LABEL, TRAIL_LEAD, TRAIL_SAME, TRAIL_SEP, moreItems, morePlaces, showAllAuthors,
  type SourceVariant,
} from "@/institutions/position-words";

const PANEL_LINK: CSSProperties = { color: "var(--link)", textDecoration: "none" };
/** 떠 있는 칸의 그림자 — 리더 팝오버(annotation-layer)와 같은 값(새 색이 아니다). */
const POP_SHADOW = "0 4px 16px rgba(0,0,0,.4)";
/** 시트 뒤 막 — 커맨드 팔레트와 같은 값. */
const SCRIM = "rgba(4,6,14,0.6)";
/** 작은 칸 폭 — A 덧말 칸 · B 사람 카드(칸이 좁으면 칸 폭). */
const POP_W = 360;
const CARD_W = 440;

const plain = (segs: readonly Seg[]): string => segs.map((s) => s.text).join("");
/** 덩이 뒤 구분 — 앞 덩이에 붙는다(줄 머리에 `·`가 오지 않게 — position-view UNIT_SEP과 같은 규칙). */
const Dot = () => <span className="sv-dot">{"\u00a0·"}</span>;
/** 덩이 사이 빈칸 — flex 줄은 빈칸만인 글을 그리지 않아 모양은 그대로이고, 글(복사·낭독)에서만 낱말이 띄어진다. */
const GAP_TEXT = " ";

// ── 한 번에 하나 · 바깥 누름 · Esc ───────────────────────────────────────────────────────────────

/** 한 번에 하나 열린 칸 — 바깥 누름·Esc로 닫는다(Esc는 연 단추로 초점을 돌린다). 시트처럼 몸(body)에 붙은 칸은 data-sv-keep으로 바깥이 아니다. */
function useOneOpen() {
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerOf = useRef<string | null>(null);
  useEffect(() => {
    if (open == null) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (rootRef.current?.contains(t) || t?.closest?.("[data-sv-keep]")) return;
      setOpen(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  const close = (refocus: boolean) => {
    setOpen(null);
    const id = triggerOf.current;
    if (refocus && id) requestAnimationFrame(() => document.getElementById(id)?.focus());
  };
  const toggle = (key: string, triggerId: string) => {
    triggerOf.current = triggerId;
    setOpen(open === key ? null : key);
  };
  const onKeyDown = (e: React.KeyboardEvent) => { if (e.key === "Escape" && open != null) { e.stopPropagation(); close(true); } };
  return { open, toggle, close, rootRef, onKeyDown };
}

/** 줄 안에 뜨는 작은 칸 — 연 단추 바로 아래(줄 기준 절대 위치 · 칸 폭 안으로 당긴다). 줄(.sv-row)이 position: relative다. */
function Anchored(props: { id: string; triggerId: string; maxW: number; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden", top: 0, left: 0 });
  useLayoutEffect(() => {
    const place = () => {
      const pop = ref.current;
      const trig = document.getElementById(props.triggerId);
      const row = pop?.offsetParent as HTMLElement | null;
      if (!pop || !trig || !row) return;
      const r = row.getBoundingClientRect();
      const t = trig.getBoundingClientRect();
      const width = Math.min(props.maxW, r.width);
      const left = Math.max(0, Math.min(t.left - r.left, r.width - width));
      setPos({ top: t.bottom - r.top, left, width });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [props.triggerId, props.maxW]);
  return (
    <div ref={ref} id={props.id} role="dialog" aria-label={props.label} className="sv-pop" style={{ ...pos, boxShadow: POP_SHADOW, borderRadius: RADIUS }}>
      {props.children}
    </div>
  );
}

/** 아래 시트(화면 599 이하 — B 사람 카드) — 몸에 붙는 모달. 열리면 닫기 단추로 초점 · Esc·막 누름으로 닫힘. */
function Sheet(props: { label: string; onClose: () => void; children: (closeRef: RefObject<HTMLButtonElement | null>) => ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(props.onClose);
  useEffect(() => { onCloseRef.current = props.onClose; });
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return createPortal(
    <div data-sv-keep="" className="sv-scrim" style={{ background: SCRIM }} onPointerDown={(e) => { if (e.target === e.currentTarget) onCloseRef.current(); }}>
      <div role="dialog" aria-modal="true" aria-label={props.label} className="sv-sheet" style={{ maxHeight: `${SHEET_FULL_PCT}vh`, boxShadow: POP_SHADOW }}>
        <div className="sv-grip" aria-hidden />
        {props.children(closeRef)}
      </div>
    </div>,
    document.body,
  );
}

// ── 공용 조각 ────────────────────────────────────────────────────────────────────────────────

function NameItem(props: { row: SourceRow; from: string; more: boolean }) {
  return (
    <span className="sv-item sv-name">
      <Segs segs={props.row.name} base="text" from={props.from} />
      {props.more && <Dot />}
    </span>
  );
}

function ThenItem(props: { segs: Seg[] | null; from: string; more: boolean }) {
  if (!props.segs) return null;
  return (
    <span className="sv-item sv-then">
      <Segs segs={props.segs} base="text" from={props.from} />
      {props.more && <Dot />}
    </span>
  );
}

/** 밖 링크 ↗ — 글이 `↗`뿐이면 aria로 이름을 단다. */
function OutLink(props: { href: string; label: string; aria?: string }) {
  return (
    <a href={props.href} target="_blank" rel="noopener noreferrer" aria-label={props.aria} style={{ ...PANEL_LINK, whiteSpace: "nowrap" }}>
      {props.label}
    </a>
  );
}

/** 출처 칸 항목 한 줄(§17.3 꼴 — B 카드 줄의 근거). */
function SourceItemLine(props: { item: SourceItem; from: string }) {
  const it = props.item;
  return (
    <>
      <Segs segs={it.parts} base="muted" from={props.from} panel />
      {it.quote != null && <>{it.quoteJoin ?? " — "}<span style={{ color: "var(--text)" }}>&quot;{it.quote}&quot;</span></>}
      {it.links.map((l) => (
        <span key={l.href}>
          {"  "}
          {l.external ? <OutLink href={l.href} label={l.label} aria={l.aria} /> : <Link href={withFrom(l.href, props.from)} aria-label={l.aria} style={{ ...PANEL_LINK, whiteSpace: "nowrap" }}>{l.label}</Link>}
        </span>
      ))}
      {it.tail && <span>{` · ${it.tail}`}</span>}
    </>
  );
}

// ── A 말 속 출처 ─────────────────────────────────────────────────────────────────────────────

/** A 작은 칸 — 기관(링크) · 근거마다 원문(먼저) / 때와 종류 · ↗ · 페이지에 적힌 날짜 · 덧말. */
export function ClaimPopBody(props: { claim: SourceClaim; from: string }) {
  const { claim, from } = props;
  return (
    <div style={{ fontSize: FS[0], display: "flex", flexDirection: "column", gap: 6 }}>
      <div><Segs segs={[claim.place]} base="text" from={from} /></div>
      {claim.evidence.map((e, i) => (
        <div key={i}>
          {e.quote != null && <div style={{ color: "var(--text)" }}>&quot;{e.quote}&quot;</div>}
          <div style={{ color: "var(--muted)" }}>
            <Segs segs={e.head} base="muted" from={from} panel />
            {e.link && <>{" · "}<OutLink href={e.link.href} label={`${e.link.label} ↗`} /></>}
            {e.tail && ` · ${e.tail}`}
          </div>
        </div>
      ))}
      {claim.notes.map((n) => <div key={n} style={{ color: "var(--muted)" }}>{n}</div>)}
    </div>
  );
}

function WordsRows(props: { rows: SourceRow[]; from: string }) {
  const { rows, from } = props;
  const one = useOneOpen();
  return (
    <div ref={one.rootRef} onKeyDown={one.onKeyDown} className="sv-list" role="list" aria-label="저자" style={{ fontSize: FS[0] }}>
      {rows.map((r) => (
        <div key={r.key} role="listitem" className="sv-row">
          <NameItem row={r} from={from} more={r.thenWords != null || r.claims.length > 0} />
          {r.thenWords && GAP_TEXT}
          <ThenItem segs={r.thenWords} from={from} more={r.claims.length > 0} />
          {r.claims.map((c, i) => {
            const key = `${r.key}:${i}`;
            const trig = `sv-tap-${key}`;
            const pop = `sv-pop-${key}`;
            const isOpen = one.open === key;
            return (
              <span key={key} style={{ display: "contents" }}>
                {GAP_TEXT}
                <span className="sv-item">
                  <button id={trig} type="button" className="sv-tap" aria-expanded={isOpen} aria-controls={pop} onClick={() => one.toggle(key, trig)}>
                    <span><Segs segs={c.words} base="muted" from={from} /></span>
                  </button>
                  {i < r.claims.length - 1 && <Dot />}
                </span>
                {isOpen && (
                  <Anchored id={pop} triggerId={trig} maxW={POP_W} label={`${plain(r.name)} — ${plain(c.words)}`}>
                    <ClaimPopBody claim={c} from={from} />
                  </Anchored>
                )}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ── B 사람 미리보기 ─────────────────────────────────────────────────────────────────────────

/** 길의 한 점 글 — `Anthropic 2022 · 2026년 11월 확인` · `OpenAI 2017(함께 적힘)` · 그때 소속과 같은 계열이면 이름 없이 `2026년 11월 확인`. */
function pointWhen(p: TrailPoint): string {
  if (p.year == null) return p.check ?? "";
  return `${p.year}${p.coListed ? CO_LISTED_SHORT : ""}${p.check ? `${TRAIL_SAME}${p.check}` : ""}`;
}
export function TrailText(props: { trail: TrailPoint[]; more: number }) {
  return (
    <>
      {props.trail.map((p, i) => {
        const bare = i === 0 && p.sameAsThen;
        return (
          <span key={i}>
            {i === 0 ? (bare ? "" : TRAIL_LEAD) : TRAIL_SEP}
            {!bare && <span style={{ color: "var(--text)" }}>{p.name}</span>}
            {!bare && " "}
            <span style={{ whiteSpace: "nowrap" }}>{pointWhen(p)}</span>
          </span>
        );
      })}
      {props.more > 0 && morePlaces(props.more)}
    </>
  );
}

/** B 사람 카드 — 머리(제목 · 닫기) · 소속 이력 줄 + 줄마다 가장 늦은 근거 한 줄(나머지 `외 N건`) · 덧말 · 도움말 · `저자 페이지`. */
export function PersonCardBody(props: { card: PersonCard; from: string; onClose: () => void; closeRef?: RefObject<HTMLButtonElement | null> }) {
  const { card, from } = props;
  const notes = [...new Set(card.lines.flatMap((l) => l.notes))];
  const lineCells = (l: CardLine) => l.cells.map((c, i) => (
    <span key={i}>{i > 0 && <span style={{ color: "var(--muted)" }}>{" · "}</span>}<Segs segs={c} base={i === 0 ? "text" : "muted"} from={from} /></span>
  ));
  return (
    <div style={{ fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: GAP.inner }}>
        <span style={{ color: "var(--text)", fontWeight: 600 }}>{card.title}</span>
        <button ref={props.closeRef} type="button" className="sv-close" onClick={props.onClose}>{CLOSE}</button>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {card.lines.map((l) => (
          <li key={l.key} className={l.role === "sub" ? "sv-cline sv-csub" : "sv-cline"}>
            <div>{lineCells(l)}</div>
            {l.source && (
              <div style={{ color: "var(--muted)" }}>
                <SourceItemLine item={l.source} from={from} />
                {l.more > 0 && <span>{` ·${moreItems(l.more)}`}</span>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {notes.map((n) => <div key={n} style={{ color: "var(--muted)", marginTop: 4 }}>{n}</div>)}
      <div style={{ color: "var(--muted)", fontSize: FS_BADGE, marginTop: GAP.inner }}>{card.help}</div>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Link href={withFrom(card.authorHref, from)} style={{ ...NAME_LINK, display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET }}>{AUTHOR_PAGE}</Link>
      </div>
    </div>
  );
}

function CardRows(props: { rows: SourceRow[]; from: string }) {
  const { rows, from } = props;
  const one = useOneOpen();
  const [sheet, setSheet] = useState(false);
  return (
    <div ref={one.rootRef} onKeyDown={one.onKeyDown} className="sv-list" role="list" aria-label="저자" style={{ fontSize: FS[0] }}>
      {rows.map((r) => {
        const key = r.key;
        const trig = `sv-trail-${key}`;
        const pop = `sv-card-${key}`;
        const isOpen = one.open === key && r.card != null;
        const hasTrail = r.trail.length > 0 && r.card != null;
        return (
          <div key={key} role="listitem" className="sv-row">
            <NameItem row={r} from={from} more={r.then != null || hasTrail} />
            {r.then && GAP_TEXT}
            <ThenItem segs={r.then} from={from} more={hasTrail} />
            {hasTrail && GAP_TEXT}
            {hasTrail && (
              <span className="sv-item">
                <button id={trig} type="button" className="sv-tap" aria-expanded={isOpen} aria-controls={pop} aria-haspopup="dialog"
                  onClick={() => {
                    setSheet(window.matchMedia(`(max-width: ${GRAPH_COVER_MAX_W}px)`).matches);
                    one.toggle(key, trig);
                  }}>
                  <span><TrailText trail={r.trail} more={r.trailMore} /></span>
                </button>
              </span>
            )}
            {isOpen && !sheet && (
              <Anchored id={pop} triggerId={trig} maxW={CARD_W} label={r.card!.title}>
                <PersonCardBody card={r.card!} from={from} onClose={() => one.close(true)} />
              </Anchored>
            )}
            {isOpen && sheet && (
              <Sheet label={r.card!.title} onClose={() => one.close(true)}>
                {(closeRef) => <div id={pop}><PersonCardBody card={r.card!} from={from} onClose={() => one.close(true)} closeRef={closeRef} /></div>}
              </Sheet>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── C 각주 ─────────────────────────────────────────────────────────────────────────────────

/** C 각주 한 근거 — 한 줄 꼴(판 이름은 말 안에) · "원문" · ↗(aria = 판 · host 열기) · 페이지에 적힌 날짜. */
export function EvidenceLine(props: { e: ClaimEvidence; from: string }) {
  const { e, from } = props;
  return (
    <>
      <Segs segs={e.line} base="muted" from={from} panel />
      {e.quote != null && <>{e.quoteJoin}<span style={{ color: "var(--text)" }}>&quot;{e.quote}&quot;</span></>}
      {e.link && <>{" "}<OutLink href={e.link.href} label="↗" aria={`${e.link.label} 열기`} /></>}
      {e.tail && <span>{` · ${e.tail}`}</span>}
    </>
  );
}

function NotesRows(props: { rows: SourceRow[]; from: string }) {
  const { rows, from } = props;
  let n = 0;
  const numbered = rows.map((r) => ({ r, claims: r.claims.map((c) => ({ c, n: ++n })) }));
  const entries = numbered.flatMap(({ r, claims }) => claims.map(({ c, n: k }) => ({ r, c, n: k })));
  const merged = [...new Set(rows.flatMap((r) => r.merged))];
  return (
    <div className="sv-list" style={{ fontSize: FS[0] }}>
      <div role="list" aria-label="저자">
        {numbered.map(({ r, claims }) => (
          <div key={r.key} role="listitem" className="sv-row">
            <NameItem row={r} from={from} more={r.then != null || claims.length > 0} />
            {r.then && GAP_TEXT}
            <ThenItem segs={r.then} from={from} more={claims.length > 0} />
            {claims.map(({ c, n: k }, i) => (
              <Fragment key={k}>
              {GAP_TEXT}
              <span className="sv-item">
                <Segs segs={c.segs} base="muted" from={from} />
                <a id={`sv-ref-${k}`} href={`#sv-note-${k}`} className="sv-ref" aria-label={`${NOTES_TITLE} ${k}`} style={{ fontSize: FS_BADGE }}><sup>{k}</sup></a>
                {i < claims.length - 1 && <Dot />}
              </span>
              </Fragment>
            ))}
          </div>
        ))}
      </div>
      {(entries.length > 0 || merged.length > 0) && (
        <div role="region" aria-label={NOTES_TITLE} className="sv-notes">
          <div style={{ color: "var(--muted)", fontSize: FS_BADGE, padding: `${GAP.inner}px 0 4px` }}>{NOTES_TITLE}</div>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
            {entries.map(({ r, c, n: k }) => (
              <li key={k} id={`sv-note-${k}`} className="sv-note">
                <span className="sv-num" aria-hidden style={{ fontSize: FS_BADGE }}><sup>{k}</sup></span>
                <span style={{ color: "var(--muted)" }}>
                  <span style={{ color: "var(--text)" }}>{plain(r.name)}</span>
                  {" · "}
                  {c.evidence.map((e, i) => (
                    <span key={i}>{i > 0 && <br />}<EvidenceLine e={e} from={from} /></span>
                  ))}
                  {c.notes.map((x) => <span key={x}><br />{x}</span>)}
                </span>
              </li>
            ))}
          </ol>
          {merged.map((m) => <div key={m} style={{ color: "var(--muted)", marginTop: 4 }}>{m}</div>)}
        </div>
      )}
    </div>
  );
}

// ── 블록 · 전환 ─────────────────────────────────────────────────────────────────────────────

/** 시안 블록 — 까닭 줄 · 요약(+ 지금 소속 셋째 줄) · `저자 N명 모두 보기 ▾` · 줄(시안마다). 재료는 block.variants(서버가 시안 요청에서만 싣는다). */
export function SourceVariantBlock(props: { block: PaperAuthorBlock; variant: Exclude<SourceVariant, "pill">; from: string }) {
  const { block, variant, from } = props;
  const [open, setOpen] = useState(false);
  const v = block.variants;
  if (!v || (block.total === 0 && block.notes.length === 0)) return null;
  const linesId = "paper-author-lines";
  const summary = v.nowSummary ? [...block.summary, v.nowSummary] : block.summary;
  return (
    <section aria-label="저자" data-src-variant={variant} style={{ marginTop: GAP.inner, fontSize: FS[0], wordBreak: "keep-all" }}>
      {block.notes.map((n) => <div key={n} style={{ color: "var(--muted)", lineHeight: 1.5 }}>{n}</div>)}
      {summary.map((line, i) => (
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
        {variant === "words" && <WordsRows rows={v.rows} from={from} />}
        {variant === "card" && <CardRows rows={v.rows} from={from} />}
        {variant === "notes" && <NotesRows rows={v.rows} from={from} />}
      </div>
    </section>
  );
}

/** 시안 전환(떠 있는 작은 막대 — 주소에 `?src=`가 있을 때만 · 고르면 걷는다). 주소는 서버가 세운다(다른 주소 값은 그대로). 몸에 붙인다 —
 *  자리 줄 목록(container-type)이 fixed의 기준이 되지 않게. */
export function SourceVariantSwitch(props: { current: SourceVariant; items: { key: SourceVariant; text: string; href: string }[] }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <nav aria-label={SOURCE_SWITCH_LABEL} className="sv-switch" style={{ boxShadow: POP_SHADOW, borderRadius: RADIUS, fontSize: FS_BADGE }}>
      <span style={{ color: "var(--muted)", fontSize: FS_BADGE, padding: `0 ${GAP.inner / 2}px` }}>{SOURCE_SWITCH_LABEL}</span>
      {props.items.map((it) => (
        <Link key={it.key} href={it.href} replace scroll={false} aria-current={it.key === props.current ? "page" : undefined} className="sv-switch-item">
          {it.text}
        </Link>
      ))}
    </nav>,
    document.body,
  );
}
