"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReferenceRow } from "@/citations/references-view";
import { CollectButton } from "@/app/collect-button";

const PAGE_SIZE = 30;

/** 티어 뱃지 — lineage-card.tsx 동일 문법 재사용 (§3.1·§3.4) */
function TierBadge({
  tier,
  grade,
  mentionCount,
}: {
  tier: "load" | "nominal" | null;
  grade: number;
  mentionCount: number;
}) {
  return (
    <>
      {tier === "load" && (
        <span
          style={{
            fontSize: 10,
            color: "#ffd166",
            border: "1px solid #6a5a2a",
            borderRadius: 8,
            padding: "0 5px",
            marginLeft: 4,
          }}
        >
          하중{grade > 1 ? ` ×${grade}` : ""}
        </span>
      )}
      {tier === "nominal" && (
        <span style={{ fontSize: 10, color: "#7683ab", marginLeft: 4 }}>
          명목
        </span>
      )}
      {mentionCount > 0 && (
        <span style={{ fontSize: 10, color: "#8fa0d0", marginLeft: 4 }}>
          본문 {mentionCount}회
        </span>
      )}
    </>
  );
}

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
      <h2 style={{ fontSize: 16, marginBottom: 8, color: "#cbd2ea" }}>
        참고문헌 {rows.length}
      </h2>
      <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
        {visible.map((r, i) => (
          <li
            key={r.citedS2Id ?? r.citedArxivId ?? i}
            style={{
              borderBottom: "1px solid #1e2540",
              padding: "6px 0",
              fontSize: 13,
              color: r.state === "info_only" ? "#7683ab" : "#cbd2ea",
            }}
          >
            {r.state === "in_corpus" ? (
              <>
                <Link
                  href={`/papers/${r.corpusPaperId}`}
                  style={{ color: "#5b8cff" }}
                >
                  {r.citedTitle ?? "(제목 없음)"}
                </Link>
                {r.citedYear != null && (
                  <span style={{ color: "#7683ab", marginLeft: 4 }}>
                    ({r.citedYear})
                  </span>
                )}
                <TierBadge
                  tier={r.tier}
                  grade={r.grade}
                  mentionCount={r.mentionCount}
                />
              </>
            ) : r.state === "collectable" ? (
              <>
                <span>{r.citedTitle ?? "(제목 없음)"}</span>
                {r.citedYear != null && (
                  <span style={{ color: "#7683ab", marginLeft: 4 }}>
                    ({r.citedYear})
                  </span>
                )}
                {r.citedCitationCount != null && (
                  <span style={{ color: "#7683ab", fontSize: 11, marginLeft: 4 }}>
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
            border: "1px solid #3a4a6a",
            background: "none",
            color: "#5b8cff",
            cursor: "pointer",
          }}
        >
          더 보기 ({rows.length - shown}편 남음)
        </button>
      )}
    </div>
  );
}
