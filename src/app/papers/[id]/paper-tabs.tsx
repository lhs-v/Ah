"use client";

import { useState, type ReactNode } from "react";

type TabKey = "overview" | "references" | "highlights";

/**
 * 정보 탭 바 (D-2u Task 3): 개요 | 참고문헌 N | 하이라이트 N.
 *
 * 내용은 서버(page.tsx)에서 조립해 prop 으로 주입한다 — 이 컴포넌트는 선택 상태만 소유.
 * 활성 탭은 하단 2px teal 보더로 표시.
 *
 * 개요 탭은 D-2c 위키 뷰의 예약석이다(현재는 초록 전문 + 수용 곡선). 위키 뷰가 붙으면
 * overview prop 을 위키 렌더로 교체한다 — 탭 골격은 그대로 재사용.
 */
export default function PaperTabs({
  referenceCount,
  highlightCount,
  overview,
  references,
  highlights,
}: {
  referenceCount: number;
  highlightCount: number;
  overview: ReactNode;
  references: ReactNode;
  highlights: ReactNode;
}) {
  const [active, setActive] = useState<TabKey>("overview");

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "개요" },
    { key: "references", label: `참고문헌 ${referenceCount}` },
    { key: "highlights", label: `하이라이트 ${highlightCount}` },
  ];

  return (
    <section style={{ padding: "1rem" }}>
      <div
        role="tablist"
        style={{
          display: "flex",
          gap: 4,
          borderBottom: "1px solid var(--border)",
          marginBottom: 16,
        }}
      >
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={on}
              onClick={() => setActive(t.key)}
              style={{
                fontSize: 14,
                padding: "6px 14px",
                background: "none",
                border: "none",
                borderBottom: on ? "2px solid var(--accent-teal)" : "2px solid transparent",
                color: on ? "var(--text)" : "var(--muted)",
                fontWeight: on ? 600 : 400,
                cursor: "pointer",
                marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel">
        {active === "overview" && overview}
        {active === "references" && references}
        {active === "highlights" && highlights}
      </div>
    </section>
  );
}
