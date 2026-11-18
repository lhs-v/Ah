/**
 * 오간 사람 묶음 행 — 한 꼴(기관 스펙 §17.1 · §17.4): 첫 줄 `OpenAI → Anthropic · 7명 · 2021–2022년` / 둘째 줄 `Dario Amodei · Sam McCandlish ·
 * Amanda Askell 외 4명 · 옮긴 해를 모름 1명`. 조각은 app/graph/moves-lens.ts groupRowSegs가 세운다 — 지도 두 보기(옮긴 해별로 · 어디서 어디로)와
 * /institutions 오간 사람 절이 같은 행을 그린다(사용자 11-16 "해마다·쌍마다 … UX 측면에서 동일하게 다듬을 필요").
 *   - onClick이 있으면(지도) 행 전체가 고르는 단추다 — 이름은 링크가 아니다(단추 안에 링크를 두지 않는다). 고르면 카드와 지도에 두 기관 별자리.
 *   - 없으면(/institutions) 이름이 기관·저자 페이지 링크다(1차 링크 — §17.5) · 지도 링크는 절 끝에 하나(`지도에서 오간 사람 보기 →`).
 * 행 계약(감사 §4-12): 높이는 꼴이 정한다 — 칩·배지 없음 · 둘째 줄은 두 줄까지(덩이 사이에서만 줄을 바꾼다). 누르는 높이 44(touch).
 * 서버 페이지와 클라 카드가 함께 쓴다(훅 없음 — 조각 Segs는 상태 없는 부품이라 서버에서도 그대로 그린다).
 */
import type { CSSProperties } from "react";
import { Segs } from "@/app/position-parts";
import type { Seg } from "@/institutions/position-view";
import { FS, TOUCH_TARGET } from "@/app/home/home-scale";

const LINE: CSSProperties = { display: "block", fontSize: FS[0], lineHeight: 1.45 };
const SECOND: CSSProperties = {
  ...LINE, color: "var(--muted)", marginTop: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
};

export function MoveGroupRow(props: { segs: { first: Seg[]; second: Seg[] }; from: string; onClick?: () => void; pressed?: boolean }) {
  const body = (
    <>
      <span style={LINE}><Segs segs={props.segs.first} base="text" from={props.from} /></span>
      <span style={SECOND}><Segs segs={props.segs.second} base="muted" from={props.from} /></span>
    </>
  );
  const box: CSSProperties = {
    display: "block", width: "100%", boxSizing: "border-box", textAlign: "left", padding: "8px 0", minHeight: TOUCH_TARGET,
    borderTop: "1px solid var(--border)", wordBreak: "keep-all",
  };
  return props.onClick ? (
    <button type="button" onClick={props.onClick} aria-pressed={props.pressed}
      style={{ ...box, background: "none", border: "none", borderTop: box.borderTop, color: "inherit", cursor: "pointer", fontFamily: "inherit" }}>
      {body}
    </button>
  ) : (
    <div style={box}>{body}</div>
  );
}
