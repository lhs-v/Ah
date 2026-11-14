"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { AMBIGUOUS_MARGIN, ANCHOR_MAX, OVERLAP_WARN, type AnchorKind } from "@/anchors/vocab";
import { FS, FS_BADGE, TWO_COL_MIN_W } from "@/app/home/home-scale";
import {
  ANCHOR_GONE_LABEL, anchorAdd, anchorCandidateSearch, anchorEntityHref, anchorFailText, anchorMutate, anchorPreviewFetch, anchorRemove,
  anchorReorder, anchorStateFetch, legendRowState, moveInOrder, overlapLines, paletteAnchorKind, previewLine,
  type AnchorPreview, type AnchorsState,
} from "@/app/anchor-ui";
import { SEARCH_DELAY, type EntityApiResult } from "@/app/api-call";
import type { PaletteItem } from "@/app/api/palette/route";
import { withFrom } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { anchorStarStyle } from "@/app/anchor-star";

// 앵커 관리 페이지(/anchors — 앵커 공간). 두 칸: 왼쪽 현재 앵커 ANCHOR_MAX칸(순서 ▲▼ = 색 · [내리기] · 겹침 경고),
// 오른쪽 후보(개념·태스크 검색 + 승격 제안 → 미리보기 한 줄 → [올리기]). 규칙·문구·API 래퍼는 범례(anchor-legend)와 같은
// anchor-ui 한 벌이다. 변경(POST·DELETE·PATCH)은 성공·실패 모두 GET /api/anchors로 다시 읽는다(anchorMutate — 범례 관례).
// 미리보기는 서버가 계산한다(GET /api/anchors/preview — 클라 계산 없음 A7). 표시(AnchorsPageView)와 상태(AnchorsClient)를
// 나눈 것은 정적 렌더 테스트 경계다. import는 순수 모듈뿐(클라 번들 규율 — 팔레트 라우트는 type만).

const SELF = "/anchors";
export type AnchorPick = { kind: AnchorKind; entityId: string; name: string; slug: string };
export type AnchorsPageViewProps = {
  state: AnchorsState; busy: boolean; msg: string | null;
  query: string; hits: PaletteItem[] | null;
  selected: AnchorPick | null; preview: AnchorPreview | null; previewMsg: string | null;
  onMove: (id: string, dir: -1 | 1) => void; onRemove: (id: string) => void; onQuery: (q: string) => void;
  onPick: (p: AnchorPick) => void; onPromote: (kind: AnchorKind, entityId: string) => void;
};

