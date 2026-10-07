"use client";

// 엔티티 지도 범례 창(엔티티 지도 T8 · 스펙 §4) — 기존 /graph 컨트롤 창 자리·다크 토큰·btn 문법.
//   렌즈 · 배치 · 선 레이어(인용 / 이동|공저) · 껍질(저자) · 상위 접기(기관) · 문턱 · 연도 범위(히스토그램 + 두 손잡이) ·
//   앵커 색(읽기 전용 — 순서·내리기는 논문 지도의 앵커 범례 몫) · 표시 N / 전체 M · 그 외 K · 정의·주의문 · 빈 상태 문구.
//   상태는 부모(entity-map-client)가 들고, 이 파일은 표시와 콜백만 한다. 정적 렌더 테스트 경계라서다(anchor-legend View와 같은 이유).
//   창·버튼 스타일은 panel-style.ts 한 벌을 graph3-client와 나눠 쓴다(감사 A78 — 전엔 사본이었다). 새 색은 없다.

import type React from "react";
import type { EntityMap, LayoutKind, Lens } from "@/entity-map/types";
import { HIST_H, MIN_PAPERS_MAX } from "@/entity-map/vocab";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { BTN, GROUP_DIVIDER, PANEL_INK, seg, toggle } from "./panel-style";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export const LENS_LABEL: Record<Lens, string> = { institution: "기관", author: "저자" };
export const LAYOUT_LABEL: Record<LayoutKind, string> = { time: "시간축", force: "관계" };
export const DOTTED_LABEL: Record<Lens, string> = { institution: "이동", author: "공저" };

const note: React.CSSProperties = { marginTop: 4, fontSize: FS_BADGE, lineHeight: 1.4, color: "var(--muted)" };
const dot: React.CSSProperties = { flex: "0 0 8px", width: 8, height: 8, borderRadius: "50%" };

export type EntityMapLegendProps = {
  lens: Lens; layout: LayoutKind; layers: { cite: boolean; dotted: boolean }; hull: boolean; collapse: boolean; minPapers: number;
  range: [number, number]; years: EntityMap["years"]; anchors: EntityMap["anchors"]; others: EntityMap["others"];
  shown: number; total: number;
  notice?: string | null; // 골격 정정 — 빈 상태(emptyState)·로딩·오류 문구
  onLens(l: Lens): void; onLayout(l: LayoutKind): void; onLayer(k: "cite" | "dotted", on: boolean): void; onHull(on: boolean): void;
  onCollapse(on: boolean): void; onMin(n: number): void; onRange(r: [number, number]): void; onOthers(): void;
  onRangeEnd(): void; // 손잡이를 놓을 때(pointerup·keyup)·"전체 연도". 부모는 포인터 드래그가 아닌 변경(버튼·키보드)에만 흐림 페이드를 건다(3차 판정)
};

