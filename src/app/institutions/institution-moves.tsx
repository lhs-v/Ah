"use client";

/**
 * /institutions 오간 사람 절(기관 스펙 §17.4 /institutions · 2단계) — 지도 `어디서 어디로` 보기와 같은 묶음 행(app/move-group-row.tsx · 조각은
 * app/graph/moves-lens.ts groupRowSegs — 서버가 세워 내려준다). 산하 접기만(지도와 같은 이동 정의 — 같은 계열 안의 이동은 이동이 아니다):
 * 옛 "상위로 접기" 토글과 이름이 겹쳐 읽을 수 없던 노드-링크 그림(movement-graph.tsx)은 걷었다(감사 §2-4).
 * 앞 8줄 뒤로 `어디서 어디로 N가지 모두 보기 ▾` · 이름은 기관·저자 페이지 링크(1차) · 지도 링크는 절 끝에 하나(`지도에서 오간 사람 보기 →`).
 */
import { useState } from "react";
import { MoveGroupRow } from "@/app/move-group-row";
import { ShowAll } from "@/app/institutions/institution-blocks";
import type { Seg } from "@/institutions/position-view";
import { allPairsText } from "@/institutions/position-words";
import { FS, GAP } from "@/app/home/home-scale";
import { withFrom } from "@/app/nav-back";

/** 처음부터 보이는 줄 수(옛 그림 아래 목록과 같은 8). */
export const MOVE_ROWS_SHOWN = 8;

export function InstitutionMoves(props: {
  title: string;
  help: string;
  rows: readonly { key: string; segs: { first: Seg[]; second: Seg[] } }[];
  mapHref: string;
  mapText: string;
  from: string;
}) {
  const [all, setAll] = useState(false);
  if (props.rows.length === 0) return null;
  const shown = all ? props.rows : props.rows.slice(0, MOVE_ROWS_SHOWN);
  return (
    <section id="moves" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>{props.title}</h2>
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 4px", lineHeight: 1.5 }}>{props.help}</p>
      <div id="moves-rows">
        {shown.map((r) => <MoveGroupRow key={r.key} segs={r.segs} from={props.from} />)}
      </div>
      {props.rows.length > MOVE_ROWS_SHOWN && (
        <ShowAll n={props.rows.length} unit="편" open={all} onToggle={() => setAll(!all)} controls="moves-rows" text={allPairsText(props.rows.length, all)} />
      )}
      <p style={{ fontSize: FS[0], margin: "4px 0 0" }}>
        <a href={withFrom(props.mapHref, props.from)} style={{ color: "var(--link)", textDecoration: "none" }}>{props.mapText}</a>
      </p>
    </section>
  );
}
