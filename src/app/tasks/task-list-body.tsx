import Link from "next/link";
import type { TaskTreeArea, TaskTreeItem } from "@/classify/lens-queries";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import {
  AnchorRail,
  AnchorSectionHead,
  SectionRows,
  sortSectionRows,
  type AnchorChip,
  type SectionView,
} from "@/app/anchor-sections";

// /tasks 본문(E-3 §4 · 앵커 묶음 · 앵커 절 공용 부품 2026-09-25): 앵커 절(sticky 머리) → 2편 이상 태스크 행(이름·편수·대표작)
// → 절 끝 1편 태스크 접힘 줄 · 잔여 절 꼬리. /concepts와 같은 부품(anchor-sections.tsx) — 레일·칩 줄·절당 SECTION_ROW_LIMIT행·
// ?sort=recent(최근 연도)·?all=1(1편도 행으로). 공통 칩은 없다(공통 절은 개념만). 행 클릭 = /tasks/[slug].

const BASE = "/tasks";
const muted: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };

function TaskRow({ t }: { t: TaskTreeItem }) {
  return (
    <Link href={`/tasks/${t.slug}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 10,
          padding: "0.45rem 0.4rem 0.45rem 17px",
          borderBottom: "1px solid var(--border)",
          minWidth: 0,
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 500, color: "var(--text)", flex: "0 0 auto" }}>{t.name}</span>
        <span style={{ ...muted, flex: "0 0 auto" }}>{t.count}편</span>
        {t.topTitle && (
          <span
            style={{
              ...muted,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              flex: 1,
              minWidth: 0,
              textAlign: "right",
            }}
            title={t.topTitle}
          >
            {t.topTitle}
          </span>
        )}
      </div>
    </Link>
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

  return (
    <>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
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
          summary={[`태스크 ${totalTasks}개`, `2편 이상 ${multi}`, `논문 ${totalPapers}편`]}
        >
          {shown.length === 0 && <p style={{ color: "var(--muted)" }}>해당 앵커에 태스크가 없습니다.</p>}

          {shown.map((a) => {
            const listed = sortSectionRows(view.all ? a.tasks : a.tasks.filter((t) => t.count >= 2), view.sort, (t) => ({
              papers: t.count, year: t.lastYear, name: t.name,
            }));
            const singles = view.all ? [] : a.tasks.filter((t) => t.count === 1);
            return (
              <section key={a.key} style={{ marginBottom: 22 }}>
                <AnchorSectionHead hue={a.hue} name={a.name} meta={`태스크 ${a.tasks.length} · ${a.count}편`} />

                <SectionRows rows={listed} render={(t) => <TaskRow t={t} />} />

                {singles.length > 0 && (
                  <details style={{ padding: "0.4rem 0.4rem 0 17px", ...muted }}>
                    <summary style={{ cursor: "pointer" }}>1편 태스크 {singles.length}개</summary>
                    <div style={{ marginTop: 6, lineHeight: 1.7 }}>
                      {singles.map((t, i) => (
                        <span key={t.taskId}>
                          {i > 0 && ", "}
                          <Link href={`/tasks/${t.slug}`} style={{ color: "var(--link)", textDecoration: "none" }}>{t.name}</Link>
                        </span>
                      ))}
                    </div>
                  </details>
                )}
              </section>
            );
          })}
        </AnchorRail>
      )}
    </>
  );
}
