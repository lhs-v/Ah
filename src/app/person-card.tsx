"use client";

/**
 * 사람 미리보기(기관 스펙 §17.3 · 2026-11-18 사용자 결정 B) — 사람 카드 한 벌. 논문 저자 줄(길) · 기관 사람 표(사슬) · 지도 오간 사람 카드(해 사슬)가
 * 같은 카드를 띄운다(저자 페이지는 그 페이지가 곧 소속 이력이라 카드 대신 그 자리에서 펴는 칸 — position-line.tsx).
 *   - useCardHost: 한 목록에 한 번에 하나 — 바깥 누름 · Esc로 닫힌다(Esc는 누른 곳으로 초점을 돌린다). 화면이 599(GRAPH_COVER_MAX_W) 이하면 아래 시트.
 *   - CardTap: 누르는 곳(점선 밑줄 · 연 동안 실선 · 누르는 높이 44 — short면 글 높이 · aria-expanded · aria-controls · aria-haspopup=dialog).
 *     안에는 링크를 두지 않는다(조각은 plain).
 *   - CardPop: 뜨는 칸 — 넓으면 누른 곳 바로 아래 작은 칸(가장 가까운 자리 잡은 조상 기준 · 폭 440 또는 그 줄 폭), 좁으면 아래 시트(막 · 닫기 ·
 *     Esc · 초점이 시트 안에서 돈다).
 *   - PersonCardBody: `P의 소속 이력` · 닫기 → 소속 이력 줄(§17.2 저자 꼴)마다 가장 늦은 근거 한 줄(출처 줄 — position-parts SourceItemLine · 나머지 `외 N건`)
 *     → 덧말 → 합쳐진 기관 덧말 한 번 → 도움말 → 작은 글 링크 `저자 페이지`.
 *   - TrailText: 논문 저자 줄의 길 `→ OpenAI 2021 (2026년 11월 확인)`(확인 달은 괄호 — 옮긴 달이 아니다, 사용자 11-18).
 * 계약: 글자 FS[0](13)·FS_BADGE(11)만 · 새 색 없음(--text·--muted·--link·--border·--surface와 기존 그림자·막) · 호버 전용 정보 없음 · 배치 클래스(pc-*)는
 * globals.css.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import RowLink from "@/app/row-link";
import { withFrom } from "@/app/nav-back";
import { MergeNote, NAME_LINK, Segs, SourceItemLine } from "@/app/position-parts";
import { FS, FS_BADGE, GAP, GRAPH_COVER_MAX_W, RADIUS, SHEET_FULL_PCT, TOUCH_TARGET } from "@/app/home/home-scale";
import type { CardLine, PersonCard, TrailPoint } from "@/institutions/position-view";
import {
  AUTHOR_PAGE, CLOSE, TRAIL_LEAD, TRAIL_SEP, historyHelp, moreItems, morePlaces, personCardTitle, trailWhenParts,
} from "@/institutions/position-words";

/** 떠 있는 칸의 그림자 — 리더 팝오버(annotation-layer)와 같은 값(새 색이 아니다). */
const POP_SHADOW = "0 4px 16px rgba(0,0,0,.4)";
/** 시트 뒤 막 — 커맨드 팔레트와 같은 값. */
const SCRIM = "rgba(4,6,14,0.6)";
/** 카드 폭(칸이 좁으면 그 줄 폭). */
const CARD_W = 440;

// ── 한 번에 하나 · 바깥 누름 · Esc ───────────────────────────────────────────────────────────────

export type CardHost = {
  open: string | null;
  sheet: boolean;
  ids: (key: string) => { tap: string; pop: string };
  toggle: (key: string) => void;
  close: (refocus: boolean) => void;
};

