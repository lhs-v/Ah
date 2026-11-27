/**
 * 관측 일지(/graph/journal) 공용 조각 — 치수(home-scale에서 유도)·종류 글리프·주소·별 모양·범례·계보 줄 계산.
 * 서버 컴포넌트 전용(클라 JS 없음). 색은 앵커 팔레트(별)와 CSS 변수만.
 */
import type { ReactNode } from "react";
import type { Journal, Session, Thread } from "@/journal/sessions";
import { KIND_GLYPH, KIND_NAME, KIND_ORDER } from "@/journal/glyphs";
import { JOURNAL_PATH, slotOf } from "@/graph/journal-lens";
import { withFrom } from "@/app/nav-back";
import { fmtAbs } from "@/app/format-time";
import { cmpStr } from "@/lib/cmp";
import { AnchorStar } from "@/app/anchor-star";
import {
  CTRL, DOT_D, FS_BADGE, GAP, LIST_TIME_W, RAIL_W, ROW_BAR_ALPHA, TABLE_ROW_H,
} from "@/app/home/home-scale";

// 주소·자리(slot)는 지도 관측 일지 렌즈와 한 벌(src/graph/journal-lens.ts), 종류 글리프·이름은 노드 카드 입장 줄과 한 벌(src/journal/glyphs.ts).
export { JOURNAL_PATH, slotOf, KIND_GLYPH, KIND_NAME, KIND_ORDER };

// ── 치수 — 전부 home-scale 표에서 유도(견주기 화면 규격: 본문 1120 · 여백 PAGE_PAD · 한 줄 행 TABLE_ROW_H 32 · 두 줄 행 LIST_ROW_H 48) ──
/** 날짜 칸 = 목록 행 시각 칸(LIST_TIME_W 56 — "10-21"이 한 세로줄로 선다). */
export const DATE_W = LIST_TIME_W;
/** 종류 글리프 칸 = 조작 버튼 한 변(CTRL 28 — FS[1] 글리프 하나). */
export const GLYPH_W = CTRL;
/** 질문 칸 = 레일 폭(RAIL_W 240 — 질문이 별밭 왼쪽의 레일 노릇). 넘치면 말줄임, 전문은 title. */
export const LABEL_W = RAIL_W;
/** 별 반지름 = 앵커 점 지름(DOT_D 8)의 절반 → 4. 한 줄 별 띠는 TABLE_ROW_H 32 안에 가운데 선다. */
export const STAR_R = DOT_D / 2;
/** 별 사이 = GAP.inner(요소 안 간격 8) → 피치 16(가로·세로 같은 값 — 넘치면 줄을 바꿔 격자로). 별밭 = 본문 − 날짜 − 글리프 − 질문 − 칸 사이
 *  (1088 − 56 − 28 − 240 − 24 = 740 → 한 줄 46개). 한 줄 별 띠는 높이 TABLE_ROW_H 32 안에 가운데 선다. */
export const STAR_GAP = GAP.inner;
/** 획 굵기(노트 전 테두리·다시 본 별 점선) — 배지 글자(FS_BADGE 11)의 획과 비슷한 무게. 지름 8 원에서 속이 비어 보이는 최소. */
export const STROKE = FS_BADGE / 8;
/** 안 열어 본 별의 불투명도 = 목록 행 앵커 막대가 "지금이 아닌" 행에 쓰는 값(ROW_BAR_ALPHA 0.6) — 흐림 한 단계는 한 값만. */
export const DIM_ALPHA = ROW_BAR_ALPHA;

/** 별 줄 최소 높이 = 한 줄 행(TABLE_ROW_H 32). */
export const STAR_LINE_H = TABLE_ROW_H;

/** 읽는 법 한 줄(시안 B 문장). */
export const READING_LINE =
  "위에서 아래로 거슬러, 내가 무엇을 물어서 무엇이 들어왔는지. 색이 한쪽으로만 몰리면 같은 자리만 보고 있다는 뜻이다.";
/** 지도와의 관계 한 줄(일지 2묶음 → 지도 UX 2026-10-23 §1) — 지도의 질문 목록·관측 기록 순회는 이 두루마리의 세션 자리(sN)를 같은 순서로 쓴다. */
export const MAP_LINE = "지도의 질문 목록과 관측 기록이 이 두루마리를 그대로 읽는다.";

