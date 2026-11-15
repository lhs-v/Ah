"use client";

/**
 * 논문 허브 기관 레인 — 칩을 누르면 그 기관으로 묶인 **이 논문의 저자**가 칩 줄 바로 아래 펼쳐진다.
 * 사용자 11-15: "호버하면 소속 저자 몇 명만 뜨는데, 그 저자가 누구인지 눌렀을 때 뜨게". 근거(reports/institutions/
 * 2026-11-15-printed-affiliations): 호버·title은 터치(폴드)에 없고 필수 정보를 툴팁에 두지 않는다(NN/g·Inclusive Components),
 * 링크를 품은 펼침은 disclosure(WAI-ARIA APG — button aria-expanded), 한 번에 하나·다른 칩 한 번에 전환·바깥 누름·Esc로 닫힘
 * (Apple HIG popovers), 펼침 표시(▾)로 "떠나는 링크"와 구분(GOV.UK details). 펼친 칸 = Nature "Authors and Affiliations"
 * 한 항목(기관 아래 이 논문 저자) — 지금 소속은 자리를 옮기지 않고 따로 단 줄(출판사 "Present address" 관례).
 * 표시 전용 — 칩·저자·근거 문구는 호출부(paper-hub-data — 논문 첫 쪽에 적힌 소속, 기관 스펙 §15)가 만든다.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";
import type { PaperInstitutionChip } from "./paper-hub-data";

/** 근거 출처 말 — S2 프로필 값은 날짜가 없다는 사실까지 붙인다(논문 당시 소속이라 말하지 않는다). */
const SOURCE_WORD: Record<PaperInstitutionChip["authors"][number]["source"], string> = {
  printed: "논문에 적힘",
  s2_profile: "S2 프로필 · 날짜 없음",
};

const chipBase: CSSProperties = {
  fontFamily: "inherit",
  fontSize: FS[0],
  padding: "6px 10px",
  borderRadius: 999,
  border: "1px dashed var(--border)",
  background: "transparent",
  color: "var(--muted)",
  whiteSpace: "nowrap",
  cursor: "pointer",
};
const metaText: CSSProperties = { fontSize: FS_BADGE, color: "var(--muted)" };

export function InstitutionLane(props: {
  label: string;
  items: PaperInstitutionChip[];
  /** 복귀처(`/papers/<id>`) — 기관·저자 링크에 ?from=을 싣는다. */
  from: string;
  /** 칩 줄 전체의 기준 한 마디(레인 아래 작게) — 어느 원천의 소속인지. */
  basis: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // 바깥을 누르면 닫는다(펼친 동안만 듣는다).
  useEffect(() => {
    if (open == null) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  if (props.items.length === 0) return null;
  const openItem = props.items.find((i) => i.key === open) ?? null;
  const panelId = (key: string) => `inst-panel-${key}`;
  return (
    <div ref={rootRef} onKeyDown={(e) => { if (e.key === "Escape") setOpen(null); }}>
      <div style={{ display: "flex", gap: GAP.inner, alignItems: "baseline" }}>
        <span style={{ flex: "0 0 auto", minWidth: 34, fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3 }}>{props.label}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
          {props.items.map((item) => {
            const on = item.key === open;
            return (
              <button
                key={item.key}
                type="button"
                aria-expanded={on}
                aria-controls={panelId(item.key)}
                onClick={() => setOpen(on ? null : item.key)}
                style={{ ...chipBase, ...(on ? { borderStyle: "solid", color: "var(--text)", background: "var(--surface)" } : null) }}
              >
                {item.name}
                {item.authors.length > 0 && <span style={{ ...metaText, marginLeft: 6 }}>{item.authors.length}</span>}
                <span aria-hidden style={{ ...metaText, marginLeft: 4 }}>{on ? "▴" : "▾"}</span>
              </button>
            );
          })}
        </div>
      </div>
      {openItem && (
        <div
          id={panelId(openItem.key)}
          role="region"
          aria-label={`${openItem.name} 저자`}
          style={{ marginTop: GAP.inner, marginLeft: 42, padding: "8px 12px", border: "1px solid var(--border)", borderRadius: RADIUS, background: "var(--surface)", fontSize: FS[0] }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: GAP.inner, alignItems: "baseline", marginBottom: 6 }}>
            <span style={{ color: "var(--text)" }}>{openItem.name}</span>
            {openItem.slug ? (
              <Link href={withFrom(ENTITY_PAGE_HREF.institution(openItem.slug), props.from)} style={{ fontSize: FS_BADGE, color: "var(--link)" }}>기관 페이지 →</Link>
            ) : (
              <span style={metaText}>아직 기관 목록에 없는 이름</span>
            )}
          </div>
          {openItem.authors.length === 0 ? (
            <div style={{ color: "var(--muted)" }}>{openItem.emptyNote ?? "이 기관으로 묶인 저자를 찾지 못했습니다"}</div>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              {openItem.authors.map((a) => (
                <li key={a.id} style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), props.from)} style={{ color: "var(--text)" }}>{a.name}</Link>
                  <span style={metaText}>{SOURCE_WORD[a.source]} · {a.note}</span>
                  {a.profile && <span style={metaText}>{SOURCE_WORD.s2_profile} · {a.profile}</span>}
                  {a.now && <span style={{ fontSize: FS_BADGE, color: "var(--text)" }}>{a.now}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div style={{ marginTop: 4, marginLeft: 42, ...metaText }}>{props.basis}</div>
    </div>
  );
}
