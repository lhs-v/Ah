"use client";

/**
 * 논문 허브 기관 레인 — 칩을 누르면 그 기관으로 묶인 **이 논문의 저자**가 칩 줄 바로 아래 펼쳐진다.
 * 사용자 11-15: "호버하면 소속 저자 몇 명만 뜨는데, 그 저자가 누구인지 눌렀을 때 뜨게". 근거(reports/institutions/
 * 2026-11-15-printed-affiliations): 호버·title은 터치(폴드)에 없고 필수 정보를 툴팁에 두지 않는다(NN/g·Inclusive Components),
 * 링크를 품은 펼침은 disclosure(WAI-ARIA APG — button aria-expanded), 한 번에 하나·다른 칩 한 번에 전환·바깥 누름·Esc로 닫힘
 * (Apple HIG popovers), 펼침 표시(▾)로 "떠나는 링크"와 구분(GOV.UK details). 펼친 칸 = Nature "Authors and Affiliations"
 * 한 항목(기관 아래 이 논문 저자) — 뒤 소속(판 날짜가 붙은 각주 · 확인 달이 붙은 현 소속)은 자리를 옮기지 않고 따로 단 줄(출판사 "Present address" 관례).
 * 저자 소속 기록(2026-11-16 시안 — `?later=`, later-proto.tsx): 이 논문 첫 쪽에 없는 기관이 저자의 날짜 있는 기록(뒤 판 첫 쪽·각주·확인 —
 * afterwards.ts)에 있으면, 기준 줄 바로 밑 한 줄(line — 조사 §3-1 B: 주 소속 칩 줄 밖, 기관 이름만 --text로 밝혀 훑는 눈에 걸리게, 줄 전체가
 * 펼침 버튼) 또는 칩 줄 끝의 테두리 없는 칩(chip — §3-1 A)이 같은 펼친 칸을 연다(사람마다 근거 원문 · 기관·저자 페이지 · arXiv 판).
 * 열림 규칙(한 번에 하나 · 바깥 누름 · Esc)은 기관 칩과 한 벌이다. 저자 이름 옆에는 기호를 달지 않는다(논문들이 †·*를 저마다 뜻으로 쓴다).
 * 표시 전용 — 칩·저자·근거 문구는 호출부(paper-hub-data — 논문 첫 쪽에 적힌 소속, 기관 스펙 §15 · afterwards.ts — 저자 소속 기록)가 만든다.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { FS, FS_BADGE, GAP, RADIUS, TOUCH_TARGET } from "@/app/home/home-scale";
import { ProtoRefTag } from "@/app/institutions/[slug]/later-proto";
import type { LaterPanel } from "@/institutions/afterwards";
import type { PaperInstitutionChip } from "./paper-hub-data";

/** 근거 출처 말 — S2 프로필 값은 날짜가 없다는 사실까지 붙인다(논문 당시 소속이라 말하지 않는다). */
const SOURCE_WORD: Record<PaperInstitutionChip["authors"][number]["source"], string> = {
  printed: "논문에 적힘",
  s2_profile: "S2 프로필 · 날짜 없음",
};

/** 저자 소속 기록 시안의 레인 몫 — line·chip만 레인에 선다(head는 머리 저자 줄, off는 없음). lead = 기관 이름(밝힘) · rest = 날짜·누구·근거. */
export type LaterLaneView = {
  variant: "line" | "chip";
  lead: string;
  rest: string;
  panel: LaterPanel;
  /** `근거`를 켰을 때 곁에 띄우는 조사 번호(시안 장치) */
  refs?: string | null;
  panelRefs?: string | null;
};

const LATER_KEY = "later";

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
const panelBox: CSSProperties = {
  marginTop: GAP.inner, marginLeft: 42, padding: "8px 12px", border: "1px solid var(--border)", borderRadius: RADIUS, background: "var(--surface)", fontSize: FS[0],
};

/** 저자 소속 기록 펼친 칸 — 계열 묶음마다 기관(→ 기관 페이지), 사람마다 이름(→ 저자 페이지)과 사실 줄·인쇄 원문·링크.
 *  이름은 제 줄에 홀로 선다(기호를 잇지 않는다 — 인쇄 원문의 †·*는 따옴표 안 근거로만). 정적 렌더 테스트가 바로 그린다(export). */
