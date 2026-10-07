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
import { withFrom, currentPathWithQuery } from "@/app/nav-back";
import { ghostStyle } from "./references-tab";
import { TierBadge } from "@/app/ui";
import { ACTION } from "@/app/terms";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// 팝오버가 표현하는 매칭 결과 — link-layer가 계산해 넘긴다.
export type PopoverMatch =
  | { kind: "row"; row: ReferenceRow }
  | { kind: "unidentified"; rawText: string };

export type PopoverState = {
  match: PopoverMatch;
  // 앵커(클릭한 링크)의 페이지 상대 좌표(0~1) — link-layer가 오버레이 슬롯에 포털로 배치할 때 쓴다.
  // 문서와 함께 스크롤(사용자 피드백): 뷰포트 fixed 좌표를 버리고 페이지(오버레이) 안 absolute % 배치.
  //  · page      : 앵커가 속한 페이지(1-베이스). 포털 대상 페이지 박스 결정.
  //  · xRatio    : 앵커(링크 rect) 좌측 x / 페이지 폭.
  //  · yRatio    : 앵커 상단 y / 페이지 높이.
  //  · hRatio    : 앵커 높이 / 페이지 높이(아래 배치 시 앵커 아래로 내리는 오프셋).
  anchor: { page: number; xRatio: number; yRatio: number; hRatio: number };
};

const CARD_W = 420;

// ── 페이지(오버레이) 안 absolute 배치 산식(카드/팝오버 공통 heuristic) ────────────────
// 오버레이 슬롯은 페이지 박스와 정확히 겹치는 relative 컨테이너다(reader wrapper). 여기 안에서
// % 좌표로 붙이면 캔버스·하이라이트와 같은 좌표계라 줌 무관 + 문서와 함께 스크롤한다.
//  · 가로: 앵커가 페이지 좌반부면 left 기준(오른쪽으로 펼침), 우반부면 right 기준(왼쪽으로 펼침)
//    — 픽셀 측정 없이 폭 넘침을 피한다(사용자 피드백 "원위치 유지"의 실용 클램프).
//  · 세로: 앵커 y가 페이지 70% 위면 앵커 아래(top), 아래면 앵커 위(bottom)로 뒤집는다.
// gap(px)은 margin으로 얹어 앵커와 살짝 띄운다. 반환은 인라인 style 조각.
export function placeInPage(
  anchor: { xRatio: number; yRatio: number; hRatio: number },
  gap = 6,
): React.CSSProperties {
  const style: React.CSSProperties = { position: "absolute" };
  if (anchor.xRatio <= 0.5) {
    style.left = `${(anchor.xRatio * 100).toFixed(3)}%`;
  } else {
    style.right = `${((1 - anchor.xRatio) * 100).toFixed(3)}%`;
  }
  if (anchor.yRatio <= 0.7) {
    style.top = `${((anchor.yRatio + anchor.hRatio) * 100).toFixed(3)}%`;
    style.marginTop = gap;
  } else {
    style.bottom = `${((1 - anchor.yRatio) * 100).toFixed(3)}%`;
    style.marginBottom = gap;
  }
  return style;
}

/** 원문(arXiv abs 또는 openAccess URL) 링크 — 있으면. */
function sourceHref(row: ReferenceRow): string | null {
  if (row.citedArxivId) return `https://arxiv.org/abs/${row.citedArxivId}`;
  if (row.citedOpenAccessPdfUrl) return row.citedOpenAccessPdfUrl;
  return null;
}

const btnStyle: React.CSSProperties = {
  fontSize: FS[0],
  padding: "2px 10px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "none",
  color: "var(--link)",
  cursor: "pointer",
  textDecoration: "none",
};

