"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceRadial, forceCollide, forceManyBody } from "d3-force-3d";
import type { Graph2, G2Node } from "@/graph/query2";
import {
  makeTimeToRadius, initialAngle, laneSectors, laneHue, R_MAX, convexHull,
  lineageChain, cohortSet, dimSet, fireLinkKind, LANE_HUE,
  routeCitationPath, taperWidths, projectToRing, tickLevels, type Pt,
} from "@/graph/view3";
import { LANES } from "@/graph/lanes";
import { nodeRadiusByCitations } from "@/graph/force-config";
import { LineageCard } from "./lineage-card";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

// 역할색: 조상 금(뿌리)·후손 청록(가지) — 분야 팔레트와 불겹침 유지(Multimodal은 #e07aa8로 재배정됨).
// 금은 이정표 제거(2026-07-13 동결)로 조상 전용이 됐다 — "금 = 영향의 과거 방향" 단일 의미.
const C = { bg: "#0b0e1a", ring: "rgba(90,102,144,0.14)", anc: "#ffd166", desc: "#4ececb" };
const CACHE_KEY = "g3:coords";
const LAST_VISIT_KEY = "g3:lastVisit";
const FIRE_MS = 700; // 4악장 안무 총 길이 (스펙 §7)

// 악장별 등장 임계 + 페이드 폭 (하드 컷 금지 — 임계 후 짧은 구간 선형 알파, 추가요구 4)
const T_ANC = 0.15, T_DESC = 0.35, T_COHORT = 0.65, FADE = 0.15;
// 임계 t에서 시작해 FADE 구간 선형으로 0→1
const gate = (phase: number, t: number) => Math.max(0, Math.min(1, (phase - t) / FADE));

// 세대(깊이) 감쇠 — 인덱스 = 세대-1. 가까운 영향은 선명, 먼 영향은 여운(밝기가 곧 거리).
// lineageChain maxDepth=4라 깊이 1~4. 인덱스 안전을 위해 소비부는 clamp(depth-1, 0, 3).
const GEN_DECAY = [1, 0.7, 0.45, 0.25] as const;
// 세대 시차 안무 — 세대 g의 창 = [시작 + (g-1)·STEP, +DUR]. 창들이 겹치며 번지는 캐스케이드.
const GEN_STEP = 0.06, GEN_DUR = 0.20;
// 깊이 인덱스 안전 헬퍼(깊이 4 초과·0 이하 방어) — GEN_DECAY 접근 단일 지점.
const genDecay = (depth: number) => GEN_DECAY[Math.max(0, Math.min(GEN_DECAY.length - 1, depth - 1))];

// 상시 잉크 = 하중 티어 인용의 라우팅된 나이테 경로(§3.1). 이 함수가 상시 잉크와 fire 참여 링크의
// 유일한 그리기 본체(linkCanvasObject) — 시각 언어를 하나로 묶는다. 명목은 그리지 않는다(§3.3 개정: 카드 뱃지 전용).
// s=인용자(신·바깥·큰 r), t=피인용(구·안·작은 r). routeCitationPath는 rs≥rt 전제라 방향 준수 필수.
const SEG = 6; // 테이퍼 표준 6분절(§3.2)

// P-1: 라우트 캐시 — 노드가 움직이면(드래그·시뮬 tick) 좌표 반올림 키가 바뀌어 자연 무효화된다.
const routeCache = new Map<string, Pt[]>();

// P-2: 테이퍼 배열 사전계산 — 매 프레임 Array 생성 제거.
// §3.2 — 기준폭 2.2, 등급당 +0.3, 말단 0.5. grade 1→2.5, 2→2.8, 3→3.1.
const WIDTHS_UNIFORM = Array<number>(SEG).fill(0.6); // 동월(무방향) 균일선용
const WIDTHS_BY_GRADE: [null, number[], number[], number[]] = [
  null,
  taperWidths(SEG, 2.5, 0.5), // grade 1 (2.2 + 0.3×1)
  taperWidths(SEG, 2.8, 0.5), // grade 2 (2.2 + 0.3×2)
  taperWidths(SEG, 3.1, 0.5), // grade 3 (2.2 + 0.3×3)
];

