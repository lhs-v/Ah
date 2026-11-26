/**
 * 자리 줄의 그리는 조각(기관 스펙 §17.2·§17.3) — 상태 없는 부품 한 벌. 자리 줄 목록(position-line.tsx) · 사람 카드(person-card.tsx) · 논문 저자 블록 ·
 * 지도 오간 사람 · 묶음 행(move-group-row.tsx)이 같은 조각을 쓴다:
 *   - Segs: 줄 조각(글 · 안 링크 ?from= · 밖 링크) — plain이면 링크도 글로(누르는 곳 — 단추 — 안에서는 링크를 둘 수 없다).
 *   - SourceItemLine: 출처 줄 하나(§17.3 — 앞말 · "원문" · 판·확인 페이지 링크 · 덧말) — 출처 줄을 그리는 곳은 이것 하나다(사람 카드 · 저자 소속 이력
 *     펼침 · 저자 머리 펼침).
 *   - SourceList: 그 자리에서 펴는 칸(저자 페이지 — 출처 줄 여럿 + 덧말).
 *   - MergeNote: 합쳐진 기관 덧말(§17.1 규칙 6 — 블록마다 한 번 · 기관이 주어 · 절대 날짜 · 말은 position-words mergeNoteTexts).
 * 글자는 FS[0](13) · 색은 --text · --muted · --link · --border · --surface뿐(새 색 없음).
 */
import type { CSSProperties, ReactNode } from "react";
import RowLink from "@/app/row-link";
import { withFrom } from "@/app/nav-back";
import { FS, RADIUS } from "@/app/home/home-scale";
import type { Seg, SourceItem, SourcePanel } from "@/institutions/position-view";
import { mergeNoteTexts, type MergeFact } from "@/institutions/position-words";

/** 이름 링크 — 같은 글 링크 모양(사람·기관 공통): 글 색 그대로 + 옅은 밑줄(호버 없이도 링크로 읽히게). */
export const NAME_LINK: CSSProperties = {
  color: "var(--text)", textDecoration: "underline", textDecorationColor: "var(--border)", textUnderlineOffset: 3,
};
const PANEL_LINK: CSSProperties = { color: "var(--link)", textDecoration: "none" };
const toneColor = (tone: Seg["tone"], base: "text" | "muted"): string => `var(--${tone ?? base})`;
const UNIT: CSSProperties = { display: "inline-block" };

/** 조각 → 글(aria 이름 · 복사용). */
export const plainText = (segs: readonly Seg[]): string => segs.map((s) => s.text).join("");

/**
 * 조각들 — 글(색은 tone 또는 칸의 기본) · 안 링크(?from=) · 밖 링크(새 창). join 조각은 다음 조각과 줄바꿈 없는 한 덩이(`기관 이름 N명`).
 * panel = 출처 줄 안(링크 색 --link) · plain = 링크를 글로(누르는 곳 안 — 색은 그대로).
 */
export function Segs(props: { segs: readonly Seg[]; base: "text" | "muted"; from: string; panel?: boolean; plain?: boolean }) {
  const { segs, base, from, panel, plain } = props;
  const one = (s: Seg, i: number) => {
    // unit = 한 덩이(inline-block — 줄은 덩이 앞뒤에서만 바뀐다)
    if (s.href == null || plain) return <span key={i} style={{ color: toneColor(s.tone, base), ...(s.unit ? UNIT : null) }}>{s.text}</span>;
    const style = panel ? PANEL_LINK : NAME_LINK;
    return s.external
      ? <a key={i} href={s.href} target="_blank" rel="noopener noreferrer" style={style}>{s.text}</a>
      : <RowLink key={i} href={withFrom(s.href, from)} style={style}>{s.text}</RowLink>;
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

/** 출처 줄 하나(§17.3) — 앞말(조각 · 다른 논문은 제목 링크) · "원문" · 링크(arXiv 판 · 확인한 페이지 `↗` — aria = "host 열기") · 덧말(페이지에 적힌 날짜). */
export function SourceItemLine(props: { item: SourceItem; from: string }) {
  const { item, from } = props;
  return (
    <>
      <Segs segs={item.parts} base="muted" from={from} panel />
      {item.quote != null && <>{item.quoteJoin ?? " — "}<span style={{ color: "var(--text)" }}>&quot;{item.quote}&quot;</span></>}
      {item.links.map((l) => (
        <span key={l.href}>
          {"  "}
          {l.external
            ? <a href={l.href} target="_blank" rel="noopener noreferrer" aria-label={l.aria} style={{ ...PANEL_LINK, whiteSpace: "nowrap" }}>{l.label}</a>
            : <RowLink href={withFrom(l.href, from)} aria-label={l.aria} style={{ ...PANEL_LINK, whiteSpace: "nowrap" }}>{l.label}</RowLink>}
        </span>
      ))}
      {item.tail && <span>{` · ${item.tail}`}</span>}
    </>
  );
}

/** 그 자리에서 펴는 칸(저자 소속 이력 · 저자 머리 — 사람 카드 대신) — 출처 줄마다 한 항목 + 덧말(함께 적힘). */
export function SourceList(props: { id: string; label: string; panel: SourcePanel; from: string }) {
  const { panel, from } = props;
  return (
    <div id={props.id} role="region" aria-label={props.label} className="pc-panel"
      style={{ fontSize: FS[0], padding: "8px 12px", margin: "0 0 8px", border: "1px solid var(--border)", borderRadius: RADIUS, background: "var(--surface)" }}>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
        {panel.items.map((it, i) => (
          <li key={i} style={{ color: "var(--muted)", lineHeight: 1.5 }}><SourceItemLine item={it} from={from} /></li>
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

/** 합쳐진 기관 덧말(§17.1 규칙 6) — 블록 끝 옅은 글 한 번(합쳐진 곳과 날마다 한 문장 · 기관이 주어). 사실이 없으면 그리지 않는다. */
export function MergeNote(props: { facts: readonly MergeFact[]; style?: CSSProperties }) {
  const texts = mergeNoteTexts(props.facts);
  if (texts.length === 0) return null;
  return (
    <div className="pc-merge" style={{ fontSize: FS[0], color: "var(--muted)", lineHeight: 1.5, ...props.style }}>
      {texts.map((t) => <p key={t} style={{ margin: 0 }}>{t}</p>)}
    </div>
  );
}
