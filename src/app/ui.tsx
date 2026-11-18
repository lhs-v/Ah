/**
 * 공용 표현 부품 (D-2u Task 1)
 * 서버 컴포넌트 호환 — 클라이언트 훅 없음.
 *
 * 사용 예:
 *   import { PaperMetaLine, TierBadge, MetricStrip } from "@/app/ui";
 */

import type { CSSProperties } from "react";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// ---------------------------------------------------------------------------
// clampInline (G-2b — venue-card 지역 상수에서 공용 승격)
// 클램프 2규칙: 제목=1줄 ellipsis(+사용처에서 title 툴팁), 요약/설명=2줄 클램프(card-shell clamp2).
// ---------------------------------------------------------------------------

/** 1줄 ellipsis(제목용). 사용처에서 title 툴팁을 붙인다. flex 안에선 minWidth:0 필요. */
export const clampInline: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

// ---------------------------------------------------------------------------
// PaperMetaLine
// 사용: <PaperMetaLine first="Kim" authorCount={3} year="2023" venue="NeurIPS" org="MIT" />
// ---------------------------------------------------------------------------

/** 통일 저자·연도·venue·org 한 줄 메타 (null 필드 자동 생략, 13px muted) */
export function PaperMetaLine({
  first,
  authorCount,
  year,
  venue,
  org,
}: {
  first: string | null;
  authorCount: number;
  year: string | null;
  venue: string | null;
  org: string | null;
}) {
  const parts: string[] = [];

  if (first) {
    parts.push(authorCount > 1 ? `${first} 외 ${authorCount - 1}명` : first);
  }
  if (year) parts.push(year);
  if (venue) parts.push(venue);
  if (org) parts.push(org);

  if (parts.length === 0) return null;

  return (
    <span
      style={{
        fontSize: FS[0],
        color: "var(--muted)",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        display: "block",
      }}
    >
      {parts.join(" · ")}
    </span>
  );
}

// ---------------------------------------------------------------------------
// TierBadge
// 사용: <TierBadge tier="load" grade={2} influential={true} mentionCount={5} sections={["method"]} />
// 원본: lineage-card.tsx의 4종 span — 다크 토큰 색으로 재조정.
// lineage-card·references-tab·citation-popover 교체는 Task 4에서.
// ---------------------------------------------------------------------------

/** 논문 tier/영향력/언급 수 복합 뱃지 (11px, 다크 토큰 색) */
export function TierBadge({
  tier,
  grade,
  influential,
  mentionCount,
  sections,
}: {
  tier: "load" | "nominal" | null;
  grade: number;
  influential: boolean;
  mentionCount: number;
  sections: string[];
}) {
  return (
    <>
      {tier === "load" && (
        <span
          style={{
            fontSize: FS_BADGE,
            color: "var(--accent-gold)",
            border: "1px solid #6a5a2a",
            borderRadius: 8,
            padding: "0 5px",
            marginLeft: 4,
          }}
        >
          하중{grade > 1 ? ` ×${grade}` : ""}
        </span>
      )}
      {influential && (
        <span style={{ fontSize: FS_BADGE, marginLeft: 4 }}>⚡영향력</span>
      )}
      {mentionCount > 0 && (
        <span
          style={{
            fontSize: FS_BADGE,
            color: "var(--link)",
            marginLeft: 4,
          }}
        >
          본문 {mentionCount}회{sections.includes("method") ? "·방법§" : sections.includes("experiment") ? "·실험§" : ""}
        </span>
      )}
      {tier === "nominal" && (
        <span style={{ fontSize: FS_BADGE, color: "var(--muted)", marginLeft: 4 }}>
          명목
        </span>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// MetricStrip
// 사용: <MetricStrip citationCount={142} influentialCitationCount={12} referenceCount={null} />
// ---------------------------------------------------------------------------

/** S2식 인용 계량 가로 스트립 (숫자 15px 굵게 + 라벨 11px muted, null 항목 생략) */
export function MetricStrip({
  citationCount,
  influentialCitationCount,
  referenceCount,
}: {
  citationCount: number | null;
  influentialCitationCount: number | null;
  referenceCount: number | null;
}) {
  const items: { value: number; label: string }[] = [];

  if (citationCount != null) items.push({ value: citationCount, label: "인용" });
  if (influentialCitationCount != null)
    items.push({ value: influentialCitationCount, label: "영향력 인용" });
  if (referenceCount != null) items.push({ value: referenceCount, label: "참고문헌(Semantic Scholar)" }); // 기관 스펙 §17.1 규칙 3 — 출처 이름은 줄여 쓰지 않는다(§17.3 "Semantic Scholar")

  if (items.length === 0) return null;

  return (
    <div style={{ display: "flex", gap: 16, alignItems: "baseline" }}>
      {items.map(({ value, label }) => (
        <span key={label} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <span style={{ fontSize: FS[1], fontWeight: 700, color: "var(--text)" }}>
            {value.toLocaleString()}
          </span>
          <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{label}</span>
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// formatWorld (W1-B14 — next-read-card 지역 함수에서 공용 승격)
// ---------------------------------------------------------------------------

/** 세계 인용수 축약 표기: 1000 이상은 "N.NK"(예: 1234 → "1.2K"), 미만은 그대로. */
export function formatWorld(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}