/** 한 목록의 카드 자리 — prefix = id 앞(한 페이지에 목록이 둘이어도 겹치지 않게). 시트(몸에 붙는 칸)는 data-pc-keep이라 바깥이 아니다. */
export function useCardHost(prefix: string): CardHost {
  const [open, setOpen] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const ids = (key: string) => ({ tap: `${prefix}-tap-${key}`, pop: `${prefix}-card-${key}` });
  const close = (refocus: boolean) => {
    const key = open;
    setOpen(null);
    if (refocus && key != null) requestAnimationFrame(() => document.getElementById(`${prefix}-tap-${key}`)?.focus());
  };
  useEffect(() => {
    if (open == null) return;
    const tap = `${prefix}-tap-${open}`;
    const pop = `${prefix}-card-${open}`;
    const inside = (id: string, t: Node | null) => { const el = document.getElementById(id); return el != null && t != null && el.contains(t); };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (inside(tap, t) || inside(pop, t) || t?.closest?.("[data-pc-keep]")) return;
      setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      requestAnimationFrame(() => document.getElementById(tap)?.focus());
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, prefix]);
  const toggle = (key: string) => {
    if (open === key) { setOpen(null); return; }
    setSheet(window.matchMedia(`(max-width: ${GRAPH_COVER_MAX_W}px)`).matches);
    setOpen(key);
  };
  return { open, sheet, ids, toggle, close };
}

/** 누르는 곳 — 사람 카드를 연다. className = 자리(줄 · 표 사슬 · 지도 해 사슬)의 배치 클래스 · short = 글 높이(지도 옆 카드 — 마우스 자리). */
export function CardTap(props: { host: CardHost; cardKey: string; className?: string; short?: boolean; children: ReactNode }) {
  const { host, cardKey } = props;
  const { tap, pop } = host.ids(cardKey);
  const cls = ["pc-tap", props.short ? "pc-short" : "", props.className ?? ""].filter(Boolean).join(" ");
  return (
    <button id={tap} type="button" className={cls} aria-expanded={host.open === cardKey} aria-controls={pop} aria-haspopup="dialog" onClick={() => host.toggle(cardKey)}>
      {props.children}
    </button>
  );
}

/** 뜨는 칸 — 그 줄의 카드가 열렸을 때만(넓으면 누른 곳 아래 · 좁으면 아래 시트). 줄(가장 가까운 자리 잡은 조상)이 기준이다. */
export function CardPop(props: { host: CardHost; cardKey: string; card: PersonCard | null | undefined; from: string }) {
  const { host, cardKey, card, from } = props;
  if (host.open !== cardKey || !card) return null;
  const { tap, pop } = host.ids(cardKey);
  const label = personCardTitle(card.name);
  const onClose = () => host.close(true);
  if (host.sheet) {
    return (
      <Sheet label={label}>
        {(closeRef) => <div id={pop}><PersonCardBody card={card} from={from} onClose={onClose} closeRef={closeRef} /></div>}
      </Sheet>
    );
  }
  return (
    <Anchored id={pop} triggerId={tap} maxW={CARD_W} label={label}>
      <PersonCardBody card={card} from={from} onClose={onClose} />
    </Anchored>
  );
}

