import RowLink from "@/app/row-link";
import type { TaskTreeArea, TaskTreeItem } from "@/classify/lens-queries";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import {
  AnchorRail,
  AnchorSectionHead,
  ListHead,
  SectionRows,
  sectionHref,
  sortColumns,
  sortSectionRows,
  lensRow,
  type AnchorChip,
  type LensNarrow,
  type SectionView,
} from "@/app/anchor-sections";
import { FS } from "@/app/home/home-scale";

// /tasks 본문(E-3 §4 · 앵커 묶음 · 앵커 절 공용 부품 2026-09-25 · 목록 UX 2026-10-01): 열 머리(이름·편수·연도·대표작 — 정렬 링크·
// "1편 포함" 토글) → 앵커 절(sticky 머리) → 2편 이상 태스크 행 → 절 끝 1편 태스크 접힘 줄 · 잔여 절 꼬리. /concepts와 같은 부품
// (anchor-sections.tsx) — 레일(필터만)·칩 줄·전체 화면 절당 SECTION_ROW_LIMIT행 + "모두 보기 →"(필터 화면은 캡 없음)·?sort=recent·?all=1.
// 앵커 열은 없다 — 태스크는 절 = 앵커 단일 소속(page.tsx가 SORTS_WITHOUT_ANCHOR로 읽는다). 공통 칩은 없다(공통 절은 개념만). 행 클릭 = /tasks/[slug].

const BASE = "/tasks";
const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
const ellipsis: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };
// 칸: 이름 · 편수 · 연도(링크 논문 최근 게재 연도) · 대표작 — 열 머리와 같은 격자.
const ROW_COLUMNS = "minmax(0, 1.3fr) 40px 44px minmax(0, 2fr)";
/** 좁은 칸(600 아래 — 460 폴드 커버) — 연도를 접고 이름 칸을 넓힌다(대표작 칸은 남긴다 — 열 머리의 "1편 포함"이 그 칸에 선다). */
const NARROW: LensNarrow = { cols: "minmax(0, 1.6fr) 40px minmax(0, 1fr)", hide: [3] };
const ROW_LENS = lensRow(ROW_COLUMNS, NARROW);
const HEAD_PAD = "0 0.4rem 0 17px";

function TaskRow({ t }: { t: TaskTreeItem }) {
  return (
    <RowLink href={`/tasks/${t.slug}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
      <div
        className={ROW_LENS.className}
        style={{
          ...ROW_LENS.style, alignItems: "baseline", columnGap: 10,
          padding: "0.45rem 0.4rem 0.45rem 17px", borderBottom: "1px solid var(--border)",
        }}
      >
        <span style={{ ...ellipsis, fontSize: FS[0], fontWeight: 500, color: "var(--text)" }} title={t.name}>{t.name}</span>
        <span style={{ ...muted, textAlign: "right" }}>{t.count}편</span>
        <span style={{ ...muted, fontVariantNumeric: "tabular-nums" }}>{t.lastYear ?? "—"}</span>
        <span style={{ ...ellipsis, ...muted, textAlign: "right" }} title={t.topTitle ?? undefined}>{t.topTitle ?? ""}</span>
      </div>
    </RowLink>
  );
}

export function TaskListBody(props: { tree: TaskTreeArea[]; anchors: { id: string; name: string; hue: string }[]; view: SectionView }) {
  const { tree, anchors, view } = props;
  const shown = view.anchor ? tree.filter((a) => a.key === view.anchor) : tree;
  // 한 태스크가 두 절에 설 수 있다(소속은 논문 단위 — A2) — 개수는 절별 행 수의 합(기존 "태스크 N개"와 같은 셈).
  const totalTasks = tree.reduce((s, a) => s + a.tasks.length, 0);
  const multi = tree.reduce((s, a) => s + a.tasks.filter((t) => t.count >= 2).length, 0);
  // 절은 논문 단위로 겹치지 않는다(앵커 하나 또는 잔여) — 절 편수 합 = 태스크에 걸린 논문 distinct.
  const totalPapers = tree.reduce((s, a) => s + a.count, 0);
  const byKey = new Map(tree.map((a) => [a.key, a] as const));
  const chipOf = (key: string, name: string, hue: string): AnchorChip => {
    const a = byKey.get(key);
    return { key, name, hue, count: a?.tasks.length ?? 0, papers: a?.count ?? 0 };
  };
  const chips: AnchorChip[] = [
    ...anchors.map((a) => chipOf(a.id, a.name, a.hue)),
    chipOf(RESIDUAL_ANCHOR.key, RESIDUAL_ANCHOR.name, RESIDUAL_ANCHOR.hue),
  ];
  const col = sortColumns(view, anchors);

  return (
    <>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
        내 서재의 태스크를 앵커별로 모았습니다(어느 앵커에도 안 든 논문은 잔여).
      </p>

      {tree.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>아직 태스크에 걸린 논문이 없습니다.</p>
      ) : (
        <AnchorRail
          basePath={BASE}
          view={view}
          total={totalTasks}
          totalPapers={totalPapers}
          chips={chips}
          anchorCount={anchors.length}
          stats={[{ label: "태스크", value: totalTasks }, { label: "2편 이상", value: multi }, { label: "논문", value: totalPapers }]}
        >
          {shown.length === 0 && <p style={{ color: "var(--muted)" }}>해당 앵커에 태스크가 없습니다.</p>}
          <div className="lens-rows">
          {shown.length > 0 && (
            <ListHead
              basePath={BASE}
              view={view}
              columns={ROW_COLUMNS}
              narrow={NARROW}
              padding={HEAD_PAD}
              cells={[{ label: "이름" }, col.papers, col.year, { label: "대표작", align: "right" }]}
              allToggle
            />
          )}

          {shown.map((a) => {
            const listed = sortSectionRows(view.all ? a.tasks : a.tasks.filter((t) => t.count >= 2), view.sort, (t) => ({
              papers: t.count, year: t.lastYear, name: t.name,
            }));
            const singles = view.all ? [] : a.tasks.filter((t) => t.count === 1);
            return (
              <section key={a.key} style={{ marginBottom: 22 }}>
                <AnchorSectionHead hue={a.hue} name={a.name} meta={`태스크 ${a.tasks.length} · ${a.count}편`} />

                <SectionRows
                  rows={listed}
                  render={(t) => <TaskRow t={t} />}
                  more={view.anchor == null ? { href: sectionHref(BASE, view, { anchor: a.key }), label: `${a.name} 태스크 ${listed.length}개 모두 보기` } : undefined}
                />

                {singles.length > 0 && (
                  <details style={{ padding: "0.4rem 0.4rem 0 17px", ...muted }}>
                    <summary style={{ cursor: "pointer" }}>1편 태스크 {singles.length}개</summary>
                    <div style={{ marginTop: 6, lineHeight: 1.7 }}>
                      {singles.map((t, i) => (
                        <span key={t.taskId}>
                          {i > 0 && ", "}
                          <RowLink href={`/tasks/${t.slug}`} style={{ color: "var(--link)", textDecoration: "none" }}>{t.name}</RowLink>
                        </span>
                      ))}
                    </div>
                  </details>
                )}
              </section>
            );
          })}
          </div>
        </AnchorRail>
      )}
    </>
  );
}
