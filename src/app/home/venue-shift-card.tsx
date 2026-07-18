// 출처 이동 카드(§9 소비자, 07-18) — "내 관심 논문이 최근 어디서 나오나"의 직답.
// 동등 비교: 미게재(arXiv 직행)도 학회와 나란한 한 범주(이항 대비 금지 — 사용자 07-18).
// 연도별 수평 스택 바(차트 라이브러리 없이 flex) + 헤드라인 + 하중 공급원 줄(§9 중요도).
import Link from "next/link";
import { type VenueShift } from "@/insights/venue-shift";
import { NONE_SLUG, UNPUBLISHED } from "@/insights/venue-constants";

const PALETTE = ["#5b8def", "#9a6ee8", "#4aa88f", "#d0842f"]; // 상위 학회 4
const COLOR_UNPUB = "#8a8f98"; // 미게재 — 중립 회색(경시도 강조도 아님)
const COLOR_ETC = "#565a63";

function colorOf(label: string, bucketLabels: string[]): string {
  if (label === UNPUBLISHED) return COLOR_UNPUB;
  if (label === "기타") return COLOR_ETC;
  const i = Math.max(0, bucketLabels.indexOf(label)); // 미등재 라벨 방어(07-18 리뷰)
  return PALETTE[i % PALETTE.length];
}

const MAX_YEARS = 10;

export default function VenueShiftCard({ data, slugOf }: { data: VenueShift; slugOf: Record<string, string> }) {
  const years = data.years.slice(-MAX_YEARS);
  if (years.length === 0) return null;
  return (
    <section style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.9rem 1rem" }}>
      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>출처 이동 — 내 서재 기준(연도별 n)</div>
      <div style={{ fontSize: 13, color: "var(--text)", marginBottom: 10 }}>{data.headline}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {years.map((y) => (
          <div key={y.year} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 11, color: "var(--muted)", width: 34, flex: "0 0 auto" }}>{String(y.year).slice(2)}′</span>
            <div style={{ flex: 1, display: "flex", height: 10, borderRadius: 3, overflow: "hidden", background: "var(--bg)" }}>
              {y.buckets.map((b) => (
                <span
                  key={b.label}
                  title={`${b.label} ${b.n}편`}
                  style={{ width: `${(b.n / y.total) * 100}%`, background: colorOf(b.label, data.bucketLabels) }}
                />
              ))}
            </div>
            <span style={{ fontSize: 11, color: "var(--muted)", width: 22, textAlign: "right", flex: "0 0 auto" }}>{y.total}</span>
          </div>
        ))}
      </div>
      {/* 범례 — 클릭 시 서재 venue 필터 */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
        {data.bucketLabels.map((l) => {
          const slug = l === UNPUBLISHED ? NONE_SLUG : slugOf[l];
          const chip = (
            <span style={{ fontSize: 11, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: colorOf(l, data.bucketLabels) }} />
              {l}
            </span>
          );
          return slug ? (
            <Link key={l} href={`/library?venue=${slug}`} style={{ textDecoration: "none" }}>
              {chip}
            </Link>
          ) : (
            <span key={l}>{chip}</span>
          );
        })}
      </div>
      {data.loadShares.length > 0 && (
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 10 }} title="편수가 아니라 지도 하중(load) 간선의 공급원 기준 — 내 계보가 딛고 선 지식의 출처">
          하중 공급원: {data.loadShares.map((s) => `${s.label} ${s.pct}%`).join(" · ")}
        </div>
      )}
      {/* "전체 X →"는 카드 하단·12px·밑줄 기본값 — 홈 카드 공통 문법(secondary-row와 동형, 07-19 리뷰). */}
      <div style={{ marginTop: 8 }}>
        <Link href="/venues" style={{ fontSize: 12, color: "var(--link)" }}>전체 출처 →</Link>
      </div>
    </section>
  );
}
