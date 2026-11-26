"use client";

import { useState } from "react";
import RowLink from "@/app/row-link";
import type { ReferenceRow } from "@/citations/references-view";
import { CollectButton } from "@/app/collect-button";
import { TierBadge } from "@/app/ui";
import { withFrom } from "@/app/nav-back";
import { FS, FS_BADGE } from "@/app/home/home-scale";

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
// fromPath: 이 탭을 품은 논문 경로(`/papers/<id>`) — 논문→논문 링크에 ?from=으로 실어 ←가 이 논문으로 돌아온다(audit A90).
// 서버가 넘기는 고정 문자열이라 SSR·수화 결과가 같다(window 경로를 읽지 않는다).
export function ReferencesTab({ rows, fromPath }: { rows: ReferenceRow[]; fromPath?: string }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const visible = rows.slice(0, shown);

  if (rows.length === 0) return null;

  // PDF 서지 파싱 폴백 안내(Task 4): S2가 참고문헌을 안 준 논문(referenceCount=0)에서 PDF 파싱으로
  // 채운 행이 섞여 있으면 출처를 밝힌다. local_only(본문 발견)는 이미 별도 헤더가 있어 집계에서 제외.
  const pdfCount = rows.filter((r) => r.source === "pdf").length;
  const nonLocalCount = rows.filter((r) => r.source !== "local").length;
  const sourceNotice =
    pdfCount === 0
      ? null
      : pdfCount === nonLocalCount
        ? "S2 미제공 — PDF 서지 파싱 결과"
        : "일부는 S2 미제공 — PDF 서지 파싱 결과";

  return (
    <div style={{ padding: "0 1rem 2rem" }}>
      <h2 style={{ fontSize: FS[1], marginBottom: 8, color: "var(--text)" }}>
        참고문헌 {rows.length}
      </h2>
      {sourceNotice && (
        <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: 8 }}>{sourceNotice}</div>
      )}
      <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
        {visible.map((r, i) => (
          <div key={r.corpusPaperId ?? r.citedS2Id ?? r.citedArxivId ?? i}>
            {/* 로컬 전용 그룹 시작(§1.9): 이 행이 첫 local_only일 때 구분 헤더 삽입 */}
            {r.state === "local_only" && (i === 0 || visible[i - 1].state !== "local_only") && (
              <div style={{ fontSize: FS[0], color: "var(--muted)", margin: "12px 0 4px", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                본문 발견 (S2 목록 밖)
              </div>
            )}
          <li
            style={{
              borderBottom: "1px solid var(--border)",
              padding: "6px 0",
              fontSize: FS[0],
              color: r.state === "info_only" ? "var(--muted)" : "var(--text)",
            }}
          >
            {r.state === "in_corpus" || r.state === "local_only" ? (
              <>
                <RowLink
                  href={fromPath ? withFrom(`/papers/${r.corpusPaperId}`, fromPath) : `/papers/${r.corpusPaperId}`}
                  // 로컬만(본문 발견·S2 목록 밖)은 회색 표기 — 보유(in_corpus)는 일반 링크색.
                  style={{ color: r.state === "local_only" ? "var(--muted)" : "var(--link)" }}
                >
                  {r.citedTitle ?? "(제목 없음)"}
                </RowLink>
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
                    <span style={{ fontSize: FS_BADGE, marginLeft: 4 }}>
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
                  <span style={{ fontSize: FS_BADGE, marginLeft: 4 }}>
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
            fontSize: FS[0],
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
