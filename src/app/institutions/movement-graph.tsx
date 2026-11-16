"use client";

import { useState } from "react";
import type { MovementEdge, MovementLayout, PlacedNode } from "@/app/institutions/movement-layout";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { movesLensHref, pairGroupKey } from "@/app/graph/moves-lens";
import { fromToText } from "@/app/graph/moves-words";
import { cmpStr } from "@/lib/cmp";
import { FS, FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";

// 기관 사이를 오간 사람 소형 그래프(기관 스펙 §8) — **정적 SVG** + 그 아래 글 목록. 좌표는 서버의 layoutMovementGraph 결과고
// (난수 0 — D10), 원본·상위접기 두 레이아웃을 다 받아 두어 토글이 재조회 없이 즉시 바뀐다.
// 노드 반경 = 편수(force-config nodeRadius) · 간선 두께 = 옮긴 사람 수 · 방향은 화살 marker · 노드 0개면 블록째 생략한다.
// 옮긴 사람 이름은 그림 아래 목록에 **글로** 둔다(11-16 — 전엔 SVG <title>에만 있어 호버 전용이라 폴드·터치에서 보이지 않았다, sources §4-3).
// 목록 줄마다 `지도에서 보기 →` = 사람 보기 `오간 사람` 렌즈(그 쌍의 무리 · 출발 기관으로 거름 — movesLensHref). 낱말 "이동" 하나로 개념을
// 부르지 않는다 — 렌즈 이름과 같은 `오간 사람`(sources §4-6).

const round = (v: number) => Math.round(v * 100) / 100;
/** 그림 아래 목록에 처음부터 보이는 쌍 수 — 나머지는 접힘(GOV.UK details — 다수가 꼭 볼 정보는 아니다). */
const LIST_OPEN = 8;

/** 원 가장자리에서 끊고 한쪽으로 휜 2차 베지어 — 왕복 간선(A→B, B→A)이 한 줄로 겹치지 않게. */
function edgePath(a: PlacedNode, b: PlacedNode): string {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.max(1e-3, Math.hypot(dx, dy));
  const ux = dx / d, uy = dy / d;
  const x1 = a.x + ux * (a.r + 2), y1 = a.y + uy * (a.r + 2);
  const x2 = b.x - ux * (b.r + 7), y2 = b.y - uy * (b.r + 7); // 화살 길이만큼 더 물러난다
  const bow = d * 0.12;
  const mx = (x1 + x2) / 2 - uy * bow, my = (y1 + y2) / 2 + ux * bow;
  return `M ${round(x1)} ${round(y1)} Q ${round(mx)} ${round(my)} ${round(x2)} ${round(y2)}`;
}

/** 목록 줄 — 옮긴 사람 수 내림 → 출발 이름 → 도착 이름(코드유닛). */
function listOrder(edges: readonly MovementEdge[], nameOf: (id: string) => string): MovementEdge[] {
  return [...edges].sort((a, b) => b.authors.length - a.authors.length || cmpStr(nameOf(a.from), nameOf(b.from)) || cmpStr(nameOf(a.to), nameOf(b.to)));
}

export function MovementGraph(props: {
  raw: MovementLayout; collapsed: MovementLayout;
  /** 기관 id → 계열 맨 위 slug(지도 렌즈의 무리 키 — 렌즈는 계열로 접어 무리를 세운다). 없는 기관은 자기 slug. */
  familySlug?: Record<string, string>;
}) {
  const { raw, collapsed, familySlug = {} } = props;
  const [fold, setFold] = useState(false);
  const l = fold ? collapsed : raw;
  if (l.nodes.length === 0) return null;
  const byId = new Map(l.nodes.map((n) => [n.id, n]));
  const nameOf = (id: string) => byId.get(id)?.name ?? "";
  const rows = listOrder(l.edges.filter((e) => byId.has(e.from) && byId.has(e.to)), nameOf);
  const hrefOf = (e: MovementEdge): string => {
    const a = byId.get(e.from)!, f = familySlug[e.from] ?? a.slug, t = familySlug[e.to] ?? byId.get(e.to)!.slug;
    // 같은 계열 안의 두 부서(원본 그림에만 있다)는 렌즈에 무리가 없다 — 출발 기관으로만 거른다.
    return f === t ? movesLensHref({ ent: a.slug }) : movesLensHref({ by: "pair", ent: a.slug, grp: pairGroupKey(f, t) });
  };
  const row = (e: MovementEdge) => (
    <li key={`${e.from}>${e.to}`} style={{ borderTop: "1px solid var(--border)", padding: `${GAP.inner / 2}px 0`, display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ flex: "1 1 240px", minWidth: 0 }}>
        <span style={{ fontSize: FS[0], color: "var(--text)" }}>{`${fromToText(nameOf(e.from), nameOf(e.to))} · ${e.authors.length}명`}</span>
        <span style={{ display: "block", fontSize: FS_BADGE, color: "var(--muted)", lineHeight: 1.5 }}>{e.authors.join(" · ")}</span>
      </span>
      <a href={hrefOf(e)} style={{ flex: "0 0 auto", display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, fontSize: FS_BADGE, color: "var(--link)", textDecoration: "none" }}>
        지도에서 보기 →
      </a>
    </li>
  );

  return (
    <section style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: 0, letterSpacing: 0.3 }}>기관 사이를 오간 사람</h2>
        <button
          onClick={() => setFold(!fold)}
          style={{ fontSize: FS[0], padding: "0.1rem 0.45rem", minHeight: TOUCH_TARGET, borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--muted)", cursor: "pointer" }}
        >
          {fold ? "상위 접기 해제" : "상위로 접기"}
        </button>
        <a href={movesLensHref()} style={{ display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, fontSize: FS_BADGE, color: "var(--link)", textDecoration: "none" }}>
          지도에서 보기 →
        </a>
      </div>
      <p style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: "0 0 4px" }}>
        첫 쪽 주 소속이 바뀐 사람 · 선 굵기 = 사람 수 · 뒤 판 첫 쪽에 새 기관이 주 소속 곁에 함께 적힌 것은 옮김으로 세지 않는다
      </p>
      <svg viewBox={`0 0 ${l.width} ${l.height}`} width="100%" height={l.height} role="img" aria-label="기관 사이를 오간 사람">
        <defs>
          <marker id="inst-move-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--border)" />
          </marker>
        </defs>
        {l.edges.map((e) => {
          const a = byId.get(e.from), b = byId.get(e.to);
          if (!a || !b) return null; // 상한에 잘린 노드의 간선(buildMovementGraph가 이미 걸러 준다 — 이중 가드)
          return (
            <path
              key={`${e.from}>${e.to}`}
              d={edgePath(a, b)}
              fill="none"
              stroke="var(--border)"
              strokeWidth={Math.min(6, 1 + e.authors.length * 0.8)}
              markerEnd="url(#inst-move-arrow)"
            >
              {/* 이름은 아래 목록이 글로 보인다 — <title>은 마우스로 짚을 때의 덧붙임일 뿐이다. */}
              <title>{e.authors.join(" · ")}</title>
            </path>
          );
        })}
        {l.nodes.map((n) => (
          <a key={n.id} href={ENTITY_PAGE_HREF.institution(n.slug)}>
            {/* 정적 SVG 안이라 next/link가 아니라 일반 앵커다(SVG <a>는 prefetch 대상이 아니다). */}
            <circle cx={n.x} cy={n.y} r={n.r} fill="var(--surface)" stroke="var(--accent-teal)" strokeWidth={1}>
              <title>{`${n.name} · ${n.papers}편`}</title>
            </circle>
            <text x={n.x} y={n.y + n.r + 11} textAnchor="middle" fontSize={FS_BADGE} fill="var(--muted)">{n.name}</text>
          </a>
        ))}
      </svg>
      {rows.length > 0 && (
        <>
          <ul style={{ listStyle: "none", padding: 0, margin: `${GAP.inner}px 0 0` }}>{rows.slice(0, LIST_OPEN).map(row)}</ul>
          {rows.length > LIST_OPEN && (
            <details>
              <summary style={{ display: "flex", alignItems: "center", minHeight: TOUCH_TARGET, fontSize: FS_BADGE, color: "var(--muted)", cursor: "pointer" }}>
                {`그 외 ${rows.length - LIST_OPEN}쌍 펼치기`}
              </summary>
              <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>{rows.slice(LIST_OPEN).map(row)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