const KIND_LABEL: Record<AnchorKind, string> = { method: "개념", task: "태스크" };
const muted: CSSProperties = { color: "var(--muted)" };
const gold: CSSProperties = { color: "var(--accent-gold)" };
const card: CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "12px 14px", minWidth: 0 };
const heading: CSSProperties = { fontSize: FS[0], fontWeight: 600, margin: "0 0 10px", color: "var(--text)" };
const rowStyle: CSSProperties = { display: "flex", alignItems: "center", gap: 8, minHeight: 32, fontSize: FS[0] };
const nameStyle: CSSProperties = { flex: 1, minWidth: 0, color: "var(--text)", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const chip: CSSProperties = { fontSize: FS_BADGE, padding: "0 6px", borderRadius: 999, border: "1px solid var(--border)", color: "var(--muted)", whiteSpace: "nowrap" };
// 앵커 점 = 지도 별과 같은 작은 별(anchor-star) · 색 없는 자리는 점선 빈 칸.
const dot = (hue: string | null): CSSProperties => (hue
  ? { ...anchorStarStyle(hue, 10), flex: "0 0 10px" }
  : { flex: "0 0 10px", width: 10, height: 10, borderRadius: "50%", background: "transparent", border: "1px dashed var(--border)", boxSizing: "border-box" });
// 2열(현재 앵커 | 후보) 분기는 앱 공통 TWO_COL_MIN_W 960(10-07 통일 — 옛 900 폐지, 홈·인박스·렌즈 레일과 한 값).
const gridCss = `.anchors-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
@media (min-width: ${TWO_COL_MIN_W}px) { .anchors-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }`;

export function AnchorsPageView(props: AnchorsPageViewProps) {
  const { state, busy, msg, query, hits, selected, preview, previewMsg, onMove, onRemove, onQuery, onPick, onPromote } = props;
  const btn: CSSProperties = {
    fontSize: FS[0], padding: "1px 8px", borderRadius: 4, border: "1px solid var(--border)", background: "transparent",
    color: "var(--text)", cursor: busy ? "default" : "pointer",
  };
  const strong: CSSProperties = { ...btn, border: "1px solid var(--accent-gold)", color: "var(--accent-gold)" };
  const pickBtn: CSSProperties = { ...nameStyle, background: "transparent", border: "none", padding: 0, textAlign: "left", cursor: "pointer", font: "inherit" };
  const full = state.anchors.length >= ANCHOR_MAX;
  const last = state.anchors.length - 1;
  const warnings = overlapLines(state);
  // 이미 앵커인 검색 결과는 뺀다 — 서버도 빼지만, 올린 직후 남은 결과가 낡지 않게 현재 목록과 한 번 더 대조한다(종류 + slug).
  const anchored = new Set(state.anchors.map((a) => `${a.kind}:${a.slug}`));
  const shownHits = (hits ?? []).filter((h) => {
    const kind = paletteAnchorKind(h.type);
    return kind != null && h.entityId != null && !anchored.has(`${kind}:${h.alias}`);
  });
  const entityLink = (kind: AnchorKind, slug: string) => {
    const raw = anchorEntityHref(kind, slug);
    return raw == null ? null : withFrom(raw, SELF);
  };
  const promoteDisabled = busy || full || preview == null || preview.full;
  const selectedHref = selected ? entityLink(selected.kind, selected.slug) : null;

  return (
    <>
      <style>{gridCss}</style>
      <div style={{ marginBottom: 14 }}>
        <h1 style={{ margin: 0 }}>{tFull("anchors")} {state.anchors.length}/{ANCHOR_MAX}</h1>
        <p style={{ margin: "4px 0 0", fontSize: FS[0], ...muted }}>
          앵커는 내 서재를 읽는 기준 ≤{ANCHOR_MAX} — 개념·태스크 어느 쪽이든, 순서가 곧 색
          <span> · 잔여 {state.residualCount}/{state.paperCount}편</span>
        </p>
      </div>
      <div className="anchors-grid">
        <section style={card} aria-label="현재 앵커">
          <h2 style={heading}>현재 앵커</h2>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            {Array.from({ length: ANCHOR_MAX }, (_, i) => {
              const a = state.anchors[i];
              if (!a) {
                return (
                  <li key={`empty-${i}`} data-anchor-slot={i} style={{ ...rowStyle, ...muted }}>
                    <span style={dot(null)} />
                    <span>비어 있음</span>
                  </li>
                );
              }
              const row = legendRowState(a);
              const href = entityLink(a.kind, a.slug);
              return (
                <li key={a.id} data-anchor-slot={i} style={rowStyle}>
                  <span style={dot(a.hue)} />
                  {row === "gone" || href == null
                    ? <span style={{ ...nameStyle, ...gold }} title={a.name}>{ANCHOR_GONE_LABEL[a.kind]}</span>
                    : <a href={href} style={nameStyle} title={a.name}>{a.name}</a>}
                  <span style={chip}>{KIND_LABEL[a.kind]}</span>
                  {row === "empty" && <span style={gold} title="링크 논문 0 · 정의 임베딩 대기(다음 큐레이션 회차)">재료 없음</span>}
                  {row === "live" && <span style={muted}>{a.count}편</span>}
                  {row === "live" && a.ambiguous > 0 && <span style={muted} title={`1·2순위 차 < ${AMBIGUOUS_MARGIN}`}>애매 {a.ambiguous}</span>}
                  {row !== "gone" && (
                    <>
                      <button aria-label="위로" disabled={busy || i === 0} onClick={() => onMove(a.id, -1)} style={btn}>▲</button>
                      <button aria-label="아래로" disabled={busy || i === last} onClick={() => onMove(a.id, 1)} style={btn}>▼</button>
                    </>
                  )}
                  <button disabled={busy} onClick={() => onRemove(a.id)} style={row === "gone" ? strong : btn}>내리기</button>
                </li>
              );
            })}
          </ol>
          {warnings.map((w) => (
            <div key={w} style={{ ...gold, fontSize: FS[0], marginTop: 6 }} title={`centered cosine ≥ ${OVERLAP_WARN}`}>⚠ {w}</div>
          ))}
          {msg && <div style={{ ...gold, fontSize: FS[0], marginTop: 6 }}>{msg}</div>}
        </section>

        <section style={card} aria-label="후보">
          <h2 style={heading}>후보</h2>
          <input
            type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="개념·태스크 검색(2자 이상)"
            aria-label="개념·태스크 검색"
            style={{ width: "100%", boxSizing: "border-box", fontSize: FS[0], padding: "6px 10px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)" }}
          />
          {hits != null && query.trim().length >= 2 && (
            <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>
              {shownHits.length === 0 && <li style={{ ...muted, fontSize: FS[0], padding: "4px 0" }}>결과 없음</li>}
              {shownHits.map((h) => (
                <li key={h.id} style={rowStyle}>
                  <button style={pickBtn} onClick={() => onPick({ kind: paletteAnchorKind(h.type)!, entityId: h.entityId!, name: h.label, slug: h.alias })}>{h.label}</button>
                  <span style={{ ...muted, fontSize: FS[0] }}>{h.sub}</span>
                </li>
              ))}
            </ul>
          )}
          {state.proposals.length > 0 && <div style={{ ...muted, fontSize: FS[0], margin: "12px 0 2px" }}>승격 제안(태스크 먼저 · 잔여에 많이 걸린 순 · 범용 제외)</div>}
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {state.proposals.map((p) => (
              <li key={`${p.kind}:${p.entityId}`} style={rowStyle}>
                <button style={pickBtn} onClick={() => onPick({ kind: p.kind, entityId: p.entityId, name: p.name, slug: p.slug })}>{p.name}</button>
                <span style={{ ...muted, fontSize: FS[0] }}>{KIND_LABEL[p.kind]} · 잔여 {p.residualCount}편</span>
              </li>
            ))}
          </ul>
          {selected && (
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 6, fontSize: FS[0] }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                {selectedHref
                  ? <a href={selectedHref} style={{ ...nameStyle, fontWeight: 600 }}>{selected.name}</a>
                  : <span style={{ ...nameStyle, fontWeight: 600 }}>{selected.name}</span>}
                <span style={chip}>{KIND_LABEL[selected.kind]}</span>
              </div>
              <div style={previewMsg ? gold : muted}>{previewMsg ?? (preview ? previewLine(preview) : "계산 중…")}</div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  data-anchor-promote="true" disabled={promoteDisabled}
                  onClick={() => onPromote(selected.kind, selected.entityId)}
                  style={{ ...btn, border: "1px solid var(--accent-teal)", color: "var(--accent-teal)", opacity: promoteDisabled ? 0.5 : 1 }}
                >
                  올리기
                </button>
                {(full || preview?.full) && <span style={{ ...muted, fontSize: FS[0] }}>먼저 하나를 내리세요</span>}
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

export function AnchorsClient({ initial }: { initial: AnchorsState }) {
  const [state, setState] = useState<AnchorsState>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; items: PaletteItem[] } | null>(null);
  const [searchRev, setSearchRev] = useState(0); // 내리기·올리기 성공 뒤 +1 — 후보 목록(이미 앵커 제외)을 다시 조회
  const [selected, setSelected] = useState<AnchorPick | null>(null);
  const [preview, setPreview] = useState<AnchorPreview | null>(null);
  const [previewMsg, setPreviewMsg] = useState<string | null>(null);
  const previewCtrl = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    const r = await anchorStateFetch();
    if (r.ok) setState(r.data);
    else setMsg(anchorFailText(r));
  }, []);

  // 후보 검색: 2자 이상이면 SEARCH_DELAY 뒤 서버에 묻는다. 늦게 온 옛 응답은 버린다(q 비교·abort — ⌘K 저자 검색과 같은 모양).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      void anchorCandidateSearch(q, ctrl.signal).then((r) => {
        if (r.ok) setFound({ q, items: r.data.items ?? [] });
        else if (r.status !== 0) setFound({ q, items: [] });
      });
    }, SEARCH_DELAY);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [query, searchRev]);
  const hits = found != null && found.q === query.trim() ? found.items : null; // 지금 질의의 응답만

  const loadPreview = useCallback((p: AnchorPick) => {
    previewCtrl.current?.abort();
    const ctrl = new AbortController();
    previewCtrl.current = ctrl;
    setSelected(p);
    setPreview(null);
    setPreviewMsg(null);
    void anchorPreviewFetch(p.kind, p.entityId, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return;
      if (r.ok) setPreview(r.data);
      else if (r.status !== 0) setPreviewMsg(anchorFailText(r));
    });
  }, []);
  useEffect(() => () => previewCtrl.current?.abort(), []);

  async function run(op: () => Promise<EntityApiResult<unknown>>, promoted: boolean) {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const ok = await anchorMutate(op, { reload, onError: setMsg });
    setBusy(false);
    if (ok) setSearchRev((n) => n + 1); // 앵커 집합이 바뀌면 검색 결과(이미 앵커 제외)도 낡는다 — 현재 질의 재조회
    if (ok && promoted) { previewCtrl.current?.abort(); setSelected(null); setPreview(null); setPreviewMsg(null); return; }
    if (selected) loadPreview(selected); // 앵커가 바뀌면 소속·잔여·겹침 숫자도 바뀐다 — 고른 후보를 다시 잰다
  }

  return (
    <AnchorsPageView
      state={state} busy={busy} msg={msg} query={query} hits={hits}
      selected={selected} preview={preview} previewMsg={previewMsg}
      onMove={(id, dir) => void run(() => anchorReorder(moveInOrder(state.anchors.map((a) => a.id), id, dir)), false)}
      onRemove={(id) => void run(() => anchorRemove(id), false)}
      onQuery={setQuery}
      onPick={loadPreview}
      onPromote={(kind, entityId) => void run(() => anchorAdd(kind, entityId), true)}
    />
  );
}
