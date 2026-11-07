/**
 * 시안 비교용 옛 계보 배치(2026-11-07 겹침 개선) — 지도의 `겹침 개선` 토글을 끈 쪽이 쓴다. 사용자가 새 배치를 고르면 이 파일째 지운다.
 * 코드는 개선 전 singularity.ts buildSectors·assignAngles 그대로다(고치지 않는다 — 비교의 기준).
 */
import { cmpStr } from "@/lib/cmp";
import type { SectorSpan } from "./singularity";

const GAP = (2 * Math.PI) / 180;
const MIN_SPAN = (4 * Math.PI) / 180;

export function buildSectorsLegacy(
  areaOrder: string[],
  tasks: Map<string, { areaName: string; count: number }>,
): { areas: Map<string, SectorSpan>; tasks: Map<string, SectorSpan> } {
  const byArea = new Map<string, { slug: string; count: number }[]>();
  for (const a of areaOrder) byArea.set(a, []);
  for (const [slug, t] of tasks) byArea.get(t.areaName)?.push({ slug, count: t.count });
  for (const list of byArea.values()) list.sort((a, b) => b.count - a.count || cmpStr(a.slug, b.slug));
  const totalCount = Math.max(1, [...tasks.values()].reduce((s, t) => s + t.count, 0));
  const avail = Math.PI * 2 - GAP * areaOrder.length;
  const taskCount = tasks.size;
  const effectiveMin = taskCount * MIN_SPAN > avail ? avail / taskCount : MIN_SPAN;
  const rawSpans = new Map<string, number>();
  for (const [slug, t] of tasks) rawSpans.set(slug, (t.count / totalCount) * avail);
  const deficit = [...rawSpans].reduce((s, [, w]) => s + Math.max(0, effectiveMin - w), 0);
  const surplusTotal = [...rawSpans].reduce((s, [, w]) => s + Math.max(0, w - effectiveMin), 0) || 1;
  const spanOf = (slug: string) => {
    const w = rawSpans.get(slug)!;
    return w < effectiveMin ? effectiveMin : w - (deficit * (w - effectiveMin)) / surplusTotal;
  };
  const areas = new Map<string, SectorSpan>();
  const taskSectors = new Map<string, SectorSpan>();
  let cursor = -Math.PI / 2;
  for (const a of areaOrder) {
    const list = byArea.get(a)!;
    const areaStart = cursor;
    for (const { slug } of list) {
      const span = spanOf(slug);
      taskSectors.set(slug, { start: cursor, span, areaName: a });
      cursor += span;
    }
    areas.set(a, { start: areaStart, span: cursor - areaStart, areaName: a });
    cursor += GAP;
  }
  return { areas, tasks: taskSectors };
}

export function assignAnglesLegacy(
  nodes: { id: string; taskSlug: string; year: number; title: string }[],
  parents: Map<string, { id: string; grade: number }[]>,
  taskSectors: Map<string, SectorSpan>,
): Map<string, number> {
  const angles = new Map<string, number>();
  const byTask = new Map<string, typeof nodes>();
  for (const n of nodes) {
    if (!byTask.has(n.taskSlug)) byTask.set(n.taskSlug, []);
    byTask.get(n.taskSlug)!.push(n);
  }
  for (const [slug, list] of byTask) {
    const sec = taskSectors.get(slug);
    if (!sec) continue;
    list.sort((a, b) => cmpStr(a.title, b.title));
    list.forEach((n, i) => angles.set(n.id, sec.start + ((i + 0.5) / list.length) * sec.span));
  }
  for (let iter = 0; iter < 3; iter++) {
    for (const n of nodes) {
      const ps = parents.get(n.id);
      const sec = taskSectors.get(n.taskSlug);
      if (!ps?.length || !sec) continue;
      let wsum = 0, sx = 0, sy = 0;
      for (const p of ps) {
        const pa = angles.get(p.id);
        if (pa == null) continue;
        const w = Math.max(1, p.grade);
        wsum += w; sx += Math.cos(pa) * w; sy += Math.sin(pa) * w;
      }
      if (!wsum) continue;
      const target = Math.atan2(sy / wsum, sx / wsum);
      const clamped = Math.min(Math.max(target, sec.start), sec.start + sec.span);
      angles.set(n.id, (angles.get(n.id)! + clamped) / 2);
    }
  }
  return angles;
}