export const starHref = (paperId: string) => withFrom(`/papers/${paperId}`, JOURNAL_PATH);
/** 세션 라벨 → 같은 페이지에서 그 행의 <details>를 열고 그 자리로(시안 방식). 이미 열려 있으면 닫는 주소. */
export const openHref = (slot: string, isOpen: boolean) => (isOpen ? `${JOURNAL_PATH}#${slot}` : `${JOURNAL_PATH}?open=${slot}#${slot}`);

/** 로컬 날짜 "YYYY-MM-DD" 둘 사이의 날 수. */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
/** 이 날 수를 넘는 공백은 행 사이에 "… N일 비어 있음" 한 줄. */
export const FOLD_DAYS = 7;

/** 질문 라벨의 title — "종류 · 이름"(대화 세션은 서로 다른 topic 전부(들어온 순, 최대 5) · 시작 시각) + 이유 전문(이름과 다를 때). */
export function labelTitle(s: Session): string {
  const head = s.kind === "chat"
    ? `${KIND_NAME.chat} · ${s.topics.length > 0 ? s.topics.join(" · ") : s.label} · ${fmtAbs(s.at)}`
    : `${KIND_NAME[s.kind]} · ${s.label}`;
  return `${head}${s.why && s.why !== s.label ? `\n${s.why}` : ""}`;
}

/** 세션 행 수 줄 — "n편 · 노트 n · 열어 봄 n(· 다시 본 n)(· 수집 n / 묶음 n)". 못 찾은 별은 링크라 화면이 따로 붙인다. */
export function tallyLine(s: Session): string {
  const parts = [`${s.papers.length}편`, `노트 ${s.papers.filter((p) => p.noteReady).length}`, `열어 봄 ${s.papers.filter((p) => p.visited).length}`];
  if (s.revisits.length > 0) parts.push(`다시 본 ${s.revisits.length}`);
  if (s.batch) parts.push(`수집 ${s.batch.collected} / 묶음 ${s.batch.size}`);
  return parts.join(" · ");
}

export type Lineage = { from: string; cite: number; revisit: number };
/** 계보 줄 재료 — 이 세션(to)으로 들어오는 실을 from 세션별로 합치고 큰 순 최대 max개 + 나머지 수. */
export function lineageOf(threads: readonly Thread[], to: string, max = 2): { shown: Lineage[]; more: number } {
  const by = new Map<string, Lineage>();
  for (const t of threads) {
    if (t.to !== to) continue;
    const l = by.get(t.from) ?? { from: t.from, cite: 0, revisit: 0 };
    l[t.kind] += t.n;
    by.set(t.from, l);
  }
  const all = [...by.values()].sort((x, y) => y.cite + y.revisit - (x.cite + x.revisit) || cmpStr(x.from, y.from));
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** 별 모양 — 노트 준비 전이면 테두리만, 안 열어 본 별은 흐리게(열어 본 별은 밝게 + 가운데 작은 점 — StarMark). */
export function starPaint(hue: string, noteReady: boolean, visited: boolean) {
  return {
    r: noteReady ? STAR_R : STAR_R - STROKE / 2,
    fill: noteReady ? hue : "none",
    stroke: hue,
    strokeWidth: noteReady ? 0 : STROKE,
    opacity: visited ? 1 : DIM_ALPHA,
  };
}

/** 별 하나(+ 열어 봄 점). 투명도만으로는 "열어 봄"이 약해서(시안 우려 5) 가운데 점을 더한다 — 채운 별은 배경색 점, 테두리 별은 앵커색 점. */
export function StarMark({ cx, cy, hue, noteReady, visited, className }: { cx: number; cy: number; hue: string; noteReady: boolean; visited: boolean; className?: string }) {
  const paint = starPaint(hue, noteReady, visited);
  return (
    <>
      <circle className={className} cx={cx} cy={cy} {...paint} />
      {visited && <circle cx={cx} cy={cy} r={STAR_R / 2} fill={noteReady ? "var(--bg)" : hue} pointerEvents="none" />}
    </>
  );
}

/** 다시 본 별 — 속이 빈 점선 원(그 별의 앵커색). 노트 전 별(실선 테두리)과 점선으로 갈린다. */
export function RevisitMark({ cx, cy, hue, className }: { cx: number; cy: number; hue: string; className?: string }) {
  return <circle className={className} cx={cx} cy={cy} r={STAR_R - STROKE / 2} fill="none" stroke={hue} strokeWidth={STROKE} strokeDasharray={`${STROKE * 2} ${STROKE}`} />;
}

/** 별 하나의 SVG 칸·범례·목록 줄 아이콘(별 지름 + 획 — 호버 테두리가 잘리지 않게). */
export const ICON = DOT_D + STROKE * 2;
export function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width={ICON} height={ICON} viewBox={`${-ICON / 2} ${-ICON / 2} ${ICON} ${ICON}`} style={{ verticalAlign: "middle" }} aria-hidden>
      {children}
    </svg>
  );
}
/** Icon의 가운데(viewBox가 원점 중심). */
const C = 0;

