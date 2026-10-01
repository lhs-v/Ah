import { db } from "@/db/client";
import { taskTree } from "@/classify/lens-queries";
import { loadPaperAnchors } from "@/anchors/load";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { AnchorRailMain, SORTS_WITHOUT_ANCHOR, readSectionView } from "@/app/anchor-sections";
import { TaskListBody } from "@/app/tasks/task-list-body";

// 분야 렌즈 /tasks (E-3 §4 · 앵커 묶음): 앵커 레일(넓은 화면)·칩 줄 + 앵커 절(색점·이름·편수) → Task 행(이름·편수·대표작) · 잔여 절 꼬리.
// ?anchor=<anchorId | residual> 필터(태스크 상세 "앵커 절 →" 딥링크 — 절이 비면 상세가 링크를 걸지 않는다 · R17 키) · ?sort=recent(열 머리 —
// 앵커 열이 없어 ?sort=anchor는 편수순으로 떨군다) · ?all=1.
// 감사 B5 A101: 서재와 같은 이름 ?anchor=로 통일 — 옛 ?area=는 한 사이클 읽기 호환(anchor-param.ts).
// 앵커 소속 로더는 여기서 1회 — 칩(소속 논문 0인 앵커도 흐린 칩으로)과 taskTree가 같은 뷰를 쓴다. 본문은 task-list-body.tsx.
export const dynamic = "force-dynamic";

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ anchor?: string; area?: string; sort?: string; all?: string }>;
}) {
  const view = readSectionView(await searchParams, SORTS_WITHOUT_ANCHOR);
  const anchorsView = await loadPaperAnchors(db);
  const tree = await taskTree(db, anchorsView);
  const anchors = anchorsView.anchors.map((a) => ({ id: a.id, name: a.name, hue: a.hue }));

  return (
    <AnchorRailMain>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭(nav Explore 1칸이 정면 진입로). */}
      <LensTabs current="fields" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("fields")}</h1>
      <TaskListBody tree={tree} anchors={anchors} view={view} />
    </AnchorRailMain>
  );
}