/** 줄 안에 뜨는 작은 칸 — 누른 곳 바로 아래(줄 기준 절대 위치 · 줄 폭 안으로 당긴다). 줄(가장 가까운 자리 잡은 조상)이 position: relative다. */
function Anchored(props: { id: string; triggerId: string; maxW: number; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden", top: 0, left: 0 });
  useLayoutEffect(() => {
    const place = () => {
      const box = ref.current;
      const trig = document.getElementById(props.triggerId);
      const row = box?.offsetParent as HTMLElement | null;
      if (!box || !trig || !row) return;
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
    <div ref={ref} id={props.id} role="dialog" aria-label={props.label} className="pc-pop" style={{ ...pos, boxShadow: POP_SHADOW, borderRadius: RADIUS }}>
      {props.children}
    </div>
  );
}

/** 아래 시트(화면 599 이하) — 몸에 붙는 모달. 열리면 닫기로 초점 · Tab은 시트 안에서 돈다 · 막 누름으로 닫힘(Esc는 카드 자리가 닫는다). */
function Sheet(props: { label: string; children: (closeRef: RefObject<HTMLButtonElement | null>) => ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !boxRef.current) return;
      const f = [...boxRef.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
      if (f.length === 0) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return createPortal(
    <div data-pc-keep="" className="pc-scrim" style={{ background: SCRIM }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) closeRef.current?.click(); }}>
      <div ref={boxRef} role="dialog" aria-modal="true" aria-label={props.label} className="pc-sheet" style={{ maxHeight: `${SHEET_FULL_PCT}vh`, boxShadow: POP_SHADOW }}>
        <div className="pc-grip" aria-hidden />
        {props.children(closeRef)}
      </div>
    </div>,
    document.body,
  );
}

// ── 사람 카드 ────────────────────────────────────────────────────────────────────────────────

/** 사람 카드 — 머리(제목 · 닫기) · 소속 이력 줄 + 줄마다 가장 늦은 근거 한 줄(외 N건) · 덧말 · 합쳐진 기관 덧말 한 번 · 도움말 · `저자 페이지`. */
export function PersonCardBody(props: { card: PersonCard; from: string; onClose: () => void; closeRef?: RefObject<HTMLButtonElement | null> }) {
  const { card, from } = props;
  const notes = [...new Set([...card.lines.flatMap((l) => l.notes), ...card.notes])];
  const lineCells = (l: CardLine) => l.cells.map((c, i) => (
    <span key={i}>{i > 0 && <span style={{ color: "var(--muted)" }}>{" · "}</span>}<Segs segs={c} base={i === 0 ? "text" : "muted"} from={from} /></span>
  ));
  return (
    <div style={{ fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: GAP.inner }}>
        <span style={{ color: "var(--text)", fontWeight: 600 }}>{personCardTitle(card.name)}</span>
        <button ref={props.closeRef} type="button" className="pc-close" onClick={props.onClose}>{CLOSE}</button>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {card.lines.map((l) => (
          <li key={l.key} className={l.role === "sub" ? "pc-line pc-sub" : "pc-line"}>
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
      <MergeNote facts={card.merged} style={{ marginTop: 4 }} />
      <div style={{ color: "var(--muted)", fontSize: FS_BADGE, marginTop: GAP.inner }}>{historyHelp(card.name)}</div>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <RowLink href={withFrom(card.authorHref, from)} style={{ ...NAME_LINK, display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET }}>{AUTHOR_PAGE}</RowLink>
      </div>
    </div>
  );
}

// ── 길(논문 저자 줄) ────────────────────────────────────────────────────────────────────────────

/** 길의 한 점의 때 — 처음 적힌 해와 괄호 확인 달(position-words trailWhenParts), 덩이마다 줄바꿈 없이. */
function PointWhen(props: { p: TrailPoint }) {
  return <>{trailWhenParts(props.p).map((t, i) => <span key={i}>{i > 0 && " "}<span style={{ whiteSpace: "nowrap" }}>{t}</span></span>)}</>;
}

/** 길 — `→ OpenAI 2021 (2026년 11월 확인)` · `→ OpenAI 2017(함께 적힘) → Google Brain 2020` · 그때 소속과 같은 계열의 첫 점은 이름 없이
 *  `(2026년 11월 확인)` · 더 있으면 ` 외 N곳`. */
export function TrailText(props: { trail: readonly TrailPoint[]; more: number }) {
  return (
    <>
      {props.trail.map((p, i) => {
        const bare = i === 0 && p.sameAsThen;
        return (
          <span key={i}>
            {i === 0 ? (bare ? "" : TRAIL_LEAD) : TRAIL_SEP}
            {!bare && <span style={{ color: "var(--text)" }}>{p.name}</span>}
            {!bare && trailWhenParts(p).length > 0 && " "}
            <PointWhen p={p} />
          </span>
        );
      })}
      {props.more > 0 && morePlaces(props.more)}
    </>
  );
}
