import Link from "next/link";
import { db } from "@/db/client";
import { taskTree } from "@/classify/lens-queries";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { readAnchorParam } from "@/app/anchor-param";

// 분야 렌즈 /tasks (E-3 §4 · 앵커 묶음): 앵커 절(색점·이름·편수) → Task 행(이름·편수·대표작) · 잔여 절 꼬리.
// ?anchor=<anchorId | residual> 필터(태스크 상세 "앵커 절 →" 딥링크 — 절이 비면 상세가 링크를 걸지 않는다 · R17 키).
// 감사 B5 A101: 서재와 같은 이름 ?anchor=로 통일 — 옛 ?area=는 한 사이클 읽기 호환(anchor-param.ts).
// 행 클릭 = /tasks/[slug].
export const dynamic = "force-dynamic";

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ anchor?: string; area?: string }>;
}) {
  const areaFilter = readAnchorParam(await searchParams);

  const tree = await taskTree(db);
  const shown = areaFilter ? tree.filter((a) => a.key === areaFilter) : tree;
  const totalTasks = tree.reduce((s, a) => s + a.tasks.length, 0);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭(nav Explore 1칸이 정면 진입로). */}
      <LensTabs current="fields" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("fields")}</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재의 태스크를 앵커별로 모았습니다(어느 앵커에도 안 든 논문은 잔여).
        {areaFilter && (
          <Link href="/tasks" style={{ color: "var(--link)" }}>전체 보기 →</Link>
        )}
        <span style={{ marginLeft: "auto" }}>태스크 {totalTasks}개</span>
      </p>

      {tree.length === 0 && (
        <p style={{ color: "var(--muted)" }}>아직 태스크에 걸린 논문이 없습니다.</p>
      )}
      {tree.length > 0 && shown.length === 0 && (
        <p style={{ color: "var(--muted)" }}>해당 앵커에 태스크가 없습니다.</p>
      )}

      {shown.map((a) => (
        <section key={a.key} style={{ marginBottom: 22 }}>
          {/* 앵커 절 헤더: 색점 + 이름 + 편수 */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, paddingBottom: 4, borderBottom: "1px solid var(--border)" }}>
            <span aria-hidden style={{ width: 9, height: 9, borderRadius: 999, background: a.hue, flex: "0 0 auto" }} />
            <span style={{ fontSize: 15, fontWeight: 600, color: "var(--text)" }}>{a.name}</span>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{a.count}편</span>
          </div>

          {/* Task 행 목록 */}
          {a.tasks.map((t) => (
            <Link
              key={t.taskId}
              href={`/tasks/${t.slug}`}
              style={{ textDecoration: "none", color: "inherit", display: "block" }}
            >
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
                <span style={{ fontSize: 12, color: "var(--muted)", flex: "0 0 auto" }}>{t.count}편</span>
                {t.topTitle && (
                  <span
                    style={{
                      fontSize: 12,
                      color: "var(--muted)",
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
          ))}
        </section>
      ))}
    </main>
  );
}
