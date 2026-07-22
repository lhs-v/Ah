"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReferenceRow } from "@/citations/references-view";
import { CollectButton } from "@/app/collect-button";
import { TierBadge } from "@/app/ui";

const PAGE_SIZE = 30;

// G-2d 기능 1 — 서재 오버레이(ResearchRabbit식): "내 서재에 없다"가 한눈에.
// 지도 문법(스텁=수집 후보 윤곽원)과 잇는 시각 통일 — 미보유(수집 가능)는 고스트:
// 저채도 글자 + 점선 테두리(지도 스텁의 '속이 빈 윤곽'의 목록 번역). 보유=일반,
// 로컬만(local_only — 본문 발견·S2 목록 밖)=회색 표기, info_only=기존 회색 유지.
export const ghostStyle: React.CSSProperties = {
  display: "inline-block",
  border: "1px dashed var(--border)",
  borderRadius: 6,
  padding: "1px 8px",
  color: "var(--muted)",
};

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
                  // 로컬만(본문 발견·S2 목록 밖)은 회색 표기 — 보유(in_corpus)는 일반 링크색.
                  style={{ color: r.state === "local_only" ? "var(--muted)" : "var(--link)" }}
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
                {/* 미보유(S2 수집 가능) = 고스트 — 지도 스텁(윤곽원) 문법의 목록 번역 */}
                <span style={ghostStyle}>
                  {r.citedTitle ?? "(제목 없음)"}
                  {r.citedYear != null && <span style={{ marginLeft: 4 }}>({r.citedYear})</span>}
                  {r.citedCitationCount != null && (
                    <span style={{ fontSize: 11, marginLeft: 4 }}>
                      인용 {r.citedCitationCount.toLocaleString()}
                    </span>
                  )}
                </span>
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
