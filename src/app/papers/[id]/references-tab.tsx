"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReferenceRow } from "@/citations/references-view";
import { CollectButton } from "@/app/collect-button";
import { TierBadge } from "@/app/ui";

const PAGE_SIZE = 30;

/** 참고문헌 탭 — 3상태 렌더·[+수집] 버튼·더 보기. (§3.1) */
export function ReferencesTab({
  paperId,
  rows,
}: {
  paperId: string;
  rows: ReferenceRow[];
}) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const visible = rows.slice(0, shown);

  if (rows.length === 0) return null;

  return (
    <div style={{ padding: "0 1rem 2rem" }}>
      <h2 style={{ fontSize: 16, marginBottom: 8, color: "var(--text)" }}>
        참고문헌 {rows.length}
      </h2>
      <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
        {visible.map((r, i) => (
          <div key={r.corpusPaperId ?? r.citedS2Id ?? r.citedArxivId ?? i}>
            {/* 로컬 전용 그룹 시작(§1.9): 이 행이 첫 local_only일 때 구분 헤더 삽입 */}
            {r.state === "local_only" && (i === 0 || visible[i - 1].state !== "local_only") && (
              <div style={{ fontSize: 12, color: "var(--muted)", margin: "12px 0 4px", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                본문 발견 (S2 목록 밖)
              </div>
            )}
          <li
            style={{
              borderBottom: "1px solid var(--border)",
              padding: "6px 0",
              fontSize: 13,
              color: r.state === "info_only" ? "var(--muted)" : "var(--text)",
            }}
          >
            {r.state === "in_corpus" || r.state === "local_only" ? (
              <>
                <Link
                  href={`/papers/${r.corpusPaperId}`}
                  style={{ color: "var(--link)" }}
                >
                  {r.citedTitle ?? "(제목 없음)"}
                </Link>
                {r.citedYear != null && (
                  <span style={{ color: "var(--muted)", marginLeft: 4 }}>
                    ({r.citedYear})
                  </span>
                )}
                {/* §1.9: signals의 실 influential·sections 전달(하드코딩 제거) */}
                <TierBadge
                  tier={r.tier}
                  grade={r.grade}
                  influential={r.influential}
                  mentionCount={r.mentionCount}
                  sections={r.sections}
                />
              </>
            ) : r.state === "collectable" ? (
              <>
                <span>{r.citedTitle ?? "(제목 없음)"}</span>
                {r.citedYear != null && (
                  <span style={{ color: "var(--muted)", marginLeft: 4 }}>
                    ({r.citedYear})
                  </span>
                )}
                {r.citedCitationCount != null && (
                  <span style={{ color: "var(--muted)", fontSize: 11, marginLeft: 4 }}>
                    인용 {r.citedCitationCount.toLocaleString()}
                  </span>
                )}
                <span style={{ marginLeft: 6 }}>
                  <CollectButton
                    input={{
                      s2Id: r.citedS2Id,
                      arxivId: r.citedArxivId,
                      title: r.citedTitle,
                      openAccessPdfUrl: r.citedOpenAccessPdfUrl,
                    }}
                  />
                </span>
              </>
            ) : (
              // info_only
              <>
                <span>{r.citedTitle ?? "(제목 없음)"}</span>
                {r.citedYear != null && (
                  <span style={{ marginLeft: 4 }}>({r.citedYear})</span>
                )}
                {r.citedCitationCount != null && (
                  <span style={{ fontSize: 11, marginLeft: 4 }}>
                    인용 {r.citedCitationCount.toLocaleString()}
                  </span>
                )}
              </>
            )}
          </li>
          </div>
        ))}
      </ol>
      {shown < rows.length && (
        <button
          onClick={() => setShown((n) => n + PAGE_SIZE)}
          style={{
            marginTop: 10,
            fontSize: 13,
            padding: "4px 14px",
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "none",
            color: "var(--link)",
            cursor: "pointer",
          }}
        >
          더 보기 ({rows.length - shown}편 남음)
        </button>
      )}
    </div>
  );
}
