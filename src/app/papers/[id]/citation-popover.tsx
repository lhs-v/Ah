"use client";

// 뷰어 인용 팝오버 (§3.4) — 참고문헌 링크 클릭 시 점프 대신 그 자리에서 실체 카드.
// 참조 구현 C:\Claude\Pdfreader\js\features\links.js 의 showCitationCard 를 React로 포팅.
// 의도적으로 바꾼 지점:
//  1) 카드가 "참고문헌 원문 텍스트만"이 아니라 코퍼스 매칭 결과(ReferenceRow)를 함께 보여
//     3상태(in_corpus·collectable·info_only)+매칭 실패로 분기한다(플랜 §3.4). 참조 구현엔
//     코퍼스 개념이 없어 원문+복사/이동만 있었다.
//  2) 배치는 참조 구현의 placePopover(뷰포트 경계 클램프)와 동형 — 다만 여기선 React state로
//     열림/좌표를 관리하고, 외부 클릭·Esc는 link-layer가 상위에서 처리한다.

import Link from "next/link";
import type { ReferenceRow } from "@/citations/references-view";
import { CollectButton } from "@/app/collect-button";

// 팝오버가 표현하는 매칭 결과 — link-layer가 계산해 넘긴다.
export type PopoverMatch =
  | { kind: "row"; row: ReferenceRow }
  | { kind: "unidentified"; rawText: string };

export type PopoverState = {
  match: PopoverMatch;
  // 앵커(클릭한 링크)의 뷰포트 좌표 — 배치 기준(참조 구현 placePopover의 getBoundingClientRect 대체).
  anchor: { left: number; bottom: number; top: number };
};

const CARD_W = 420;

/** 앵커 아래(공간 없으면 위)에 뷰포트 경계 클램프 배치 — 참조 구현 placePopover 동형. */
function place(anchor: PopoverState["anchor"]): { left: number; top: number } {
  const w = Math.min(CARD_W, (typeof window !== "undefined" ? window.innerWidth : 1024) - 24);
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;
  const left = Math.min(Math.max(12, anchor.left - 30), vw - w - 12);
  // 아래에 공간이 부족하면 위로(대략적 카드 높이 220 가정 — 참조 구현은 offsetHeight 측정, 여기선 근사).
  let top = anchor.bottom + 8;
  if (top + 240 > vh - 16) top = Math.max(10, anchor.top - 248);
  return { left, top };
}

/** 티어 뱃지 — lineage-card.tsx / references-tab.tsx 동일 문법 (§3.4). */
function TierBadge({ tier, grade, mentionCount }: { tier: "load" | "nominal" | null; grade: number; mentionCount: number }) {
  return (
    <>
      {tier === "load" && (
        <span style={{ fontSize: 10, color: "#ffd166", border: "1px solid #6a5a2a", borderRadius: 8, padding: "0 5px", marginLeft: 4 }}>
          하중{grade > 1 ? ` ×${grade}` : ""}
        </span>
      )}
      {tier === "nominal" && <span style={{ fontSize: 10, color: "#7683ab", marginLeft: 4 }}>명목</span>}
      {mentionCount > 0 && <span style={{ fontSize: 10, color: "#8fa0d0", marginLeft: 4 }}>본문 {mentionCount}회</span>}
    </>
  );
}

/** 원문(arXiv abs 또는 openAccess URL) 링크 — 있으면. */
function sourceHref(row: ReferenceRow): string | null {
  if (row.citedArxivId) return `https://arxiv.org/abs/${row.citedArxivId}`;
  if (row.citedOpenAccessPdfUrl) return row.citedOpenAccessPdfUrl;
  return null;
}

const btnStyle: React.CSSProperties = {
  fontSize: 12,
  padding: "2px 10px",
  borderRadius: 6,
  border: "1px solid #3a4a6a",
  background: "none",
  color: "#5b8cff",
  cursor: "pointer",
  textDecoration: "none",
};