export function CitationPopover({ state, onClose }: { state: PopoverState; onClose: () => void }) {
  const shell: React.CSSProperties = {
    ...placeInPage(state.anchor),
    zIndex: 2147483000, // 페이지 오버레이 위 — 링크 레이어(z=4)·하이라이트보다 위
    width: CARD_W,
    maxWidth: "92%", // 좁은 페이지 폭에서도 오버레이 밖으로 크게 넘치지 않게
    maxHeight: "60vh",
    overflowY: "auto",
    background: "rgba(12,16,32,0.98)",
    color: "var(--text)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
    padding: 14,
    boxSizing: "border-box",
    fontSize: FS[0],
    pointerEvents: "auto", // 오버레이 슬롯은 pointer-events:none — 팝오버는 클릭 받아야 함
  };

  const closeBtn = (
    <button
      onClick={onClose}
      aria-label="닫기"
      style={{ position: "absolute", top: 6, right: 8, background: "none", border: "none", color: "var(--muted)", fontSize: FS[1], cursor: "pointer", lineHeight: 1 }}
    >
      ×
    </button>
  );

  // 매칭 실패 — 추출 원문 그대로 + "식별 불가"(참조 구현의 "인식하지 못했습니다" 카드 동형).
  if (state.match.kind === "unidentified") {
    return (
      <div style={shell} data-citation-popover>
        {closeBtn}
        <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginBottom: 6 }}>식별 불가</div>
        <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, color: "var(--text)" }}>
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
      {row.state === "in_corpus" || row.state === "local_only" ? (
        <>
          {/* G-2d 기능 1: 로컬만(local_only)은 회색 표기 — 참고문헌 탭과 시각 통일 */}
          <div style={{ fontWeight: 600, paddingRight: 20, lineHeight: 1.4, color: row.state === "local_only" ? "var(--muted)" : "var(--text)" }}>
            {title}
            <span style={{ color: "var(--muted)", fontWeight: 400 }}>{year}</span>
            {/* §1.9: signals의 실 influential·sections 전달(하드코딩 제거) */}
            <TierBadge tier={row.tier} grade={row.grade} influential={row.influential} mentionCount={row.mentionCount} sections={row.sections} />
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <Link href={withFrom(`/papers/${row.corpusPaperId}`, currentPathWithQuery("/library"))} style={btnStyle}>
              {ACTION.openPaper}
            </Link>
            {/* Task 8이 /graph?focus= 를 구현 예정 — 링크만 걸어둔다(§3.4 연동). */}
            <Link href={withFrom(`/graph?focus=${row.corpusPaperId}`, currentPathWithQuery("/library"))} style={{ ...btnStyle, borderColor: "#6a5a2a", color: "var(--accent-gold)" }}>
              지도에서 점화
            </Link>
          </div>
        </>
      ) : row.state === "collectable" ? (
        <>
          {/* G-2d 기능 1: 미보유(S2 수집 가능) = 고스트(저채도·점선 테두리) — 탭·지도 스텁과 통일 */}
          <div style={{ fontWeight: 600, paddingRight: 20, lineHeight: 1.4 }}>
            <span style={ghostStyle}>
              {title}
              <span style={{ fontWeight: 400 }}>{year}</span>
            </span>
          </div>
          {row.citedAuthors.length > 0 && (
            <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 3 }}>{row.citedAuthors.slice(0, 6).join(", ")}</div>
          )}
          {row.citedCitationCount != null && (
            <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 3 }}>인용 {row.citedCitationCount.toLocaleString()}</div>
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
          <div style={{ fontWeight: 600, paddingRight: 20, lineHeight: 1.4, color: "var(--text)" }}>
            {title}
            <span style={{ color: "var(--muted)", fontWeight: 400 }}>{year}</span>
          </div>
          {row.citedAuthors.length > 0 && (
            <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 3 }}>{row.citedAuthors.slice(0, 6).join(", ")}</div>
          )}
          {row.citedCitationCount != null && (
            <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 3 }}>인용 {row.citedCitationCount.toLocaleString()}</div>
          )}
          <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: 8 }}>수집 가능한 원천이 없습니다(식별자·OA PDF 부재).</div>
        </>
      )}
    </div>
  );
}
