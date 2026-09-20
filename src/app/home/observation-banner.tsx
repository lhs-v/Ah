/**
 * 관측 배너(스펙 §3.1 · 결정 H2 "배너는 **자리 예약**") — 서버 컴포넌트, 순수 props.
 *
 * 계승한 반성(RealtimeEventWorld 채널 대시보드 `paintStats`·`gridHTML`): 같은 크기 타일 넷은
 * 무엇이 중요한지 **아무 말도 하지 않는다**. 그래서 여기서는 지배 숫자 하나를 크게(§2 표 41px =
 * 본문의 3.2배), 나머지는 문장 ≤3줄로, 아래에 **한 양만 싣는** 활동 격자를 둔다.
 *
 * 이 컴포넌트는 값의 의미를 모른다 — big이 노트 수인지 인용 수인지 묻지 않는다. 그래서 지배 지표
 * 선정(§5 이월)이 끝났을 때 고칠 파일은 loadBannerData 하나다. 그것이 "자리만 적절히"의 구현이다.
 */
import { FS, GAP, GRID_CELL, GRID_CELL_GAP, GRID_CELL_RADIUS, BANNER_MAX_LINES } from "./home-scale";
import type { ArrivalGrid } from "./arrival-grid";

export type ObservationBannerProps = {
  big: { value: number; unit: string; label: string };
  lines: string[];
  grid: ArrivalGrid;
};

/** 명도 5단계 = 편수 0~4+(gridHTML 원칙). 0은 칸의 존재만 남기는 아주 옅은 바닥. */
const CELL_ALPHA = [0.06, 0.22, 0.4, 0.6, 0.82] as const;
const alphaOf = (n: number) => CELL_ALPHA[Math.min(n, CELL_ALPHA.length - 1)];

export default function ObservationBanner({ big, lines, grid }: ObservationBannerProps) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      {/* 지배 숫자 한 개 — 단위·라벨은 본문 크기로 붙어 "무엇의 수인가"만 말한다. */}
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner }}>
        <span style={{ fontSize: FS[4], fontWeight: 600, lineHeight: 1.05, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>
          {big.value}
        </span>
        <span style={{ fontSize: FS[0], color: "var(--muted)" }}>
          {big.unit} · {big.label}
        </span>
      </div>

      {/* 문장 ≤3줄(Hick) — 자르는 책임은 여기다. 로더가 실수로 다섯 줄을 줘도 화면은 셋만 말한다. */}
      {lines.slice(0, BANNER_MAX_LINES).map((line) => (
        <p key={line} style={{ margin: 0, fontSize: FS[0], color: "var(--muted)", letterSpacing: 0.2 }}>
          {line}
        </p>
      ))}

      {/* 활동 격자 — 세로 7일 × 가로 주. 한 양(도착 편수)은 명도로, 노트 유무는 점(테두리)으로. */}
      <div
        aria-hidden
        style={{
          display: "grid",
          gridAutoFlow: "column",
          gridTemplateRows: `repeat(7, ${GRID_CELL}px)`,
          gap: GRID_CELL_GAP,
          width: "max-content",
          maxWidth: "100%",
          overflow: "hidden",
        }}
      >
        {grid.cells.map((c) => (
          <span
            key={c.day}
            data-arrival-cell
            data-done={c.done ? "1" : undefined}
            title={`${c.day} · ${c.n}편${c.done ? " · 정리됨" : ""}`}
            style={{
              width: GRID_CELL,
              height: GRID_CELL,
              borderRadius: GRID_CELL_RADIUS,
              background: `rgba(212,175,55,${alphaOf(c.n)})`,
              boxShadow: c.done ? "inset 0 0 0 1px var(--link)" : undefined,
            }}
          />
        ))}
      </div>
    </section>
  );
}
