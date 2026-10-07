"use client";

import { useState } from "react";
import type { MovementLayout, PlacedNode } from "@/app/institutions/movement-layout";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// 기관 간 저자 이동 소형 그래프(기관 스펙 §8) — **정적 SVG**. 좌표는 서버의 layoutMovementGraph 결과고
// (난수 0 — D10), 원본·상위접기 두 레이아웃을 다 받아 두어 토글이 재조회 없이 즉시 바뀐다.
// 노드 반경 = 편수(force-config nodeRadius) · 간선 두께 = 이동 저자 수 · 방향은 화살 marker ·
// 툴팁(<title>)은 그 간선을 만든 저자 이름들. 노드 0개면 블록째 생략한다.

const round = (v: number) => Math.round(v * 100) / 100;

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

export function MovementGraph(props: { raw: MovementLayout; collapsed: MovementLayout }) {
  const { raw, collapsed } = props;
  const [fold, setFold] = useState(false);
  const l = fold ? collapsed : raw;
  if (l.nodes.length === 0) return null;
  const byId = new Map(l.nodes.map((n) => [n.id, n]));

  return (
    <section style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: 0, letterSpacing: 0.3 }}>기관 간 저자 이동</h2>
        <button
          onClick={() => setFold(!fold)}
          style={{ fontSize: FS[0], padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--muted)", cursor: "pointer" }}
        >
          {fold ? "상위 접기 해제" : "상위로 접기"}
        </button>
      </div>
      <svg viewBox={`0 0 ${l.width} ${l.height}`} width="100%" height={l.height} role="img" aria-label="기관 간 저자 이동">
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
    </section>
  );
}
