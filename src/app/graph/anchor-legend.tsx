"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AMBIGUOUS_MARGIN, ANCHOR_MAX, OVERLAP_WARN, type AnchorKind } from "@/anchors/vocab";
import {
  ANCHOR_GONE_LABEL, COLOR_ORDER_HEAD, COLOR_ORDER_HELP, PROPOSALS_HEAD, anchorAdd, anchorEntityHref, anchorFailText, anchorMutate, anchorRemove,
  anchorReorder, anchorStateFetch, legendRowState, moveInOrder, overlapLines, proposalShareText, proposalShareTitle, type AnchorsState,
} from "@/app/anchor-ui";
import type { EntityApiResult } from "@/app/api-call";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { PANEL_INK } from "./panel-style";
import { FS_BADGE } from "@/app/home/home-scale";
import { AnchorStar } from "@/app/anchor-star";

// /graph 앵커 범례(앵커 묶음 A6 · 스펙 §3) — 작은 조종 칸(지도 보기 구조 2026-11-18: 점검 목록 — 잔여 구성·애매한 별 — 은 앵커 관리 페이지에만).
// 색은 결과가 보이는 그래프에서 고른다. ▲▼ 목록 머리 = "색 순서"(하늘의 자리 순서와 다르다 — 자리는 인용으로 정한다). 색 순서대로 색견본·이름·편수·애매,
// ▲▼ 순서(PATCH — 색이 따라 바뀐다) · [내리기] · 겹침 경고 · 승격 제안 [올리기] · 앵커 0 안내 · 머리의 "앵커 관리 →"(/anchors — 검색·미리보기). 데이터는 GET /api/anchors
// (로더 부산물 그대로 — 클라 계산 없음 A7). 갱신 뒤 router.refresh(): 노드 색·섹터·하늘의 앵커 순서는 서버가 다시 계산한다.
// 변경이 실패해도(mismatch 등 — 다른 탭이 먼저 바꿈) 문구를 보인 뒤 목록을 다시 읽는다(anchorMutate). 서버 상태가 달라졌을 수
// 있으니 router.refresh()도 성공·실패 모두 부른다 — 범례와 그래프 색이 갈라지지 않게.
// 대상이 사라진 앵커(slug "" — 판정 R1·R12)는 링크 없이 [삭제된 개념]과 [내리기]만(M21 — 빈 경로 링크 금지).
// 표시(AnchorLegendView)와 상태(AnchorLegend)를 나눈 것은 정적 렌더 테스트 경계다. import는 순수 모듈뿐(클라 번들 규율).

