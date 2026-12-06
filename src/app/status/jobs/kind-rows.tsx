/**
 * /status/jobs 호출 종류 부품(호출 종류 설계 §6 · §7.2 · §8) — 서버 컴포넌트(지시어·훅 없음). 종류가 둘 이상인 잡의 펼침 안에 종류 표(KindTable)를 둔다.
 * 클라 JobRow는 이 부품을 import하지 않고 만들어진 조각을 props(kindsSlot)로 받는다(클라 번들 규율 — tests/home/status-jobs-structure.test.ts).
 *
 * 칸의 뜻(labels.ts 한 벌): 기록이 없으면 "호출 없음"이고 나머지 칸은 비운다 — 0을 지어내지 않는다. 호출·큰 모델로 다시·실패·못 읽은 답은 개수 그대로이고
 * 단위가 다른 잡(회차 잡)이 있어 비율로 바꾸지 않는다. 토큰은 사용량을 알려 준 호출 한 번의 평균이며 값(달러)은 보이지 않는다(설계 §8).
 * "모델" 칸은 ModelCell(model-cell.tsx)이 그린다 — 지금 설정(primaryText)과 지난 7일 실제로 답한 모델 비율(byModelShare)을 따로 보인다(설계 §6).
 * 설정 고치기(KindPolicyEditor — 클라 부품)는 집 잡이 종류를 둘 이상 부르는 종류 줄 밑에만 선다(KindRowView.editable — 집 잡의 종류가 하나뿐이면 그 잡 줄의 "다르게"가 고친다) 클라 부품이라 이 서버 부품이 import하고 만들어진 조각을 그린다.
 * 좁은 폭: 종류 이름 칸은 KIND_NAME_MIN_W 아래로 줄지 않고 낱말 단위로만 꺾이며(keep-all), 표는 틀(kt-frame, 가로 스크롤)에 들고, 토큰·웹 검색 칸은 틀 폭 720 아래에서 숨는다(globals.css .kt-wide — 칸 폭 질의).
 */
import { Fragment } from "react";
import type { KindRowView } from "@/jobs/view";
import {
  KIND_HEADERS, KIND_NOTE, KIND_NUM_HEADERS, KIND_WIDE_HEADERS, NUM_CELL, kindCallsText, kindTokensText, kindsHeadNote, webSearchText,
} from "./labels";
import ModelCell from "./model-cell";
import KindPolicyEditor from "./kind-policy-editor";
import { FS, FS_BADGE, GAP, KIND_NAME_MIN_W, TABLE_ROW_H } from "@/app/home/home-scale";

const muted: React.CSSProperties = { color: "var(--muted)" };

/** 종류 표 — rows는 그 잡의 종류 줄(JobRowView.kinds 그대로). */
export function KindTable(props: {
  rows: readonly KindRowView[];
  since: string | null;
  now: number;
}) {
  const cell: React.CSSProperties = { padding: `${GAP.inner / 2}px ${GAP.inner}px`, verticalAlign: "top", fontSize: FS[0], borderBottom: "1px solid var(--border)" };
  return (
    <div data-kind-table>
      <div style={{ ...muted, fontSize: FS[0], marginBottom: GAP.inner / 2 }}>{kindsHeadNote(props.since, props.now)}</div>
      <div className="kt-frame" style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", minWidth: 480, borderCollapse: "collapse", textAlign: "left" }}>
          <thead>
            <tr style={{ height: TABLE_ROW_H }}>
              {KIND_HEADERS.map((h) => (
                <th
                  key={h}
                  className={KIND_WIDE_HEADERS.has(h) ? "kt-wide" : undefined}
                  style={{ ...cell, ...muted, fontSize: FS_BADGE, fontWeight: 400, verticalAlign: "middle", whiteSpace: "nowrap", ...(KIND_NUM_HEADERS.has(h) ? NUM_CELL : {}) }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((k) => {
              const w = k.week;
              const tokens = kindTokensText(w, k.byModelShare);
              const web = webSearchText(k.webSearch, w);
              return (
                <Fragment key={k.id}>
                <tr data-kind={k.id} style={{ height: TABLE_ROW_H }}>
                  <td style={{ ...cell, minWidth: KIND_NAME_MIN_W, wordBreak: "keep-all" }}>
                    <span>{k.label}</span>
                  </td>
                  <td style={{ ...cell, minWidth: 200 }}>{k.does}</td>
                  <td style={{ ...cell, ...NUM_CELL, whiteSpace: "nowrap", ...(w == null ? muted : {}) }}>{kindCallsText(w)}</td>
                  <td style={{ ...cell, minWidth: 180 }}><ModelCell row={k} /></td>
                  <td style={{ ...cell, ...NUM_CELL }}>{w == null ? null : w.escalated}</td>
                  <td style={{ ...cell, ...NUM_CELL }}>{w == null ? null : w.unitsFailed}</td>
                  <td style={{ ...cell, ...NUM_CELL }}>{w == null ? null : w.unreadable}</td>
                  <td className="kt-wide" style={{ ...cell, minWidth: 160 }}>{tokens === "" ? null : tokens}</td>
                  <td className="kt-wide" style={{ ...cell, whiteSpace: "nowrap" }}>{web === "" ? null : web}</td>
                </tr>
                {/* 설정 고치기 — 집 잡이 종류를 둘 이상 부르는 종류만(editable). 줄 폭을 다 쓰는 한 칸에 둔다. */}
                {k.editable && (
                  <tr data-kind-edit={k.id}>
                    <td colSpan={KIND_HEADERS.length} style={{ ...cell, paddingTop: 0 }}><KindPolicyEditor row={k} /></td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p style={{ ...muted, fontSize: FS_BADGE, margin: `${GAP.inner / 2}px 0 0` }}>{KIND_NOTE}</p>
    </div>
  );
}
