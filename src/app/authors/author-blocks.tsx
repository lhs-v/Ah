"use client";

/**
 * 저자 페이지의 목록 블록 둘(기관 스펙 §17.4 저자 · 2단계) — 행은 기관 페이지 논문 행과 한 꼴(해 · 제목(두 줄까지) / 둘째 줄 — institution-blocks PaperRow).
 *   - 서재 논문: 둘째 줄 `그때 University of Amsterdam · 1저자 · Jimmy Ba와`(재료 institutions/position-view.ts authorPaperRows — 공저자 칩 벽 대신
 *     함께 쓴 사람 하나 + 수. 옛 행은 칩 묶음이 줄지 않아 460에서 화면 밖으로 나갔다 — 감사 §2-3). 20편 뒤로 `N편 모두 보기 ▾`.
 *   - 대표 논문(Semantic Scholar 기준): 머리 곁말(받은 날 · 논문 · 인용 · h-index) + 세로 고르기 둘(인용이 많은 논문 · 올해와 작년에 나온 논문 —
 *     §17.1 규칙 5) + 같은 행(서재에 있으면 서재 논문 페이지 · `서재에 있음`, 없으면 원문 ↗).
 * 고르기·펼침은 이 화면 안의 상태다(주소를 바꾸지 않는다).
 */
import { useState } from "react";
import { ChoiceList } from "@/app/position-line";
import { PaperRow, ShowAll } from "@/app/institutions/institution-blocks";
import type { AuthorPaperRowView } from "@/institutions/position-view";
import type { RepresentativeRow } from "@/app/authors/author-view";
import { FS, GAP } from "@/app/home/home-scale";

/** 서재 논문 앞 몇 편(기관 페이지 논문 목록과 같은 20). */
export const AUTHOR_PAPERS_SHOWN = 20;

const H2: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };

export function AuthorLibraryPapers(props: { title: string; rows: readonly AuthorPaperRowView[]; empty: string; from: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? props.rows : props.rows.slice(0, AUTHOR_PAPERS_SHOWN);
  return (
    <section id="papers" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
      <h2 style={H2}>{props.title}</h2>
      <div id="author-papers-rows">
        {props.rows.length === 0
          ? <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{props.empty}</p>
          : shown.map((r) => <PaperRow key={r.paperId} row={r} from={props.from} />)}
      </div>
      {props.rows.length > AUTHOR_PAPERS_SHOWN && (
        <ShowAll n={props.rows.length} unit="편" open={all} onToggle={() => setAll(!all)} controls="author-papers-rows" />
      )}
    </section>
  );
}

export function AuthorRepresentativePapers(props: {
  title: string;
  /** 머리 곁말(Semantic Scholar 기준 · 받은 날 · 지표) */
  caption: string;
  notes: readonly string[];
  topLabel: string;
  top: readonly RepresentativeRow[];
  /** 올해와 작년 — 라벨이 없으면(받은 날을 모름) 고르기 없이 인용 목록만 */
  recentLabel: string | null;
  recent: readonly RepresentativeRow[];
  /** 스냅샷이 없을 때의 한 줄(있으면 null) */
  empty: string | null;
  from: string;
}) {
  const [list, setList] = useState<"top" | "recent">("top");
  const hasRecent = props.recentLabel != null && props.recent.length > 0;
  const rows = list === "recent" && hasRecent ? props.recent : props.top;
  return (
    <section id="representative" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
      <h2 style={H2}>{props.title}</h2>
      {props.empty != null ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{props.empty}</p>
      ) : (
        <>
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", lineHeight: 1.5 }}>{props.caption}</p>
          {hasRecent ? (
            <ChoiceList
              label="대표 논문 고르기"
              options={[{ key: "top" as const, text: props.topLabel }, { key: "recent" as const, text: props.recentLabel! }]}
              value={list}
              onChange={setList}
            />
          ) : (
            <p style={{ fontSize: FS[0], color: "var(--text)", margin: "0 0 8px" }}>{props.topLabel}</p>
          )}
          {rows.map((r) => (
            <PaperRow key={r.key} row={{ paperId: r.key, year: r.year, title: r.title, href: r.href, second: r.second, external: r.external }} from={props.from} />
          ))}
          {props.notes.map((n) => <p key={n} style={{ fontSize: FS[0], color: "var(--muted)", margin: "8px 0 0" }}>{n}</p>)}
        </>
      )}
    </section>
  );
}