export function EntityMapLegend(p: EntityMapLegendProps): React.JSX.Element {
  const { min, max, histogram } = p.years;
  const [lo, hi] = p.range;
  const full = lo <= min && hi >= max;
  const ys: number[] = [];
  for (let y = min; y <= max; y++) ys.push(y);
  const maxC = ys.reduce((acc, y) => Math.max(acc, histogram[y] ?? 0), 1);
  const hullOff = p.layout !== "force";
  return (
    <div style={{ fontSize: FS[0], color: PANEL_INK }}>
      {/* [1] 렌즈 · 배치 */}
      <div style={{ display: "flex", gap: 4 }}>
        {(["institution", "author"] as const).map((l) => (
          <button key={l} aria-pressed={p.lens === l} onClick={() => { if (l !== p.lens) p.onLens(l); }} style={seg(p.lens === l)}>
            {LENS_LABEL[l]}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
        {(["time", "force"] as const).map((l) => (
          <button key={l} aria-pressed={p.layout === l} onClick={() => { if (l !== p.layout) p.onLayout(l); }} style={seg(p.layout === l)}>
            {LAYOUT_LABEL[l]}
          </button>
        ))}
      </div>
      <div style={note}>
        {p.layout === "time"
          ? "가로 = 중앙값 연도 · 세로 = 앵커 극점(위에서 아래로 앵커 순)"
          : "위치의 중심은 중요도가 아닙니다 — 연결된 노드끼리 모일 뿐, 고립 노드는 바깥으로 밀립니다"}
      </div>

      <div style={GROUP_DIVIDER} />

      {/* [2] 선 레이어 · 껍질(저자) / 상위 접기(기관) · 문턱 */}
      <div style={{ display: "flex", gap: 4 }}>
        <button aria-pressed={p.layers.cite} onClick={() => p.onLayer("cite", !p.layers.cite)} style={toggle(p.layers.cite)}>
          인용
        </button>
        <button aria-pressed={p.layers.dotted} onClick={() => p.onLayer("dotted", !p.layers.dotted)} style={toggle(p.layers.dotted)}>
          {DOTTED_LABEL[p.lens]}
        </button>
      </div>
      <div style={note}>
        {`인용 흐름 = load 인용 편수 · 굵은 쪽이 인용한 쪽 · 점선 = ${p.lens === "institution" ? "저자 이동(굵은 쪽이 떠난 기관)" : "공저"}`}
      </div>
      {p.lens === "author" ? (
        <button
          aria-pressed={p.hull}
          onClick={() => p.onHull(!p.hull)}
          title={hullOff ? "관계 배치에서만 그립니다" : undefined}
          style={{ ...toggle(p.hull), width: "100%", marginTop: 4, opacity: hullOff ? 0.45 : 1 }}
        >
          {`껍질(현재 소속 기관) ${p.hull ? "켜짐" : "꺼짐"}`}
        </button>
      ) : (
        <button
          aria-pressed={p.collapse}
          onClick={() => p.onCollapse(!p.collapse)}
          style={{ ...toggle(p.collapse), width: "100%", marginTop: 4 }}
        >
          {`상위 기관 접기 ${p.collapse ? "켜짐" : "꺼짐"}`}
        </button>
      )}
      <label style={{ display: "block", marginTop: 6 }}>
        {`문턱 ${p.minPapers}편 이상`}
        <input
          type="range" min={1} max={MIN_PAPERS_MAX} value={p.minPapers}
          onChange={(e) => p.onMin(Number(e.target.value))}
          style={{ width: "100%" }}
        />
      </label>

      <div style={GROUP_DIVIDER} />

      {/* [3] 연도 범위 — 히스토그램(서재 전체 고정) + 양끝 손잡이 두 개. 위치는 안 바뀌고 흐림·크기·선만(E9). */}
      <div>{`연도 ${lo}–${hi}${full ? " · 전체" : ""}`}</div>
      <div aria-hidden={true} style={{ display: "flex", alignItems: "flex-end", gap: 1, height: HIST_H, marginTop: 2 }}>
        {ys.map((y) => {
          const c = histogram[y] ?? 0;
          const inR = y >= lo && y <= hi;
          return (
            <div
              key={y}
              title={`${y}년 ${c}편`}
              style={{
                flex: 1, height: Math.round((HIST_H * c) / maxC), minHeight: c > 0 ? 1 : 0,
                background: inR ? "var(--accent-teal)" : "var(--border)",
              }}
            />
          );
        })}
      </div>
      <input
        type="range" aria-label="시작 연도" min={min} max={max} value={lo}
        onChange={(e) => p.onRange([Math.min(Number(e.target.value), hi), hi])}
        onPointerUp={() => p.onRangeEnd()}
        onKeyUp={() => p.onRangeEnd()}
        style={{ width: "100%" }}
      />
      <input
        type="range" aria-label="끝 연도" min={min} max={max} value={hi}
        onChange={(e) => p.onRange([lo, Math.max(Number(e.target.value), lo)])}
        onPointerUp={() => p.onRangeEnd()}
        onKeyUp={() => p.onRangeEnd()}
        style={{ width: "100%" }}
      />
      {!full && (
        <button onClick={() => { p.onRange([min, max]); p.onRangeEnd(); }} style={{ ...BTN, width: "100%" }}>
          전체 연도
        </button>
      )}
      <div style={note}>범위 밖 노드는 흐려지고 크기·색·선은 범위 안 논문으로 다시 셉니다 — 위치는 그대로(전체 기간 배치)</div>

      <div style={GROUP_DIVIDER} />

      {/* [4] 앵커 색(anchor-legend 색 표 읽기 전용) + 잔여 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: FS_BADGE }}>
        {p.anchors.map((a) => (
          <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <span style={{ ...dot, background: a.hue }} />
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.name}>
              {a.name}
            </span>
          </div>
        ))}
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ ...dot, background: RESIDUAL_ANCHOR.hue }} />
          <span>{RESIDUAL_ANCHOR.name}</span>
        </div>
      </div>
      <div style={note}>채움 = 주 앵커 · 바깥 고리 = 앵커 비율</div>

      <div style={GROUP_DIVIDER} />

      {/* [5] 표시 N / 전체 M · 그 외 K · 빈 상태 */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: FS_BADGE }}>
        <span>{`표시 ${p.shown} / 전체 ${p.total}`}</span>
        <button
          onClick={p.onOthers}
          disabled={p.others.count === 0}
          style={{ ...BTN, padding: "2px 8px", fontSize: FS_BADGE, minHeight: 24 }}
        >
          {`그 외 ${p.others.count}`}
        </button>
      </div>
      {p.notice && (
        <div role="status" style={{ ...note, color: "var(--accent-gold)" }}>
          {p.notice}
        </div>
      )}
    </div>
  );
}
