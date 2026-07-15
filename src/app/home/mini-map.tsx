"use client";

// 질문: "서재가 어떤 모양이지?" · 근거: 시각 정체성+상태 개요 — 2열 좌 (스펙 §6).
// /api/graph(96편)를 1회 fetch → E-2 순수 레이아웃(makeRadialScale·buildSectors) 경량 재계산으로
// 노드 점+섹터 색만 그린 정적 스냅샷(상호작용 없음). 클릭=/graph. mounted 가드로 SSR 불일치 회피.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { makeRadialScale, buildSectors, R_CORE, R_MAX } from "@/graph/singularity";
import type { Graph2, G2Node } from "@/graph/query2";

const MISC_AREA_NAME = "기타";
const SIZE = 180; // 캔버스 논리 크기(정사각)

export default function MiniMap() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [graph, setGraph] = useState<Graph2 | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch("/api/graph")
      .then((r) => r.json())
      .then((g: Graph2) => {
        if (alive) setGraph(g);
      })
      .catch(() => {
        if (alive) setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!graph) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // F-1 §6.6: 미니맵은 지도 실물(active)만 — shelved·pending_entry는 지도 스냅샷에서 제외(query2 전량 전달).
    const papers = graph.nodes.filter((n): n is G2Node => n.kind === "paper" && n.mapStatus === "active");
    setCount(papers.length);
    ctx.clearRect(0, 0, SIZE, SIZE);
    if (papers.length === 0) return;

    // 반지름 스케일: 연도 범위(t는 연+월 연속값). 무날짜는 프런티어(R_MAX).
    const years = papers.map((p) => p.t).filter((t): t is number => t != null);
    const minYear = years.length ? Math.floor(Math.min(...years)) : 2015;
    const maxYear = years.length ? Math.ceil(Math.max(...years)) : 2025;
    const radial = makeRadialScale({ minYear, maxYear, horizon: minYear });

    // 섹터: 상위 그룹=내 Area(myAreaName), 소섹터=CWC Task(primaryTaskSlug). 색은 노드의 myAreaHue.
    const taskMap = new Map<string, { areaName: string; count: number }>();
    const areaHueByName = new Map<string, string>();
    const taskOfNode = new Map<string, string>();
    for (const n of papers) {
      const slug = n.primaryTaskSlug ?? "_misc";
      taskOfNode.set(n.id, slug);
      if (!areaHueByName.has(n.myAreaName)) areaHueByName.set(n.myAreaName, n.myAreaHue);
      const t = taskMap.get(slug);
      if (t) t.count += 1;
      else taskMap.set(slug, { areaName: n.myAreaName, count: 1 });
    }
    // Area 순서: 실제 등장 Area(정렬) + misc 최후미. seriate는 불필요(정적 미니맵 — 안정 정렬로 충분).
    const areaSet = new Set<string>();
    for (const t of taskMap.values()) areaSet.add(t.areaName);
    const realAreas = [...areaSet].filter((a) => a !== MISC_AREA_NAME).sort();
    const hasMisc = areaSet.has(MISC_AREA_NAME);
    const areaOrder = hasMisc ? [...realAreas, MISC_AREA_NAME] : realAreas;
    const { areas, tasks } = buildSectors(areaOrder, taskMap);

    // 그래프 좌표(±R_MAX) → 캔버스 픽셀. 여백 6px.
    const pad = 6;
    const scale = (SIZE / 2 - pad) / R_MAX;
    const cx = SIZE / 2;
    const cy = SIZE / 2;

    // ① 섹터 색 배경(옅은 부채꼴) — 내 Area hue.
    for (const [name, span] of areas) {
      const hue = areaHueByName.get(name) ?? "#6b7280";
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, (R_MAX - 10) * scale, span.start, span.start + span.span);
      ctx.closePath();
      ctx.fillStyle = hue;
      ctx.globalAlpha = 0.1;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // ② 코어 원(흡수 질량 표식) — 미세.
    ctx.beginPath();
    ctx.arc(cx, cy, R_CORE * scale, 0, Math.PI * 2);
    ctx.strokeStyle = "#2a3358";
    ctx.lineWidth = 1;
    ctx.stroke();

    // ③ 노드 점: 각도=소섹터 내 균등(제목순), 반지름=연도 스케일. 색=myAreaHue.
    const byTask = new Map<string, G2Node[]>();
    for (const n of papers) {
      const slug = taskOfNode.get(n.id) ?? "_misc";
      const arr = byTask.get(slug) ?? [];
      arr.push(n);
      byTask.set(slug, arr);
    }
    for (const [slug, list] of byTask) {
      const sec = tasks.get(slug);
      if (!sec) continue;
      list.sort((a, b) => a.title.localeCompare(b.title));
      list.forEach((n, i) => {
        const angle = sec.start + ((i + 0.5) / list.length) * sec.span;
        const r = n.t != null ? radial.radius(n.t) : R_MAX;
        const x = cx + Math.cos(angle) * r * scale;
        const y = cy + Math.sin(angle) * r * scale;
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, Math.PI * 2);
        ctx.fillStyle = n.myAreaHue;
        ctx.fill();
      });
    }
  }, [graph]);

  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.8rem 0.9rem",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>미니 특이점</div>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>{count > 0 ? `${count}편` : ""}</span>
      </div>
      {loadFailed ? (
        <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", padding: "1rem 0" }}>
          지도 데이터를 불러오지 못했습니다
        </div>
      ) : (
        <>
          <button
            onClick={() => router.push("/graph")}
            aria-label="지도 열기"
            style={{
              background: "transparent",
              border: "none",
              padding: 0,
              cursor: "pointer",
              alignSelf: "center",
            }}
          >
            <canvas
              ref={canvasRef}
              width={SIZE}
              height={SIZE}
              style={{ width: SIZE, height: SIZE, display: "block" }}
            />
          </button>
          <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center" }}>지도 열기 →</div>
        </>
      )}
    </section>
  );
}
