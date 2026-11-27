"use client";

// 노트 앵커 칩(H-1b·H-1d) — verified 칩은 클릭 시 리더를 그 인용의 자리로 점프(ReaderBridgeContext.revealAnchor).
// yRatio는 검증기가 근사 저장(verify-anchors) — 리더가 인용을 못 찾을 때만 쓰는 폴백(없으면 페이지 상단 0).
// 미배치 칩(verified=false)은 클릭 불가 — 원문 대조 실패라 갈 곳이 없다(§4 정직 표기). H-1 서버 렌더에서 분리.
//
// ── H-1d(요구 2·3) ───────────────────────────────────────────────────────────
// 요구 3(섹션색 연동): 칩 테두리·글자색 = 그 섹션의 앵커색(anchor-color) → "칩 색 = PDF 밑줄 색"이
//   일치해 "이 밑줄은 프레임워크 섹션 근거"가 읽힌다. sectionKey를 note-view가 넘긴다.
// 요구 2(클릭 강조) → 2026-11-26: 클릭 시 revealAnchor — 그 인용의 실제 자리(리더 탐색 — 저장된 쪽 → 앞뒤 쪽)로 스크롤하고 그 밑줄을 펄스.
//   전엔 검증기 어림 높이로 점프한 뒤 따로 펄스했다 — 어림 높이가 실제 밑줄과 쪽의 14%(중앙값) 어긋났다.
import { useContext } from "react";
import { ReaderBridgeContext } from "./reader-shell";
import type { NoteAnchor, NoteSectionKey, SUMMARY_KEY } from "@/notes/types";
import { anchorSectionColor } from "@/notes/anchor-color";
import { FS_BADGE } from "@/app/home/home-scale";

// sectionKey는 11섹션 키 외에 리드 요약(_summary)도 허용(h1-4 A) — 색은 anchorSectionColor가 금색으로 매핑.
export default function NoteAnchorChips({ anchors, sectionKey }: { anchors: NoteAnchor[]; sectionKey: NoteSectionKey | typeof SUMMARY_KEY }) {
  const bridge = useContext(ReaderBridgeContext);
  if (anchors.length === 0) return null;
  // 요구 3: 이 섹션의 앵커색(= PDF 밑줄색과 동일 원천). 정확 칩은 이 색을 테두리·글자에, 근사는
  // 옅게(near는 표현 변형이라 살짝 강조 낮춤 — 기존 H-1c "덜 튀게"와 섹션색을 절충).
  const sectionColor = anchorSectionColor(sectionKey);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
      {anchors.map((a, i) => {
        const match = a.match ?? (a.verified ? "exact" : "none");
        if (match === "none") {
          // 미배치: Claude가 인용이라 제출했으나 원문에서 근사조차 못 찾음 — 할루시네이션 후보, 갈 곳 없음.
          return (
            <span
              key={i}
              title={`원문 대조 실패(미배치 — 원문에서 이 표현을 찾지 못함): ${a.quote}`}
              style={{
                fontSize: FS_BADGE, padding: "2px 9px", borderRadius: 999,
                border: "1px dashed var(--err)", color: "var(--err)", opacity: 0.85,
                maxWidth: "min(320px, 100%)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}
            >
              ⚠ 미배치
            </span>
          );
        }
        // exact=정확·near=근사(표현 변형 — 원문과 대조 권장). 둘 다 페이지 점프 가능.
        // 색: 섹션색으로 통일(PDF 밑줄과 일치). near는 파선 테두리 + 낮은 불투명도로 "근사"를 표기.
        const isNear = match === "near";
        // 점프 가능 여부는 클릭 시점에 판정한다(bridge.jumpTo는 useRef라 채워져도 재렌더를 안 일으킴 —
        // 렌더 시점 고정 판정은 첫 렌더 null이면 死버튼이 된다. 하이라이트 목록과 같은 옵셔널 체이닝 패턴).
        const hasPage = a.page != null;
        // C-1③: 라벨을 3노드로 분리 — 접두(↳/≈)·페이지(· p.N)는 flex:0 0 auto로 수축·말줄임 대상에서
        // 제외하고, 인용문만 CSS ellipsis로 줄인다. 이전엔 한 문자열을 nowrap+ellipsis해 폭이 넘치면
        // 끝의 "· p.N"이 잘렸다(실측 20/50). slice(0,49) JS 절단도 제거 — CSS가 넓은 화면에서 더 보여준다.
        const prefix = `${hasPage ? "↳ " : ""}${isNear ? "≈ " : ""}`;
        return (
          <button
            key={i}
            type="button"
            title={
              (isNear ? "근사 일치(표현 변형 — 원문과 대조 권장): " : "") +
              a.quote + (hasPage ? `\n\n클릭 → 원문 p.${a.page}로 이동 · 해당 밑줄 강조` : "")
            }
            onClick={
              hasPage
                ? () => {
                    // 요구 2 → 2026-11-26: 그 인용의 실제 자리로 스크롤 + 펄스(셸이 리더 탐색으로 찾는다 — 못 찾으면 저장된 쪽·어림 높이).
                    // page는 hasPage 가드로 non-null.
                    bridge?.revealAnchor?.(a.page!, a.quote, isNear, a.yRatio ?? 0);
                  }
                : undefined
            }
            style={{
              font: "inherit", fontSize: FS_BADGE, padding: "2px 9px", borderRadius: 999,
              // 요구 3: 섹션색 테두리(near는 파선). 미배치가 아닌 한 항상 섹션색으로 "밑줄 색 = 칩 색".
              border: `1px ${isNear ? "dashed" : "solid"} ${hasPage ? sectionColor : "var(--border)"}`,
              background: "transparent",
              color: hasPage ? sectionColor : "var(--muted)",
              opacity: hasPage && isNear ? 0.8 : 1,
              cursor: hasPage ? "pointer" : "default",
              display: "inline-flex", alignItems: "center", gap: 4, maxWidth: 340, overflow: "hidden",
              textAlign: "left",
            }}
          >
            {prefix && <span style={{ flex: "0 0 auto" }}>{prefix}</span>}
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{`“${a.quote}”`}</span>
            {hasPage && <span style={{ flex: "0 0 auto" }}>{` · p.${a.page}`}</span>}
          </button>
        );
      })}
    </div>
  );
}