export function AnchorLegendView(props: {
  state: AnchorsState; busy: boolean; msg: string | null;
  onMove: (id: string, dir: -1 | 1) => void; onRemove: (id: string) => void; onPromote: (kind: AnchorKind, entityId: string) => void;
  /** 복귀처(지도 경로+쿼리) — 엔티티 링크에 ?from=을 실어 ←가 지도로 돌아온다(audit A90). 기본 "/graph". */
  from?: string;
}) {
  const { state, busy, msg, onMove, onRemove, onPromote } = props;
  const from = props.from ?? "/graph";
  const muted: React.CSSProperties = { color: "var(--muted)" };
  const gold: React.CSSProperties = { color: "var(--accent-gold)" };
  const mini: React.CSSProperties = {
    fontSize: FS_BADGE, padding: "0 5px", borderRadius: 4, border: "1px solid var(--border)", background: "transparent",
    color: PANEL_INK, cursor: busy ? "default" : "pointer",
  };
  const strong: React.CSSProperties = { ...mini, border: "1px solid var(--accent-gold)", color: "var(--accent-gold)" };
  const link: React.CSSProperties = {
    flex: 1, minWidth: 0, color: "inherit", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
  };
  const full = state.anchors.length >= ANCHOR_MAX;
  const last = state.anchors.length - 1;
  const warnings = overlapLines(state);
  return (
    <details open style={{ marginTop: 6, fontSize: FS_BADGE, color: PANEL_INK }}>
      <summary style={{ cursor: "pointer", listStyle: "revert" }}>
        앵커 {state.anchors.length}/{ANCHOR_MAX} <span style={muted}>· 잔여 {state.residualCount}/{state.paperCount}편</span>
      </summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 5 }}>
        <a href={withFrom("/anchors", from)} style={{ color: "var(--link)", textDecoration: "none" }}>앵커 관리 →</a>
        {state.anchors.length === 0 && (
          <div style={muted}>앵커를 정하세요 — 아래 제안 또는 개념·태스크 페이지에서</div>
        )}
        {state.anchors.length > 0 && <div style={muted} title={COLOR_ORDER_HELP}>{COLOR_ORDER_HEAD} — ▲▼로 색을 바꿉니다</div>}
        {state.anchors.map((a, i) => {
          const row = legendRowState(a);
          const raw = anchorEntityHref(a.kind, a.slug);
          const href = raw == null ? null : withFrom(raw, from);
          return (
            <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <AnchorStar hue={a.hue} size={8} />
              {row === "gone" || href == null
                ? <span style={{ ...link, ...gold }} title={a.name}>{ANCHOR_GONE_LABEL[a.kind]}</span>
                : <a href={href} style={link} title={a.name}>{a.name}</a>}
              {row === "empty" && <span style={gold} title="링크 논문 0 · 정의 임베딩 대기(다음 큐레이션 회차)">재료 없음</span>}
              {row === "live" && <span style={muted}>{a.count}편</span>}
              {row === "live" && a.ambiguous > 0 && (
                <span style={muted} title={`1·2순위 차 < ${AMBIGUOUS_MARGIN}`}>애매 {a.ambiguous}</span>
              )}
              {row !== "gone" && (
                <>
                  <button aria-label="위로" disabled={busy || i === 0} onClick={() => onMove(a.id, -1)} style={mini}>▲</button>
                  <button aria-label="아래로" disabled={busy || i === last} onClick={() => onMove(a.id, 1)} style={mini}>▼</button>
                </>
              )}
              <button disabled={busy} onClick={() => onRemove(a.id)} style={row === "gone" ? strong : mini}>내리기</button>
            </div>
          );
        })}
        {warnings.map((w, i) => (
          <div key={w} style={gold} title={`두 앵커 중심의 닮음 ${state.overlaps[i]?.sim.toFixed(2) ?? "?"} — ${OVERLAP_WARN} 이상이면 알립니다`}>⚠ {w}</div>
        ))}
        {state.proposals.length > 0 && <div style={{ ...muted, marginTop: 3 }}>{PROPOSALS_HEAD}</div>}
        {state.proposals.map((p) => {
          const raw = anchorEntityHref(p.kind, p.slug);
          const href = raw == null ? null : withFrom(raw, from);
          return (
            <div key={`${p.kind}:${p.entityId}`} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {href ? <a href={href} style={link}>{p.name}</a> : <span style={link}>{p.name}</span>}
              <span style={muted} title={proposalShareTitle(p)}>{p.kind === "method" ? "개념" : "태스크"} · {proposalShareText(p)}</span>
              <button disabled={busy || full} onClick={() => onPromote(p.kind, p.entityId)} style={mini}>올리기</button>
            </div>
          );
        })}
        {msg && <div style={gold}>{msg}</div>}
      </div>
    </details>
  );
}

export function AnchorLegend() {
  const router = useRouter();
  const [state, setState] = useState<AnchorsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const r = await anchorStateFetch();
    if (r.ok) setState(r.data);
    else setMsg(anchorFailText(r));
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  async function run(op: () => Promise<EntityApiResult<unknown>>) {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    await anchorMutate(op, { reload, onError: setMsg });
    setBusy(false);
    // 서버가 loadGraph2(→ loadPaperAnchors)를 다시 불러 노드 색·섹터·하늘의 앵커 순서(집합이 바뀌었으면 새로)가 온다. 새 graph가 오면
    // graph3-client의 통계(도넛) fetch도 graph 의존으로 다시 돈다 — 낡은 앵커 id가 회색 "잔여"로 남지 않게.
    router.refresh();
  }

  if (!state) return msg ? <div style={{ fontSize: FS_BADGE, color: "var(--accent-gold)", marginTop: 6 }}>{msg}</div> : null;
  return (
    <AnchorLegendView
      state={state} busy={busy} msg={msg} from={currentPathWithQuery("/graph")}
      onMove={(id, dir) => void run(() => anchorReorder(moveInOrder(state.anchors.map((a) => a.id), id, dir)))}
      onRemove={(id) => void run(() => anchorRemove(id))}
      onPromote={(kind, entityId) => void run(() => anchorAdd(kind, entityId))}
    />
  );
}
