"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceCollide, forceX, forceY } from "d3-force-3d";
import type { Graph2, G2Link, G2Node } from "@/graph/query2";
import { LANES } from "@/graph/lanes";
import { timeToX, tickStep, laneCenterY, laneBands, dimSet, firingPath, LANE_GAP } from "@/graph/view2";
import { nodeRadius } from "@/graph/force-config";

// react-force-graph는 canvas 기반이라 SSR 불가
const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

// 뉴런 팔레트 (다크 스킨 — MoE 신경망 지도)
const C = {
  bg: "#0b0e1a",
  band: "rgba(90,110,200,0.10)",
  concept: "#7ee2a8",
  milestone: "#ffd166",
  spine: "rgba(255,209,102,0.5)",
  cites: "rgba(235,225,200,0.5)",
  conceptLink: "rgba(126,226,168,0.35)",
  semantic: "rgba(90,140,255,0.12)",
  wiki: "rgba(126,226,168,0.10)",
  dimmed: "rgba(120,130,170,0.04)",
};
const FIRE_TOTAL_MS = 3000;
const RECEPTION_GLOW_MAX = 60; // 반향 60+ = 최대 발광 (광도 정규화 상한)

type Toggles = { citesAll: boolean; semantic: boolean; wiki: boolean };

export default function Graph2Client({ graph }: { graph: Graph2 }) {
  const router = useRouter();
  const fgRef = useRef<any>(null);
  // dynamic(ssr:false)로 늦게 마운트 — ref가 채워지면 힘 적용 effect 재실행 (기존 그래프의 검증된 패턴)
  const [fgReady, setFgReady] = useState(false);
  const [query, setQuery] = useState("");
  const [depth, setDepth] = useState(2);
  const [toggles, setToggles] = useState<Toggles>({ citesAll: false, semantic: false, wiki: false });
  const [firingKeys, setFiringKeys] = useState<Map<string, number> | null>(null);
  const [fired, setFired] = useState(false);
  const [lastVisit] = useState<number>(() =>
    typeof window === "undefined" ? 0 : Number(localStorage.getItem("g2:lastVisit") ?? 0),
  );
  useEffect(() => {
    // 쓰기는 커밋 후 1회 — 초기화자에서 쓰면 strict mode 이중 호출이 이전 방문값을 덮는다 (실측 리뷰)
    localStorage.setItem("g2:lastVisit", String(Date.now()));
  }, []);

  // 신생 글로우: lastVisit 이후 생성 (첫 방문은 글로우 없음 — 스펙 §6, 2026-07-12 보정)
  const novaIds = useMemo(
    () => new Set(graph.nodes.filter((n) => lastVisit > 0 && n.createdAtMs > lastVisit).map((n) => n.id)),
    [graph, lastVisit],
  );
  const growth = useMemo(() => {
    if (lastVisit === 0) return null;
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.createdAtMs > lastVisit).length;
    return papers > 0 ? { papers } : null;
  }, [graph, lastVisit]);

  // 엣지 예산 (스펙 보정): 기본 = methodology cites + concept. 토글로 확장.
  const visibleLinks = useMemo(
    () =>
      graph.links.filter((l) => {
        if (l.type === "concept") return true;
        if (l.type === "cites") return toggles.citesAll || l.weight >= 3;
        if (l.type === "semantic") return toggles.semantic;
        return toggles.wiki; // 논문-논문 wiki — 기본 숨김 (개념 경유 표현과 이중)
      }),
    [graph, toggles],
  );
  // react-force-graph가 source/target을 객체로 치환하므로 — 로직(디밍·발화)용 원본과
  // 렌더용 복사본을 분리한다. 복사본만 graphData에 준다.
  const renderData = useMemo(
    () => ({ nodes: graph.nodes, links: visibleLinks.map((l) => ({ ...l })) }),
    [graph, visibleLinks],
  );

  // 검색 시드: 제목·별칭·개념·org 매치
  const seeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      graph.nodes
        .filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.alias.toLowerCase().includes(q) ||
            (n.org ?? "").toLowerCase() === q,
        )
        .map((n) => n.id),
    );
  }, [graph, query]);
  const visibleSet = useMemo(
    () => dimSet(graph.nodes, visibleLinks, seeds, depth),
    [graph, visibleLinks, seeds, depth],
  );

  const bands = useMemo(() => laneBands(graph.nodes), [graph]);
  const spine = useMemo(
    () => graph.nodes.filter((n) => n.isMilestone && n.t != null).sort((a, b) => a.t! - b.t!),
    [graph],
  );

  // 힘: x=시간 강앵커(fx), y=레인 중심, 충돌. 링크 힘은 약하게(위치는 축·레인이 지배).
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    for (const n of graph.nodes as (G2Node & { fx?: number })[]) {
      if (n.kind === "paper" && n.t != null) n.fx = timeToX(n.t);
    }
    fg.d3Force("charge")?.strength(-40);
    fg.d3Force("center", null); // 시간축 고정이라 중심 인력 불필요
    fg.d3Force("x", forceX((n: G2Node) => (n.t != null ? timeToX(n.t) : 0)).strength((n: G2Node) => (n.t != null ? 1 : 0.02)));
    fg.d3Force("y", forceY((n: G2Node) => laneCenterY(n.lane)).strength((n: G2Node) => (n.kind === "concept" ? 0.08 : 0.25)));
    fg.d3Force("collide", forceCollide((n: G2Node) => nodeRadius(n.degree) + 3));
    fg.d3ReheatSimulation?.();
  }, [graph, fgReady]);

  // link force는 graphData 처리 후에야 생성된다 — renderData 의존으로 확실히 적용 (재히트는 하지 않음: 토글 시 흔들림 방지)
  useEffect(() => {
    fgRef.current?.d3Force("link")?.distance(60).strength(0.05);
  }, [renderData, fgReady]);

  // 발화 종료 타이머 — fired 기준으로 단순화
  useEffect(() => {
    if (!fired) return;
    const id = setTimeout(() => { setFired(false); setFiringKeys(null); }, FIRE_TOTAL_MS);
    return () => clearTimeout(id);
  }, [fired]);

  const linkKey = (l: { source: unknown; target: unknown }) => {
    const s = typeof l.source === "object" ? (l.source as { id: string }).id : (l.source as string);
    const t = typeof l.target === "object" ? (l.target as { id: string }).id : (l.target as string);
    return `${s}|${t}`;
  };
  const nodeDim = (id: string) => visibleSet !== null && !visibleSet.has(id);

  return (
    <div style={{ flex: 1, position: "relative" }}>
      {/* 컨트롤 — 터치 타깃 40px+ (스펙 §10) */}
      <div
        style={{
          position: "absolute", zIndex: 2, top: 8, left: 8,
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: 10, borderRadius: 8,
          fontSize: 13, lineHeight: 1.9, width: 260, maxWidth: "calc(100vw - 32px)",
          border: "1px solid #1e2540",
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="검색: 제목·개념·org"
          style={{
            width: "100%", boxSizing: "border-box", padding: "10px", borderRadius: 6,
            border: "1px solid #2a3358", background: "#0e1326", color: "#e6ebff", minHeight: 40,
          }}
        />
        <label style={{ display: "block" }}>
          연결 깊이 {depth}
          <input
            type="range" min={1} max={3} value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </label>
        {(
          [
            ["citesAll", "인용 전체 (기본: 방법론급만)"],
            ["semantic", "의미 유사"],
            ["wiki", "위키 공동참조(논문간)"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} style={{ display: "block", cursor: "pointer", minHeight: 28 }}>
            <input
              type="checkbox"
              checked={toggles[k]}
              onChange={(e) => setToggles((s) => ({ ...s, [k]: e.target.checked }))}
            />{" "}
            {label}
          </label>
        ))}
        {growth && (
          <div style={{ marginTop: 6, color: C.milestone, fontSize: 12 }}>
            지난 방문 이후 +논문 {growth.papers}
          </div>
        )}
        <div style={{ marginTop: 6, fontSize: 11, color: "#7683ab" }}>
          ● 논문 · ◆ 개념 · <span style={{ color: C.milestone }}>●</span> 이정표(등뼈)
          <br />
          클릭 = 혈통 발화 · 발화 중 재클릭 = 상세로
        </div>
      </div>

      <ForceGraph2D
        ref={(el: any) => {
          fgRef.current = el;
          if (el) setFgReady(true);
        }}
        graphData={renderData}
        backgroundColor={C.bg}
        nodeLabel={(n: G2Node) =>
          n.kind === "concept"
            ? `개념: ${n.title} — 논문 ${n.degree}편`
            : `${n.title} — ${n.lane} · 연결 ${n.degree} · 반향 ${n.reception}${n.org ? ` · ${n.org}` : ""}`
        }
        onRenderFramePre={(ctx: CanvasRenderingContext2D, globalScale: number) => {
          // 1) 레인 밴드 (성운)
          ctx.fillStyle = C.band;
          for (const band of bands) {
            const cy = laneCenterY(band.lane);
            ctx.beginPath();
            for (const p of band.points) ctx.lineTo(p.x, cy - p.halfWidth);
            for (let i = band.points.length - 1; i >= 0; i--) ctx.lineTo(band.points[i].x, cy + band.points[i].halfWidth);
            ctx.closePath();
            ctx.fill();
          }
          // 2) 레인 라벨
          ctx.font = `${12 / globalScale}px sans-serif`;
          ctx.fillStyle = "#5a6690";
          ctx.textAlign = "left";
          for (const lane of LANES) ctx.fillText(lane, timeToX(2012.1), laneCenterY(lane));
          // 3) 시간 눈금 (줌 시 분기)
          const step = tickStep(globalScale);
          ctx.textAlign = "center";
          for (let t = 2013; t <= 2027 + 1e-9; t += step) {
            const x = timeToX(t);
            ctx.strokeStyle = "rgba(90,102,144,0.15)";
            ctx.lineWidth = 1 / globalScale;
            ctx.beginPath();
            ctx.moveTo(x, -LANE_GAP);
            ctx.lineTo(x, LANES.length * LANE_GAP);
            ctx.stroke();
            const isYear = Math.abs(t - Math.round(t)) < 1e-9;
            ctx.fillStyle = isYear ? "#7683ab" : "#4a5578";
            const label = isYear ? String(Math.round(t)) : `Q${Math.round((t % 1) / 0.25) + 1}`;
            if (isYear || step < 1) ctx.fillText(label, x, LANES.length * LANE_GAP + 24 / globalScale);
          }
          ctx.textAlign = "left";
          // 4) 이정표 등뼈 (노드 아래 레이어) — 시뮬레이션 좌표(x,y)가 있으면 그것을 사용
          if (spine.length > 1) {
            ctx.beginPath();
            for (const m of spine as (G2Node & { x?: number; y?: number })[]) {
              const x = m.x ?? timeToX(m.t!);
              const y = m.y ?? laneCenterY(m.lane);
              ctx.lineTo(x, y);
            }
            ctx.strokeStyle = C.spine;
            ctx.lineWidth = 2.5 / globalScale;
            ctx.stroke();
          }
        }}
        linkColor={(l: G2Link) => {
          const key = linkKey(l);
          if (firingKeys?.has(key)) return C.milestone;
          const s = typeof l.source === "object" ? (l.source as unknown as { id: string }).id : l.source;
          const t = typeof l.target === "object" ? (l.target as unknown as { id: string }).id : l.target;
          if (visibleSet !== null && (!visibleSet.has(s) || !visibleSet.has(t))) return C.dimmed;
          if (l.type === "cites") return C.cites;
          if (l.type === "concept") return C.conceptLink;
          if (l.type === "semantic") return C.semantic;
          return C.wiki;
        }}
        linkWidth={(l: G2Link) => (firingKeys?.has(linkKey(l)) ? 3 : l.type === "cites" ? Math.max(0.5, l.weight / 2) : 0.6)}
        linkDirectionalArrowLength={(l: G2Link) => (l.type === "cites" && l.directed ? 4 : 0)}
        linkDirectionalArrowRelPos={0.55}
        linkDirectionalParticles={(l: G2Link) => (firingKeys?.has(linkKey(l)) ? 2 : 0)}
        linkDirectionalParticleSpeed={0.02}
        linkDirectionalParticleColor={() => C.milestone}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const x = n.x ?? 0;
          const y = n.y ?? 0;
          const r = n.kind === "concept" ? 5 + Math.sqrt(n.degree) : nodeRadius(n.degree);
          ctx.globalAlpha = nodeDim(n.id) ? 0.12 : 1;
          if (novaIds.has(n.id)) {
            ctx.beginPath();
            ctx.arc(x, y, r + 6, 0, 2 * Math.PI);
            ctx.fillStyle = "rgba(255,255,255,0.12)";
            ctx.fill();
          }
          const glow = Math.min(1, n.reception / RECEPTION_GLOW_MAX);
          // canvas shadow는 고비용 — 이정표·개념·고반향(glow>0.25)에만. 나머지는 플랫 렌더.
          const useShadow = n.isMilestone || n.kind === "concept" || glow > 0.25;
          ctx.shadowBlur = useShadow ? (n.isMilestone ? 18 : 8 + glow * 10) : 0;
          ctx.shadowColor = n.isMilestone
            ? C.milestone
            : n.kind === "concept"
              ? C.concept
              : `rgba(140,180,255,${0.4 + glow * 0.6})`;
          ctx.beginPath();
          if (n.kind === "concept") {
            ctx.moveTo(x, y - r);
            ctx.lineTo(x + r, y);
            ctx.lineTo(x, y + r);
            ctx.lineTo(x - r, y);
            ctx.closePath();
            ctx.fillStyle = C.concept;
          } else {
            ctx.arc(x, y, r, 0, 2 * Math.PI);
            ctx.fillStyle = n.isMilestone
              ? C.milestone
              : `rgba(${Math.round(120 + glow * 100)},${Math.round(170 + glow * 60)},255,${0.55 + glow * 0.45})`;
          }
          ctx.fill();
          ctx.shadowBlur = 0;
          // 라벨: 이정표·검색 시드 상시, 개념은 보통 줌부터, 일반 논문은 확대 시
          const showLabel =
            n.isMilestone || seeds.has(n.id) || (n.kind === "concept" && globalScale > 0.8) || globalScale > 2.2;
          if (showLabel && n.alias) {
            ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = n.isMilestone ? C.milestone : "#aeb9de";
            ctx.fillText(n.alias, x, y + r + 2);
          }
          ctx.globalAlpha = 1;
        }}
        nodePointerAreaPaint={(n: G2Node & { x?: number; y?: number }, color: string, ctx: CanvasRenderingContext2D) => {
          // 터치 타깃 최소 12px 반경 (스펙 §10)
          const r = Math.max(12, n.kind === "concept" ? 5 + Math.sqrt(n.degree) : nodeRadius(n.degree));
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: G2Node) => {
          if (n.kind === "concept") {
            router.push(`/wiki/${encodeURIComponent(n.title)}`);
            return;
          }
          // 클릭 = 혈통 발화, 발화 중 재클릭 = 논문 상세 (hover 없이도 모든 기능 접근 — 스펙 §10)
          if (fired) {
            router.push(`/papers/${n.id}`);
            return;
          }
          const levels = firingPath(n.id, visibleLinks, 6);
          const m = new Map<string, number>();
          levels.forEach((level, i) => level.forEach(([s, t]) => m.set(`${s}|${t}`, i)));
          setFiringKeys(m.size > 0 ? m : null);
          setFired(true);
        }}
      />
    </div>
  );
}