/** 페이지 스타일 — 호버는 CSS로만(클라 JS 없이). <details> 기본 삼각형은 글리프 칸이 대신한다.
 *  줄 칸(.jr-sum)은 넓은 칸 열(--jr-cols)과 좁은 칸 열(--jr-cols-n) 두 변수 — 목록 칸(.jr-list)이 600 아래면 질문 칸(240 고정)을 빼고
 *  별 줄(.jr-stars)을 질문 아래로 접는다(2026-11-27 Reflow: 320·360에서 별 칸이 0이 돼 "다시 본 N"이 62px 밖으로 밀렸다). */
export const JOURNAL_CSS = `
.jr-row > summary { list-style: none; cursor: pointer; }
.jr-row > summary::-webkit-details-marker { display: none; }
.jr-star { cursor: pointer; }
.jr-star:hover { stroke: var(--text); stroke-width: ${STROKE}px; opacity: 1; }
.jr-label { color: var(--text); text-decoration: none; }
.jr-label:hover { text-decoration: underline; }
.jr-list { container-type: inline-size; }
.jr-sum { display: grid; grid-template-columns: var(--jr-cols); }
@container (max-width: 599px) {
  .jr-sum { grid-template-columns: var(--jr-cols-n); }
  .jr-sum > .jr-stars { grid-column: 3 / -1; }
}
`;

export function Legend({ journal }: { journal: Journal }) {
  const present = new Set(journal.sessions.map((s) => s.kind));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: `${GAP.inner}px ${GAP.block}px`, fontSize: FS_BADGE, color: "var(--muted)" }}>
      <span>
        종류
        {KIND_ORDER.map((k) => (
          <span key={k} style={{ marginLeft: GAP.inner, whiteSpace: "nowrap", opacity: present.has(k) ? 1 : DIM_ALPHA }} title={present.has(k) ? undefined : "아직 이 종류의 세션은 없다"}>
            <b style={{ color: "var(--text)" }}>{KIND_GLYPH[k]}</b> {KIND_NAME[k]}
          </span>
        ))}
      </span>
      <span>
        앵커
        {journal.anchors.map((a) => (
          <span key={a.id} style={{ marginLeft: GAP.inner, whiteSpace: "nowrap" }}>
            <AnchorStar hue={a.hue} size={STAR_R * 2} style={{ verticalAlign: "middle" }} /> {a.name}
          </span>
        ))}
      </span>
      <span>
        별
        <span style={{ marginLeft: GAP.inner, whiteSpace: "nowrap" }}>
          <Icon><StarMark cx={C} cy={C} hue="var(--muted)" noteReady={false} visited={false} /></Icon> 노트 전
        </span>
        <span style={{ marginLeft: GAP.inner, whiteSpace: "nowrap" }} title="안 열어 본 별은 흐리다">
          <Icon><StarMark cx={C} cy={C} hue="var(--muted)" noteReady visited /></Icon> 열어 봄
        </span>
        <span style={{ marginLeft: GAP.inner, whiteSpace: "nowrap" }} title="이미 다른 세션의 별인 논문을 이 질문이 다시 가리켰다 — 원래 세션으로 간다">
          <Icon><RevisitMark cx={C} cy={C} hue="var(--muted)" /></Icon> 다시 봄
        </span>
      </span>
    </div>
  );
}