type PaintOpts = {
  grade: number;                 // 1~3 → 등급별 α(계약 ④)·굵기 미세 반영
  directed: boolean;             // false(동월) = 무테이퍼 균일 얇은 실선(계약 ⑤)
  role?: "anc" | "desc" | null;  // fire 역할색(계약 ⑦) — null이면 평상 잉크색
  progress?: number;             // draw-on 스윕 0~1 — 경로 앞(인용자)에서부터 노출(기존 gate 시멘틱 이식)
  dashPhase?: number | null;     // 흐름 대시 위상(하중 fire 전용) — null이면 대시 없음
  alphaOverride?: number | null; // §3.5 호버/드래그 승격: 평상 잉크 α를 명시값(0.8)으로 대체. null=계약 ④ 등급 α 그대로.
  alphaScale?: number;           // §4 세대 감쇠: 최종 globalAlpha에 곱하는 배율(역할·평상 양쪽 안전, 기본 1).
};
// 등급별 상시 α(계약 ④): grade1 0.22 / 2 0.28 / 3 0.34. 저α 다수 중첩이 곧 밀도 발광(계약 ⑥ — 별도 코드 없음).
const GRADE_ALPHA = [0, 0.22, 0.28, 0.34] as const;
function paintCitationPath(
  ctx: CanvasRenderingContext2D,
  s: Pt, t: Pt, globalScale: number, o: PaintOpts,
) {
  // P-1: 캐시 키 — 0.5 그래프 단위 라운딩(키 전용; 경로 계산은 원좌표 s,t 사용해 시각 무변화).
  const rx = Math.round(s.x * 2) / 2, ry = Math.round(s.y * 2) / 2;
  const rtx = Math.round(t.x * 2) / 2, rty = Math.round(t.y * 2) / 2;
  const cacheKey = `${rx}|${ry}|${rtx}|${rty}`;
  let pts = routeCache.get(cacheKey);
  if (!pts) {
    pts = routeCitationPath(s, t); // 계약 ②: 시간 존중 라우팅 — 원좌표로 계산
    // 시뮬 진행 중 키가 매 tick 바뀌며 쌓이므로 주기적으로 전체 비움(단순·안전, LRU 불요).
    if (routeCache.size > 2000) routeCache.clear();
    routeCache.set(cacheKey, pts);
  }
  // draw-on: 경로를 자르지 않고 앞에서부터 노출 구간을 넓힌다(재계산 없음, 기존 투명도 스윕 대체 = 정밀 진행은 Task 16).
  const upto = o.progress == null ? pts.length : Math.max(2, Math.ceil(pts.length * o.progress));
  // P-3: load는 grade≥1 보장(tier.ts decideTier) — 인덱스 항상 1~3, ?? 0.22 도달 불가이므로 제거.
  const clampedGrade = Math.max(1, Math.min(3, o.grade)) as 1 | 2 | 3;
  const alphaBase = GRADE_ALPHA[clampedGrade];
  const color = o.role ? (o.role === "anc" ? C.anc : C.desc) : "rgba(235,225,200,1)";
  // 계약 ③·⑤: 방향 있는 하중은 6분절 테이퍼(§3.2 사전계산), 동월은 균일 얇은 실선.
  // P-2: 사전계산 상수 참조 — 매 프레임 Array 생성 제거.
  const widths = !o.directed ? WIDTHS_UNIFORM : WIDTHS_BY_GRADE[clampedGrade];
  ctx.save();
  ctx.lineJoin = "round"; // 라우팅 폴리라인 모서리 부드럽게(view3 주석 계약)
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  // §3.5: 호버/드래그 승격 시 alphaOverride(0.8)가 평상 잉크 α를 대체. fire 참여선(role)은 항상 역할색 승격이 우선 — 승격 오버라이드는 role 없는 평상 잉크에만 전달됨(호출부에서 fire가 아닐 때만 넘김).
  ctx.globalAlpha = (o.role ? Math.min(1, alphaBase + 0.45) : (o.alphaOverride ?? alphaBase)) * (o.alphaScale ?? 1);
  if (o.dashPhase != null) { // 계약 ⑦: fire 시 흐름 대시 위상을 같은 경로에 얹는다(별도 직선 없음)
    ctx.setLineDash([6 / globalScale, 6 / globalScale]);
    ctx.lineDashOffset = o.dashPhase / globalScale;
  }
  // 테이퍼: 노출 구간(upto)을 SEG개로 나눠 구간별 lineWidth — 표준 6분절 기법(§3.2)
  const per = Math.max(1, Math.floor(upto / SEG));
  for (let sI = 0; sI < SEG; sI++) {
    const from = sI * per;
    const to = sI === SEG - 1 ? upto - 1 : Math.min(upto - 1, (sI + 1) * per);
    if (to <= from) break;
    ctx.lineWidth = widths[sI] / globalScale; // globalScale 정규화 — 줌 확대 시 화면상 두께 일정
    ctx.beginPath();
    ctx.moveTo(pts[from].x, pts[from].y);
    for (let i = from + 1; i <= to; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

export default function Graph3Client({ graph, initialFocusId }: { graph: Graph2; initialFocusId?: string }) {
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);
  const [selected, setSelected] = useState<G2Node | null>(null);
  // 클릭 안무 진행도(0→1). 캔버스 콜백에서만 읽히므로 state가 아닌 ref — 60fps setFirePhase 리렌더 제거.
  // 애니메이션 중 리페인트는 autoPauseRedraw={false}가 보장(선택 열림+비reduced일 때).
  const firePhaseRef = useRef(1);
  // 호버 0악장(§3.5): state — 리렌더→캔버스 접근자 갱신→리페인트 체인(호버는 저빈도라 리렌더 허용).
  const [hoverId, setHoverId] = useState<string | null>(null);
  // 드래그 중 노드 id(§5): 매 드래그 이벤트마다 프레임이 도므로 ref로 충분(리렌더 불요) — 시대 띠·연도 태그·엣지 승격 피드백에 소비.
  const dragIdRef = useRef<string | null>(null);
  // §3.4 외부 진입 점화 가드: 최초 1회만 점화 — 이후 사용자 조작(클릭·선택 변경)을 방해하지 않는다.
  const focusFiredRef = useRef(false);

  // 전역 도구 상태
  const [query, setQuery] = useState("");
  const [depth, setDepth] = useState(2);
  const [yearRange, setYearRange] = useState<[number, number] | null>(null); // 연대 브러시(선택 시 밴드 선명)
  const [laneFilter, setLaneFilter] = useState<string | null>(null); // 범례 필터(단일 분야 토글)

  // reduced-motion: 안무·흐름 대시 전체 스킵 판단에 재사용 (렌더의 autoPauseRedraw에도 필요해 상태로)
  const [reducedMotion] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );

  // 성장 칩·신생 글로우: 읽기=초기화자 / 쓰기=useEffect 1회 (strict mode 이중 호출 안전 — C-2 검증 패턴)
  const [lastVisit] = useState<number>(() =>
    typeof window === "undefined" ? 0 : Number(localStorage.getItem(LAST_VISIT_KEY) ?? 0),
  );
  useEffect(() => {
    localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
  }, []);
  const growth = useMemo(() => {
    if (lastVisit === 0) return null;
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.createdAtMs > lastVisit).length;
    return papers > 0 ? { papers } : null;
  }, [graph, lastVisit]);

  // 코퍼스 확장 시 눈금이 함께 자란다(구 하드코드 — D-1 백로그 해소).
  // counts 집계와 함께 min/max 연도를 산출해 눈금 블록이 하드코드 없이 코퍼스에서 파생한다.
  const [timeToRadius, corpusYearRange] = useMemo((): [ReturnType<typeof makeTimeToRadius>, [number, number]] => {
    const counts = new Map<number, number>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.t == null) continue;
      const y = Math.floor(n.t);
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    const years = [...counts.keys()];
    const minYear = years.length > 0 ? Math.min(...years) : 2013;
    // 상한 = 최대 데이터연도 + 1: makeTimeToRadius가 maxY+1을 프런티어(R_MAX)로 삼으므로,
    // +1이어야 최외곽 링·자오선이 프런티어에 도달한다(구 2027=2026+1과 동형, 리뷰 Important).
    const maxYear = years.length > 0 ? Math.max(...years) + 1 : 2027;
    return [makeTimeToRadius(counts), [minYear, maxYear]];
  }, [graph]);

  // 각도 등면적 배분(§5): 분야별 논문 수를 집계해 섹터(start·span)를 1회 계산 — 반지름의 등면적과 같은 언어.
  // LANES를 순서 원천으로 유지(색·좌표 안정성). 씨앗 배치 useEffect가 initialAngle에 이 섹터를 넘긴다.
  const sectors = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper") continue;
      counts.set(n.lane, (counts.get(n.lane) ?? 0) + 1);
    }
    return laneSectors(counts, LANES as unknown as string[]);
  }, [graph]);

  const fire = useMemo(() => {
    if (!selected) return null;
    // 점화 사슬은 하중(load) 인용만 탄다 — 명목(nominal)은 계승 인용의 연쇄라 사슬을 태우면
    // 실질 영향 관계가 아닌 먼 노드까지 과점화된다. 명목은 계보 카드의 "명목" 뱃지로만 노출
    // (사용자 결정 2026-07-14, §3.3 개정 — 구 명목 직계 헤어라인도 함께 폐지).
    const loadLinks = graph.links.filter((l) => l.type === "cites" && l.tier === "load");
    // 세대별 배열을 flat하지 않고 깊이 맵으로 — 1세대와 4세대가 다른 밝기·도착 시점을 갖게 하는 근거(§4).
    // level i(0-base)의 id → 깊이 i+1. anc/desc Set은 맵 키에서 파생해 기존 소비자(all·eraOf·fireLinkKind) 시멘틱 불변.
    const toDepth = (levels: string[][]) => {
      const m = new Map<string, number>();
      levels.forEach((lvl, i) => { for (const id of lvl) m.set(id, i + 1); });
      return m;
    };
    const ancDepth = toDepth(lineageChain(selected.id, loadLinks, "ancestors", 4));
    const descDepth = toDepth(lineageChain(selected.id, loadLinks, "descendants", 4));
    const anc = new Set(ancDepth.keys());
    const desc = new Set(descDepth.keys());
    const cohort = cohortSet(selected.id, graph.nodes);
    const all = new Set<string>([selected.id, ...anc, ...desc]);
    // 활성 시대(§5): 잉크가 도착하는 링들 — 회랑 발광 밴드+연도 태그의 근거(Step 1).
    // nodeById는 fire 스코프 전용 지역 맵(onRenderFramePre의 동명 맵과 별개) — t로 도착 링(연) 집계.
    const nodeByIdFire = new Map(graph.nodes.map((n) => [n.id, n]));
    const eraOf = (ids: Set<string>) => {
      const eras = new Map<number, number>(); // 연도 → 도착 수
      for (const id of ids) {
        const n = nodeByIdFire.get(id);
        if (n?.t != null) { const y = Math.floor(n.t); eras.set(y, (eras.get(y) ?? 0) + 1); }
      }
      return eras;
    };
    return { anc, desc, ancDepth, descDepth, cohort, all, self: selected.id, ancEras: eraOf(anc), descEras: eraOf(desc) };
  }, [selected, graph]);

  // 클릭 안무 진행도: 700ms 동안 phase 증가(ref만 갱신, 리렌더 없음). autoPauseRedraw={false}가
  // 매 프레임 캔버스 자체 리페인트를 구동하므로 ref 값이 콜백에 반영된다.
  // reduced-motion이면 rAF 없이 즉시 최종 상태(1)로 유지 — 순차·흐름 없이 최종 컷(현행 의미 보존).
  useEffect(() => {
    if (!selected) return;
    if (reducedMotion) { firePhaseRef.current = 1; return; }
    firePhaseRef.current = 0;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / FIRE_MS);
      firePhaseRef.current = p;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [selected?.id, reducedMotion]);

  // §3.4 외부 진입 점화: /graph?focus=<id>로 진입 시 해당 노드를 선택(setSelected)하고 화면 중앙에 위치시킨다.
  // 타이밍 전략: 시뮬레이션 수렴 전엔 노드 x/y가 미확정이므로 즉시 centerAt이 불가하다.
  // → fgReady 후 최대 2초 폴링(200ms 간격 × 10회): 노드 좌표가 잡히는 순간 점화 후 루프 종료.
  // 좌표 미확정 기간에도 setSelected를 먼저 호출해 계보 카드는 즉시 표시 — centerAt만 좌표 대기.
  // fgRef.current.centerAt(x, y, 800)·zoom(1.5, 800): 기존 씨앗 배치 useEffect의 800ms 관례 재사용.
  // 1회 가드(focusFiredRef): 마운트 후 단 1회 — 이후 사용자 조작(노드 클릭·드래그·재정렬)을 방해하지 않는다.
  useEffect(() => {
    if (!fgReady || !initialFocusId || focusFiredRef.current) return;
    const node = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((n) => n.id === initialFocusId);
    if (!node) return; // 잘못된 id — 조용히 무시
    focusFiredRef.current = true; // 가드 선점: 이후 재렌더에서 중복 점화 방지
    setSelected(node); // 계보 카드 즉시 표시(좌표 대기 없이)
    // 좌표 대기 폴: 시뮬 수렴 후 node.x/y가 채워지면 centerAt 실행
    let attempts = 0;
    const maxAttempts = 10; // 200ms × 10 = 최대 2s
    const poll = setInterval(() => {
      attempts++;
      if (node.x != null && node.y != null) {
        clearInterval(poll);
        fgRef.current?.centerAt(node.x, node.y, 800);
        fgRef.current?.zoom(1.5, 800);
      } else if (attempts >= maxAttempts) {
        clearInterval(poll); // 2s 초과 — 조용히 포기(centerAt 없이 카드만 표시된 상태)
      }
    }, 200);
    return () => clearInterval(poll);
  }, [fgReady, initialFocusId, graph]);

  // 검색 시드 → k-홉 선명 집합 (C-2 그대로)
  const seeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      graph.nodes
        .filter((n) => n.title.toLowerCase().includes(q) || n.alias.toLowerCase().includes(q) || (n.org ?? "").toLowerCase() === q)
        .map((n) => n.id),
    );
  }, [graph, query]);
  const searchVisible = useMemo(() => dimSet(graph.nodes, graph.links, seeds, depth), [graph, seeds, depth]);
  const yearVisible = useMemo(() => {
    if (!yearRange) return null;
    const [lo, hi] = yearRange;
    return new Set(graph.nodes.filter((n) => n.t != null && n.t >= lo && n.t <= hi + 1).map((n) => n.id));
  }, [graph, yearRange]);
  const laneVisible = useMemo(() => {
    if (!laneFilter) return null;
    return new Set(graph.nodes.filter((n) => n.lane === laneFilter).map((n) => n.id));
  }, [graph, laneFilter]);
  // 도구 디밍 합성: 활성 도구들의 교집합이 선명(추가요구 7). 선택(fire) 활성 시 fire 디밍 우선 → 도구 무시.
  const toolVisible = useMemo(() => {
    const active = [searchVisible, yearVisible, laneVisible].filter((s): s is Set<string> => s !== null);
    if (active.length === 0) return null;
    let out = active[0];
    for (let i = 1; i < active.length; i++) out = new Set([...out].filter((id) => active[i].has(id)));
    return out;
  }, [searchVisible, yearVisible, laneVisible]);

  const cachedCoords = useMemo<Record<string, { x: number; y: number }>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}"); } catch { return {}; }
  }, []);

  const renderData = useMemo(
    () => ({
      nodes: graph.nodes.filter((n) => n.kind !== "concept"),
      // 상시 잉크 = 하중 티어만 (§3.3). 명목은 지도에 안 그린다 — 계보 카드 "명목" 뱃지로만(§3.3 개정 2026-07-14).
      links: graph.links.filter((l) => l.type === "cites" && l.tier === "load").map((l) => ({ ...l })),
    }),
    [graph],
  );

  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number; fx?: number; fy?: number })[]) {
      const cached = cachedCoords[n.id];
      if (cached) {
        // 캐시된(기존) 노드는 고정 — 재방문 시 같은 자리(§8 멘탈맵 안정). 재정렬 액션이 캐시를 지우면 해제된다.
        n.x = cached.x; n.y = cached.y; n.fx = cached.x; n.fy = cached.y;
      } else if (n.kind === "paper" && n.t != null) {
        // 신규 노드만 자유 — 프런티어에서 안착(§7). 초기 위치만 지정.
        const r = timeToRadius(n.t) ?? R_MAX;
        const a = initialAngle(n.lane, n.id, sectors);
        n.x = Math.cos(a) * r; n.y = Math.sin(a) * r;
      }
    }
    fg.d3Force("charge", forceManyBody().strength(-30));
    fg.d3Force("center", null);
    fg.d3Force("radial", forceRadial((n: G2Node) => timeToRadius(n.t) ?? R_MAX, 0, 0).strength((n: G2Node) => (n.t != null ? 0.9 : 0.02)));
    fg.d3Force("collide", forceCollide((n: G2Node) => nodeRadiusByCitations(n.citationCount, n.degree) + 3));
    fg.d3ReheatSimulation?.();
  }, [graph, fgReady, timeToRadius, sectors, cachedCoords]);

  // 재정렬: 좌표 캐시 폐기 후 force 재수렴 — 핀 고정 해제(fx/fy null)해야 실제로 다시 흐른다(추가요구 §6 도구).
  const reheat = () => {
    try { localStorage.removeItem(CACHE_KEY); } catch {}
    for (const n of graph.nodes as (G2Node & { fx?: number | null; fy?: number | null })[]) { n.fx = null; n.fy = null; }
    fgRef.current?.d3ReheatSimulation?.();
  };

  const nodeDim = (id: string) => !fire && toolVisible !== null && !toolVisible.has(id);

  const btn = { background: "#12193a", color: "#cbd2ea", border: "1px solid #2a3358", borderRadius: 6, padding: "6px 10px", fontSize: 12, cursor: "pointer", minHeight: 32 };

  return (
    <div style={{ flex: 1, position: "relative" }}>
      {/* 전역 도구 — 터치 타깃 40px+ (스펙 §10) */}
      <div
        style={{
          position: "absolute", zIndex: 2, top: 8, left: 8,
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: 10, borderRadius: 8,
          fontSize: 13, lineHeight: 1.8, width: 260, maxWidth: "calc(100vw - 32px)", border: "1px solid #1e2540",
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="검색: 제목·개념·org"
          style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 6, border: "1px solid #2a3358", background: "#0e1326", color: "#e6ebff", minHeight: 40 }}
        />
        <label style={{ display: "block" }}>
          연결 깊이 {depth}
          <input type="range" min={1} max={3} value={depth} onChange={(e) => setDepth(Number(e.target.value))} style={{ width: "100%" }} />
        </label>
        <label style={{ display: "block" }}>
          연대 브러시 {yearRange ? `${yearRange[0]}–${yearRange[1]}` : "(전체)"}
          <input
            type="range" min={corpusYearRange[0]} max={corpusYearRange[1]} value={yearRange ? yearRange[0] : corpusYearRange[0]}
            onChange={(e) => {
              const lo = Number(e.target.value);
              const hi = yearRange ? Math.max(yearRange[1], lo) : corpusYearRange[1];
              setYearRange(lo <= corpusYearRange[0] && hi >= corpusYearRange[1] ? null : [lo, hi]);
            }}
            style={{ width: "100%" }}
          />
          <input
            type="range" min={corpusYearRange[0]} max={corpusYearRange[1]} value={yearRange ? yearRange[1] : corpusYearRange[1]}
            onChange={(e) => {
              const hi = Number(e.target.value);
              const lo = yearRange ? Math.min(yearRange[0], hi) : corpusYearRange[0];
              setYearRange(lo <= corpusYearRange[0] && hi >= corpusYearRange[1] ? null : [lo, hi]);
            }}
            style={{ width: "100%" }}
          />
        </label>
        {/* 범례 = 필터: 분야 hue 칩 상시. 클릭 시 그 분야만 선명(재클릭 해제) — 스펙 §6 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, margin: "4px 0" }}>
          {LANES.map((lane) => (
            <button
              key={lane}
              onClick={() => setLaneFilter((cur) => (cur === lane ? null : lane))}
              style={{
                display: "flex", alignItems: "center", gap: 4, fontSize: 11, cursor: "pointer",
                background: laneFilter === lane ? "#1e2a52" : "transparent",
                border: `1px solid ${laneFilter === lane ? LANE_HUE[lane] : "#2a3358"}`,
                borderRadius: 12, padding: "3px 8px", color: "#cbd2ea", minHeight: 26,
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: LANE_HUE[lane] }} />
              {lane}
            </button>
          ))}
        </div>
        <button onClick={reheat} style={{ ...btn, width: "100%", marginTop: 4 }}>재정렬 (좌표 재수렴)</button>
        {growth && (
          <div style={{ marginTop: 6, color: "#e8ecf8", fontSize: 12 }}>지난 방문 이후 +논문 {growth.papers}</div>
        )}
        <div style={{ marginTop: 6, fontSize: 11, color: "#7683ab" }}>클릭 = 계보 점화 · <span style={{ color: C.anc }}>조상</span>/<span style={{ color: C.desc }}>후손</span></div>
      </div>

      <ForceGraph2D
        ref={(el: any) => { fgRef.current = el; if (el) setFgReady(true); }}
        graphData={renderData}
        backgroundColor={C.bg}
        // 카드 열림 + 모션 허용 시에만 상시 리페인트(안무·흐름 대시 구동). 닫히거나 reduced-motion이면
        // 오토포즈 복귀 — 정보 없는 상시 모션 금지(스펙 §7).
        autoPauseRedraw={!selected || reducedMotion}
        onEngineStop={() => {
          const coords: Record<string, { x: number; y: number }> = {};
          for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
            if (n.x != null && n.y != null) coords[n.id] = { x: n.x, y: n.y };
          }
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(coords)); } catch {}
        }}
        nodeLabel={(n: G2Node) => `${n.title} — ${n.lane} · 연결 ${n.degree}${n.citationCount != null ? ` · 인용 ${n.citationCount.toLocaleString()}` : ""}${n.influentialCitationCount ? ` · 영향력 ${n.influentialCitationCount.toLocaleString()}` : ""}`}
        onRenderFramePre={(ctx: CanvasRenderingContext2D, globalScale: number) => {
          ctx.globalAlpha = 1; // 이전 프레임 상태 방어적 리셋
          const levels = tickLevels(globalScale);
          // ① 지브라: 짝수 연 대역 1.2% 명도 채움 — 링 폭=그 해 논문 수가 면으로 읽힌다
          // 짝수 시작: minYear 홀짝과 무관하게 "짝수 연도 대역"을 유지한다.
          const [minYear, maxYear] = corpusYearRange;
          for (let y = minYear - (minYear % 2); y <= maxYear; y += 2) {
            const r0 = timeToRadius(y), r1 = timeToRadius(y + 1);
            if (r0 == null || r1 == null) continue;
            ctx.beginPath();
            ctx.arc(0, 0, r1, 0, 2 * Math.PI);
            ctx.arc(0, 0, r0, 0, 2 * Math.PI, true);
            ctx.fillStyle = "rgba(255,255,255,0.012)";
            ctx.fill();
          }
          // ② 위계 링: 5년 굵게 · 연 옅게 · 분기(확대 시)
          for (let y = minYear; y <= maxYear; y++) {
            const r = timeToRadius(y);
            if (r == null) continue;
            const isFive = y % 5 === 0;
            if (!isFive && !levels.yearly) continue;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, 2 * Math.PI);
            ctx.strokeStyle = isFive ? "rgba(120,132,175,0.30)" : C.ring;
            ctx.lineWidth = (isFive ? 1.8 : 1) / globalScale;
            ctx.stroke();
            if (levels.quarterly) {
              for (const q of [0.25, 0.5, 0.75]) {
                const rq = timeToRadius(y + q);
                if (rq == null) continue;
                ctx.beginPath();
                ctx.arc(0, 0, rq, 0, 2 * Math.PI);
                ctx.strokeStyle = "rgba(90,102,144,0.07)";
                ctx.lineWidth = 0.6 / globalScale;
                ctx.stroke();
              }
            }
          }
          // ③ 눈금 자오선(12시): 가는 안내선 + 연도 숫자 — 어느 줌에서든 "이 링=몇 년" 즉독
          ctx.beginPath();
          ctx.moveTo(0, -(timeToRadius(minYear) ?? 0));
          ctx.lineTo(0, -(timeToRadius(maxYear) ?? 0));
          ctx.strokeStyle = "rgba(120,132,175,0.10)";
          ctx.lineWidth = 0.8 / globalScale;
          ctx.stroke();
          ctx.font = `${Math.max(9, 10 / globalScale)}px sans-serif`;
          ctx.textAlign = "left";
          ctx.textBaseline = "bottom"; // 링 위 라벨 = bottom. 미설정 시 이전 draw 상태 상속으로 프레임 간 비결정(시대 띠 태그와 동일 규칙).
          ctx.fillStyle = "rgba(140,152,190,0.55)";
          for (let y = minYear; y <= maxYear; y++) {
            if (!(y % 5 === 0 || levels.yearly)) continue;
            const r = timeToRadius(y);
            if (r != null) ctx.fillText(String(y), 3 / globalScale, -r - 2 / globalScale);
          }
          // 개념 버블: 각 승격 개념의 소속 논문 좌표 볼록 껍질 (스펙 §3 — 저투명·라운딩·라벨)
          const conceptMembers = new Map<string, { x: number; y: number }[]>();
          const conceptTitle = new Map<string, string>();
          for (const n of graph.nodes) if (n.kind === "concept") conceptTitle.set(n.id, n.title);
          const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
          for (const l of graph.links) {
            if (l.type !== "concept") continue;
            const paper = nodeById.get(l.source) as (G2Node & { x?: number; y?: number }) | undefined;
            if (!paper || paper.x == null || paper.y == null) continue;
            const arr = conceptMembers.get(l.target) ?? [];
            arr.push({ x: paper.x, y: paper.y });
            conceptMembers.set(l.target, arr);
          }
          for (const [conceptId, pts] of conceptMembers) {
            if (pts.length < 3) continue;
            const hull = convexHull(pts);
            ctx.beginPath();
            hull.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.closePath();
            ctx.fillStyle = "rgba(150,160,190,0.06)"; // 거의 무채색 저투명 — 색 혼탁 방지(§8)
            ctx.fill();
            // 라벨: 헐 정점 평균(중심 근사)에 저채도, 보통 줌부터
            if (globalScale > 0.8) {
              const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
              const cy = hull.reduce((s, p) => s + p.y, 0) / hull.length;
              ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
              ctx.fillStyle = "rgba(174,185,222,0.5)";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(conceptTitle.get(conceptId) ?? "", cx, cy);
            }
          }
          // 시대 띠 통일 문법(§5, Step 2): 조상 금·후손 청록 잉크가 도착한 링에 옅은 밴드 + 연도 태그.
          // 코호트(동시대)는 같은 문법의 흰 특수형 — pulse-once(4악장), 흐름 없음. 세 변주가 한 함수를 공유한다.
          // 선폭·태그는 globalScale로 정규화 — 줌 확대 시 화면상 두께·글자 일정(Task 13 이월).
          const drawEraBand = (year: number, color: string, g: number, label = true) => {
            const r = timeToRadius(year + 0.5); // 연 중앙 링
            if (r == null || g <= 0) return;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, 2 * Math.PI);
            ctx.strokeStyle = color;
            ctx.globalAlpha = 0.06 * g;
            ctx.lineWidth = 12 / globalScale;
            ctx.stroke();
            if (label) {
              ctx.globalAlpha = 0.75 * g;
              ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "bottom"; // 링 위 태그 = bottom 정렬. 미설정 시 직전 draw 상태를 상속해 프레임 간 비결정(리뷰 Minor).
              ctx.fillStyle = color;
              ctx.fillText(String(year), 0, -r - 4 / globalScale); // 12시 자오선 위 태그(§5 눈금과 정렬)
            }
            ctx.globalAlpha = 1;
          };
          if (fire) {
            // 같은 연도가 anc/desc 양쪽이면 두 색이 저α(0.06)로 겹쳐 자연 혼합 — 의도된 동작(별도 처리 없음).
            for (const [y] of fire.ancEras) drawEraBand(y, C.anc, gate(firePhaseRef.current, T_ANC));
            for (const [y] of fire.descEras) drawEraBand(y, C.desc, gate(firePhaseRef.current, T_DESC));
            // 코호트 = 전둘레 흰 특수형(구 밴드 대체) + 연도 태그. 시각 파라미터 변경: α 0.18→0.06, 폭 10→12/scale, 태그 신설.
            if (selected?.t != null) drawEraBand(Math.floor(selected.t), "#ffffff", gate(firePhaseRef.current, T_COHORT));
          }
          // (구 명목 직계 헤어라인 오버레이는 §3.3 개정으로 폐지 — 명목은 점화에 참여하지 않고 계보 카드 뱃지로만 노출)
          // §5 드래그 시각 피드백: 잡은 노드의 시대 띠(전체 링, 반지름 r±6/scale 흰 α0.10)+연도 태그.
          // "반지름은 성역" — onNodeDrag가 projectToRing으로 각도만 슬라이드시키므로, 이 띠가 "네 노드는 이 연도 링 위에서만 움직인다"를 시각화한다.
          // t null(무날짜) 노드는 링이 없어 띠·태그 생략(자유 드래그 — 기존 동작 보존).
          {
            const dragId = dragIdRef.current;
            if (dragId != null) {
              const d = nodeById.get(dragId) as (G2Node & { x?: number; y?: number }) | undefined;
              if (d && d.t != null) {
                const rd = timeToRadius(d.t);
                if (rd != null) {
                  const w = 6 / globalScale; // 화면상 폭 일정(줌 정규화, 기존 관례)
                  ctx.beginPath();
                  ctx.arc(0, 0, rd, 0, 2 * Math.PI);
                  ctx.strokeStyle = "rgba(255,255,255,0.10)";
                  ctx.lineWidth = w * 2; // r±6/scale = 총 폭 12/scale 띠
                  ctx.stroke();
                  // 연도 태그: 드래그 노드 위쪽 오프셋에 기존 lit 라벨 시각 관례(sans-serif, /globalScale 스케일).
                  if (d.x != null && d.y != null) {
                    const rr = nodeRadiusByCitations(d.citationCount, d.degree);
                    ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
                    ctx.fillStyle = "rgba(235,240,255,0.9)";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "bottom";
                    ctx.globalAlpha = 1;
                    ctx.fillText(String(Math.floor(d.t)), d.x, d.y - rr - 4 / globalScale);
                  }
                }
              }
            }
          }
          ctx.globalAlpha = 1;
        }}
        // 상시화(§3.1): renderData가 하중 cites뿐이라 링크를 무조건 커스텀 렌더(계약 ① — 상시 잉크 = tier==="load").
        // linkColor·linkWidth prop은 삭제됨(paintCitationPath가 색·테이퍼를 전담).
        linkCanvasObjectMode={() => "replace"}
        linkCanvasObject={(l: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const src = l.source, tgt = l.target;
          if (!src || !tgt || src.x == null || src.y == null || tgt.x == null || tgt.y == null) return;
          // 방향: query2가 directed cites를 source=인용자(신·바깥·큰 r)→target=피인용(구·안)으로 정렬.
          // s에 소스 좌표를 넣어야 routeCitationPath(rs≥rt)·테이퍼("인용자 굵게")가 옳다(계약 ②③).
          const s: Pt = { x: src.x, y: src.y };
          const t: Pt = { x: tgt.x, y: tgt.y };
          const grade = l.grade ?? 1;
          const directed = l.directed !== false; // 동월(directed:false)은 균일 얇은 실선(계약 ⑤)
          // fire 참여 링크: 역할색·흐름 대시 위상·악장 게이트 progress를 같은 경로에 얹는다(계약 ⑦ — 별도 직선 금지).
          const kind = fire ? fireLinkKind(src.id, tgt.id, fire.anc, fire.desc, fire.self) : null;
          if (fire && kind) {
            // §4 세대 시차 캐스케이드(Step 3): 링크 세대 = 두 끝점 깊이의 max(선택 노드 자신은 깊이 0).
            // 세대 g의 창 = [T + (g-1)·GEN_STEP, +GEN_DUR] — 겹치며 번지는 캐스케이드(구 [0.15,0.5]/[0.35,0.7] 고정창 대체).
            const depthMap = kind === "anc" ? fire.ancDepth : fire.descDepth;
            const gen = Math.max(depthMap.get(src.id) ?? 0, depthMap.get(tgt.id) ?? 0); // self=0이라 최소 1(다른 끝이 깊이≥1)
            const start = (kind === "anc" ? T_ANC : T_DESC) + (gen - 1) * GEN_STEP;
            const progress = reducedMotion ? 1 : Math.max(0, Math.min(1, (firePhaseRef.current - start) / GEN_DUR));
            // progress<=0 스텁 방지(컨트롤러 ①): paintCitationPath는 progress=0에도 upto=2 스텁을 그리므로,
            // 악장 창 이전엔 그리지 않고 return — 기존 `if (g<=0) return` 시멘틱을 progress 기준으로 유지.
            if (progress <= 0) return;
            // §4 세대 감쇠: 역할 α에 genDecay(세대) 곱 — 먼 세대 잉크가 여운으로 흐려진다(paintCitationPath alphaScale).
            const alphaScale = genDecay(gen);
            // 흐름 대시 위상: 조상 구심(offset −)·후손 원심(+). reduced-motion 시 null → 대시 없이 실선(플랜 명시, 구 offset=0 정지 대체).
            const flowPhase = (k: "anc" | "desc") =>
              reducedMotion ? null : (k === "anc" ? -1 : 1) * (((performance.now() / 1000) * 8) % 12); // 8u/s, 주기 12u(대시 6+공백 6)
            if (kind === "desc") {
              // 후손 경로는 시각 문법상 역방향(§4 3악장 "잉크가 흘러나간다"): s/t 스왑.
              // desc 링크 원본은 source=후손(신·바깥·큰 r)·target=선택(구·안·작은 r). 스왑하면 s=선택(안)·t=후손(밖)이라 rs<rt.
              // 이때 routeCitationPath는 선택 노드 각도로 방사 상승 후 후손 링에서 원호 — 최소 반지름이 선택 링(=피인용 링)이라
              // §3.1 불변식("경로가 피인용 링 안쪽 침범 금지")은 유지된다(view3의 rs≥rt 전제 주석과 모순처럼 보여도 안전).
              // 테이퍼도 선택 노드 쪽에서 굵게 시작 → "잉크가 선택에서 후손으로 흘러나간다" 문법의 의도.
              paintCitationPath(ctx, t, s, globalScale, { grade, directed, role: kind, progress, dashPhase: flowPhase(kind), alphaScale });
            } else {
              paintCitationPath(ctx, s, t, globalScale, { grade, directed, role: kind, progress, dashPhase: flowPhase(kind), alphaScale });
            }
            return;
          }
          // §3.5 호버/드래그 승격(fire가 아닐 때만): 링크 양 끝 중 하나가 hover 또는 drag 노드면 α를 0.8로.
          // fire 활성 시엔 위 분기에서 return하므로 여기 도달 안 함 → 플랜 명시 "fire가 아닐 때" 자동 충족.
          const dragId = dragIdRef.current;
          const promoted =
            (hoverId != null && (src.id === hoverId || tgt.id === hoverId)) ||
            (dragId != null && (src.id === dragId || tgt.id === dragId));
          // 평상 잉크: 역할색·대시 없음. fire 중 비참여 하중선도 상시 잉크로 유지(기존엔 기본 렌더로 관통 — dim 미적용 시멘틱 보존).
          paintCitationPath(ctx, s, t, globalScale, { grade, directed, role: null, dashPhase: null, alphaOverride: promoted ? 0.8 : null });
        }}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          // 개념 노드는 버블(볼록 껍질)로 표현 — 점으로 그리지 않음 (스펙 §3)
          if (n.kind === "concept") return;
          const x = n.x ?? 0, y = n.y ?? 0;
          let r = nodeRadiusByCitations(n.citationCount, n.degree);
          if (n.id === hoverId) r *= 1.06; // §9-E 호버 어포던스: 커서 밑 노드 미세 확대(커서 스타일 변경은 범위 밖)
          // 표본 30 상한 가짜 스케일 → 실제 영향력 인용 log(§2.1). influential 미수확(null)은 발광 0.
          const glow = Math.min(1, Math.log10(1 + (n.influentialCitationCount ?? 0)) / 4);
          const bright = Math.round(glow * 5) / 5;
          // 채움은 항상 분야색 — 점화 역할은 링이 말한다(채움 덮기 폐지: 점화 중에도 분야·수용 밝기 식별 유지)
          const drawHue = laneHue(n.lane);
          const natural = 0.55 + bright * 0.45; // 밝기 = reception (이중 인코딩, 스펙 §3)
          let alpha = natural;
          let ringColor: string | null = null; // 역할 링: 선택 흰·조상 금·후손 청록
          let ringAlpha = 0;
          let ringDecay = 1; // §4 세대 감쇠 배율(발광에도 곱) — 선택·코호트는 1
          let nodeDepth = 0; // §4 세대(선택=0, anc/desc는 깊이) — 라벨 깊이 제한에 소비
          if (nodeDim(n.id)) alpha = 0.12; // 도구 디밍(fire 아닐 때만)
          if (fire) {
            // 1악장: 비관련 먼저 디밍, 선택 노드 살짝 커짐. 2~4악장: 조상·후손·동시대 순차 등장.
            // §4 세대 시차: 각 노드의 링 점등을 자기 세대 창에 동기 — start_g = T + (깊이-1)·GEN_STEP.
            // 잉크(링크 progress)와 같은 시점에 켜져 "번지는" 서사. drawEraBand(집계)만 기존 T_ANC/T_DESC 게이트 유지.
            const isSelf = n.id === fire.self;
            const ad = fire.ancDepth.get(n.id) ?? 0;
            const dd = fire.descDepth.get(n.id) ?? 0;
            const gAnc = ad > 0 ? gate(firePhaseRef.current, T_ANC + (ad - 1) * GEN_STEP) : 0;
            const gDesc = dd > 0 ? gate(firePhaseRef.current, T_DESC + (dd - 1) * GEN_STEP) : 0;
            const gCohort = fire.cohort.has(n.id) && !fire.all.has(n.id) ? gate(firePhaseRef.current, T_COHORT) : 0;
            if (isSelf) { alpha = 1; ringColor = "#ffffff"; ringAlpha = 1; r *= 1 + 0.25 * firePhaseRef.current; }
            else if (gAnc > 0) { alpha = 0.08 + (natural - 0.08) * gAnc; ringColor = C.anc; ringAlpha = gAnc; ringDecay = genDecay(ad); nodeDepth = ad; }
            else if (gDesc > 0) { alpha = 0.08 + (natural - 0.08) * gDesc; ringColor = C.desc; ringAlpha = gDesc; ringDecay = genDecay(dd); nodeDepth = dd; }
            else if (gCohort > 0) alpha = 0.08 + (natural - 0.08) * gCohort; // 동시대: 링 없이 밝기 복귀만
            else alpha = 0.08; // 비관련
          }
          ctx.shadowBlur = bright > 0.25 ? 4 + bright * 10 : 0; // 수용 글로우 (비용 게이트 유지)
          ctx.shadowColor = drawHue;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = drawHue;
          ctx.fill();
          ctx.shadowBlur = 0;
          if (ringColor && ringAlpha > 0) {
            // 역할 링: 채움 바깥 얇은 띠 + 역할색 글로우 — 분야색을 덮지 않고 역할을 얹는다.
            // §4 세대 감쇠: α·발광에 genDecay(깊이) 곱 — 가까운 조상/후손이 선명, 먼 세대는 여운.
            ctx.globalAlpha = ringAlpha * ringDecay;
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 2.4 / globalScale;
            ctx.shadowBlur = 12 * ringAlpha * ringDecay;
            ctx.shadowColor = ringColor;
            ctx.beginPath();
            ctx.arc(x, y, r + 1.4 / globalScale, 0, 2 * Math.PI);
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
          ctx.globalAlpha = 1;
          // 라벨: 점화 멤버는 줌 LOD 면제(별칭·연도 — 파동이 닿으면 이름이 붙는다).
          // §4 라벨 밀도 제어: lit 라벨(LOD 면제·역할색)은 깊이 ≤2만 — 선택 노드(깊이 0)는 항상.
          // 깊이 ≥3 노드는 링만 여운으로 남고 라벨은 일반 LOD(고배율에서만)로 폴백해 원경 텍스트 과밀 방지.
          const lit = ringColor != null && ringAlpha > 0 && nodeDepth <= 2;
          if ((lit || globalScale > 2.2) && n.alias) {
            const year = n.t != null ? Math.floor(n.t) : null;
            ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.globalAlpha = lit ? ringAlpha * ringDecay : 1;
            ctx.fillStyle = lit ? (ringColor as string) : "#aeb9de";
            ctx.fillText(lit && year != null ? `${n.alias} · ${year}` : n.alias, x, y + r + 2);
            ctx.globalAlpha = 1;
          }
        }}
        nodePointerAreaPaint={(n: G2Node & { x?: number; y?: number }, color: string, ctx: CanvasRenderingContext2D) => {
          const r = Math.max(12, nodeRadiusByCitations(n.citationCount, n.degree));
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: G2Node) => setSelected(n)}
        onNodeHover={(n: G2Node | null) => setHoverId(n?.id ?? null)} // §3.5 호버 0악장 — 리렌더→접근자 갱신→리페인트
        onNodeDrag={(n: any) => {
          // 반지름은 성역(§5): 드래그를 노드의 시간 링 위 슬라이드로 투영 — 시간 인코딩(반지름=연도) 왜곡 방지.
          // projectToRing은 각도만 따라가게 하고 반지름은 timeToRadius(n.t)로 고정. t null(무날짜)은 링이 없어 자유 드래그(기존 동작).
          const r = n.t != null ? timeToRadius(n.t) : null;
          if (r != null) { const p = projectToRing(n.x, n.y, r); n.fx = p.x; n.fy = p.y; }
          dragIdRef.current = n.id;
        }}
        onNodeDragEnd={(n: any) => {
          dragIdRef.current = null;
          // 수동 배치 영속(§5): 저장·핀 좌표는 투영점 — n.x/n.y는 포인터 위치(링 밖)라 그대로 저장하면
          // 재방문 시 링 밖에 못박혀 반지름=연도 인코딩이 깨진다. 미핀 노드는 라이브러리가 end 직전
          // 핀을 풀므로 명시 재핀 필수. onEngineStop과 동일 키·병합 패턴(충돌 없음).
          const r = n.t != null ? timeToRadius(n.t) : null;
          const p = r != null ? projectToRing(n.x, n.y, r) : { x: n.x, y: n.y };
          n.fx = p.x; n.fy = p.y;
          try {
            const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}");
            cached[n.id] = { x: p.x, y: p.y };
            localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
          } catch {}
        }}
      />
      <LineageCard node={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