export function CitationPopover({ state, onClose }: { state: PopoverState; onClose: () => void }) {
  const pos = place(state.anchor);
  const shell: React.CSSProperties = {
    position: "fixed",
    left: pos.left,
    top: pos.top,
    zIndex: 2147483000, // 뷰어 위 — 팁/하이라이트 레이어보다 위
    width: Math.min(CARD_W, (typeof window !== "undefined" ? window.innerWidth : 1024) - 24),
    maxHeight: "60vh",
    overflowY: "auto",
    background: "rgba(12,16,32,0.98)",
    color: "#cbd2ea",
    border: "1px solid #26304e",
    borderRadius: 10,
    boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
    padding: 14,
    boxSizing: "border-box",
    fontSize: 13,
  };

  const closeBtn = (
    <button
      onClick={onClose}
      aria-label="닫기"
      style={{ position: "absolute", top: 6, right: 8, background: "none", border: "none", color: "#7683ab", fontSize: 18, cursor: "pointer", lineHeight: 1 }}
    >
      ×
    </button>
  );

  // 매칭 실패 — 추출 원문 그대로 + "식별 불가"(참조 구현의 "인식하지 못했습니다" 카드 동형).
  if (state.match.kind === "unidentified") {
    return (
      <div style={shell} data-citation-popover>
        {closeBtn}
        <div style={{ fontSize: 11, color: "#7683ab", marginBottom: 6 }}>식별 불가</div>
        <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, color: "#aeb8d6" }}>
          {state.match.rawText || "참고문헌 항목을 인식하지 못했습니다."}
        </div>
      </div>
    );
  }

  const row = state.match.row;
  const title = row.citedTitle ?? "(제목 없음)";
  const year = row.citedYear != null ? ` (${row.citedYear})` : "";

  return (
    <div style={shell} data-citation-popover>
      {closeBtn}
      {row.state === "in_corpus" ? (
        <>
          <div style={{ fontWeight: 600, paddingRight: 20, lineHeight: 1.4 }}>
            {title}
            <span style={{ color: "#7683ab", fontWeight: 400 }}>{year}</span>
            <TierBadge tier={row.tier} grade={row.grade} mentionCount={row.mentionCount} />
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <Link href={`/papers/${row.corpusPaperId}`} style={btnStyle}>
              논문 보기
            </Link>
            {/* Task 8이 /graph?focus= 를 구현 예정 — 링크만 걸어둔다(§3.4 연동). */}
            <Link href={`/graph?focus=${row.corpusPaperId}`} style={{ ...btnStyle, borderColor: "#6a5a2a", color: "#ffd166" }}>
              지도에서 점화
            </Link>
          </div>
        </>
      ) : row.state === "collectable" ? (
        <>
          <div style={{ fontWeight: 600, paddingRight: 20, lineHeight: 1.4 }}>
            {title}
            <span style={{ color: "#7683ab", fontWeight: 400 }}>{year}</span>
          </div>
          {row.citedAuthors.length > 0 && (
            <div style={{ fontSize: 12, color: "#8a94ad", marginTop: 3 }}>{row.citedAuthors.slice(0, 6).join(", ")}</div>
          )}
          {row.citedCitationCount != null && (
            <div style={{ fontSize: 12, color: "#7683ab", marginTop: 3 }}>인용 {row.citedCitationCount.toLocaleString()}</div>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
            <CollectButton
              input={{ s2Id: row.citedS2Id, arxivId: row.citedArxivId, title: row.citedTitle, openAccessPdfUrl: row.citedOpenAccessPdfUrl }}
            />
            {sourceHref(row) && (
              <a href={sourceHref(row)!} target="_blank" rel="noopener noreferrer" style={{ ...btnStyle }}>
                원문 →
              </a>
            )}
          </div>
        </>
      ) : (
        // info_only — 실체 표시만(수집 불가).
        <>
          <div style={{ fontWeight: 600, paddingRight: 20, lineHeight: 1.4, color: "#aeb8d6" }}>
            {title}
            <span style={{ color: "#7683ab", fontWeight: 400 }}>{year}</span>
          </div>
          {row.citedAuthors.length > 0 && (
            <div style={{ fontSize: 12, color: "#8a94ad", marginTop: 3 }}>{row.citedAuthors.slice(0, 6).join(", ")}</div>
          )}
          {row.citedCitationCount != null && (
            <div style={{ fontSize: 12, color: "#7683ab", marginTop: 3 }}>인용 {row.citedCitationCount.toLocaleString()}</div>
          )}
          <div style={{ fontSize: 11, color: "#5a6486", marginTop: 8 }}>수집 가능한 원천이 없습니다(식별자·OA PDF 부재).</div>
        </>
      )}
    </div>
  );
}