export function LaterPanelBox(props: { id: string; panel: LaterPanel; from: string; refs?: string | null }) {
  const { panel, from } = props;
  return (
    <div id={props.id} role="region" aria-label="첫 쪽엔 없는 기관 · 저자 기록" style={panelBox}>
      <div style={{ ...metaText, marginBottom: 6 }}>
        {panel.head}
        <ProtoRefTag text={props.refs} />
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
        {panel.groups.map((g) => (
          <li key={`${g.slug ?? g.name}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: GAP.inner, alignItems: "baseline", marginBottom: 4 }}>
              <span style={{ color: "var(--text)" }}>{g.name}</span>
              {g.slug ? (
                <Link href={withFrom(ENTITY_PAGE_HREF.institution(g.slug), from)} style={{ fontSize: FS_BADGE, color: "var(--link)" }}>기관 페이지 →</Link>
              ) : (
                <span style={metaText}>아직 기관 목록에 없는 이름</span>
              )}
            </div>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              {g.persons.map((p) => (
                <li key={p.slug} style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(p.slug), from)} style={{ color: "var(--text)" }}>{p.name}</Link>
                  {p.facts.map((f, i) => (
                    <span key={i} style={metaText}>
                      {f.text}
                      {f.quote && <>{" · "}<span>&quot;{f.quote}&quot;</span></>}
                      {f.links.map((l) => (
                        <span key={l.href}>
                          {" · "}
                          {l.external ? (
                            <a href={l.href} target="_blank" rel="noreferrer" style={{ color: "var(--link)" }}>{l.label}</a>
                          ) : (
                            <Link href={withFrom(l.href, from)} style={{ color: "var(--link)" }}>{l.label}</Link>
                          )}
                        </span>
                      ))}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {panel.unfoldedNote && <div style={{ ...metaText, marginTop: 8 }}>{panel.unfoldedNote}</div>}
    </div>
  );
}

export function InstitutionLane(props: {
  label: string;
  items: PaperInstitutionChip[];
  /** 복귀처(`/papers/<id>`) — 기관·저자 링크에 ?from=을 싣는다. */
  from: string;
  /** 칩 줄 전체의 기준 한 마디(레인 아래 작게) — 어느 원천의 소속인지. */
  basis: string;
  /** 저자 소속 기록(시안) — 없으면 지금 레인 그대로. */
  later?: LaterLaneView;
  /** `근거`를 켰을 때 칩 펼친 칸의 뒤 소속 줄(판 날짜가 붙은 각주 · 확인 달) 곁에 띄우는 조사 번호(시안 장치) */
  nowRefs?: string | null;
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
  const later = props.later;
  if (props.items.length === 0 && !later) return null;
  const openItem = props.items.find((i) => i.key === open) ?? null;
  const panelId = (key: string) => `inst-panel-${key}`;
  const laterOn = later != null && open === LATER_KEY;
  const toggleLater = () => setOpen(laterOn ? null : LATER_KEY);
  const laterLabel = later && (
    <>
      <span style={{ color: "var(--text)" }}>{later.lead}</span>
      {` · ${later.rest}`}
    </>
  );
  return (
    <div ref={rootRef} onKeyDown={(e) => { if (e.key === "Escape") setOpen(null); }}>
      <div style={{ display: "flex", gap: GAP.inner, alignItems: "baseline" }}>
        <span style={{ flex: "0 0 auto", minWidth: 34, fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3 }}>{props.label}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0, alignItems: "baseline" }}>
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
          {/* chip 시안(§3-1 A): 첫 쪽 칩들과 GAP.inner만큼 띄운 테두리 없는 칩 — 모양(테두리 없음)과 말(날짜·누구·근거)이 첫 쪽 칩과 가른다. */}
          {later?.variant === "chip" && (
            <span style={{ display: "inline-flex", alignItems: "baseline", marginLeft: GAP.inner - 6, flexWrap: "wrap" }}>
              <button
                type="button"
                aria-expanded={laterOn}
                aria-controls={panelId(LATER_KEY)}
                onClick={toggleLater}
                style={{
                  ...chipBase, whiteSpace: "normal", textAlign: "left", border: "1px solid transparent",
                  ...(laterOn ? { border: "1px solid var(--border)", background: "var(--surface)" } : null),
                }}
              >
                {laterLabel}
                <span aria-hidden style={{ ...metaText, marginLeft: 4 }}>{laterOn ? "▴" : "▾"}</span>
              </button>
              <ProtoRefTag text={later.refs} />
            </span>
          )}
        </div>
      </div>
      {openItem && (
        <div id={panelId(openItem.key)} role="region" aria-label={`${openItem.name} 저자`} style={panelBox}>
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
                  {a.now && <span style={{ fontSize: FS_BADGE, color: "var(--text)" }}>{a.now}<ProtoRefTag text={props.nowRefs} /></span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {later?.variant === "chip" && laterOn && <LaterPanelBox id={panelId(LATER_KEY)} panel={later.panel} from={props.from} refs={later.panelRefs} />}
      <div style={{ marginTop: 4, marginLeft: 42, ...metaText }}>{props.basis}</div>
      {/* line 시안(§3-1 B): 기준 줄 바로 밑, 같은 들여쓰기 — 줄 전체가 펼침 버튼(누르는 높이 TOUCH_TARGET · 글자는 기준 줄과 같은 FS_BADGE).
          기준 줄 끝에 잇지 않고 줄을 나눈다(회색 두 줄이 한 덩이로 읽히지 않게). */}
      {later?.variant === "line" && (
        <>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", marginLeft: 42 }}>
            <button
              type="button"
              aria-expanded={laterOn}
              aria-controls={panelId(LATER_KEY)}
              onClick={toggleLater}
              style={{
                display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, padding: 0, margin: 0, border: "none", background: "transparent",
                fontFamily: "inherit", fontSize: FS_BADGE, color: "var(--muted)", textAlign: "left", cursor: "pointer",
              }}
            >
              <span>{laterLabel}</span>
              <span aria-hidden style={{ marginLeft: 4 }}>{laterOn ? "▴" : "▾"}</span>
            </button>
            <ProtoRefTag text={later.refs} />
          </div>
          {laterOn && <LaterPanelBox id={panelId(LATER_KEY)} panel={later.panel} from={props.from} refs={later.panelRefs} />}
        </>
      )}
    </div>
  );
}
