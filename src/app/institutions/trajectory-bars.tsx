// 해마다 막대(기관 스펙 §17.4 — 옛 "연도별 궤적" ⑤) — 해(오름) × 앵커 조각(키 anchorId). 폭은 편수 비례, 색은 **앵커 hue**(areaMeta — 앵커 position
// 팔레트, 새 색 발명 금지). areaMeta에 없는 조각(잔여 "residual")은 테마 회색 var(--muted)로 떨어뜨리고 범례에서는 "그 밖의 영역"이라 부른다.
// 호버 전용 정보는 없다(감사 §2-2 — 영역 이름이 title에만 있어 터치에서 안 보였다): 막대 아래 **범례 글**이 영역마다 색 · 이름 · 편수를 말하고,
// 줄마다 그 해의 편수와 영역별 수를 글(aria-label)로 든다. 묶음은 첫째 목록(그 범위의 "X가 소속으로 적힌 논문")과 같다 — 머리 수와 같은 셈.
// 0건이면 null — 빈 틀은 정보가 없다(EntityLinkCards와 같은 판단).

import { cmpStr } from "@/lib/cmp";
import type { InstitutionDetail } from "@/classify/lens-queries";
import { anchorInks } from "@/graph/light-color";
import { anchorGlowLayer, anchorGlowInk } from "@/app/anchor-star";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import { OTHER_AREA, barsTitle, papersCount } from "@/institutions/position-words";

type Cell = InstitutionDetail["trajectory"][number];

export function TrajectoryBars(props: { name: string; trajectory: readonly Cell[]; areaMeta: InstitutionDetail["areaMeta"] }) {
  const { trajectory, areaMeta } = props;
  if (trajectory.length === 0) return null;

  const byYear = new Map<string, Cell[]>();
  for (const c of trajectory) byYear.set(c.year, [...(byYear.get(c.year) ?? []), c]);
  const years = [...byYear.keys()].sort(cmpStr);
  const totalOf = (y: string) => byYear.get(y)!.reduce((s, c) => s + c.count, 0);
  const max = Math.max(...years.map(totalOf));
  const hueOf = (area: string) => areaMeta[area]?.hue ?? "var(--muted)";
  const nameOf = (area: string) => areaMeta[area]?.name ?? OTHER_AREA;
  const order = (a: string, b: string) => (areaMeta[a]?.position ?? 99) - (areaMeta[b]?.position ?? 99) || cmpStr(a, b);
  // 범례 — 영역마다 모든 해의 합(앵커 순서 · 그 밖은 끝)
  const legend = new Map<string, number>();
  for (const c of trajectory) legend.set(c.area, (legend.get(c.area) ?? 0) + c.count);
  const legendAreas = [...legend.keys()].sort(order);

  return (
    <section style={{ marginTop: GAP.block }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>{barsTitle(props.name)}</h2>
      {years.map((y) => {
        const cells = [...byYear.get(y)!].sort((a, b) => order(a.area, b.area));
        const total = totalOf(y);
        const said = `${y}년 ${papersCount(total)} — ${cells.map((c) => `${nameOf(c.area)} ${papersCount(c.count)}`).join(", ")}`;
        return (
          <div key={y} role="img" aria-label={said} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
            <span style={{ fontSize: FS[0], color: "var(--muted)", width: 40, flex: "0 0 auto" }}>{y}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ position: "relative", display: "flex", width: `${(total / max) * 100}%`, height: 12 }}>
                {/* 번짐 층 — 같은 조각을 앵커 색 그대로 흐리게(몸 아래) */}
                <span aria-hidden style={anchorGlowLayer(3)}>
                  {cells.map((c) => <span key={c.area} style={{ flex: c.count, background: anchorGlowInk(hueOf(c.area)) }} />)}
                </span>
                {/* 몸 — 또렷한 중간 색 조각 */}
                <span aria-hidden style={{ position: "relative", display: "flex", width: "100%", height: "100%", borderRadius: 3, overflow: "hidden" }}>
                  {cells.map((c) => <span key={c.area} style={{ flex: c.count, background: anchorInks(hueOf(c.area)).mid }} />)}
                </span>
              </span>
            </span>
            <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>{papersCount(total)}</span>
          </div>
        );
      })}
      {/* 범례 글 — 색 조각과 이름·편수(호버 없이 읽힌다) */}
      <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: FS[0], color: "var(--muted)" }}>
        {legendAreas.map((a) => (
          <li key={a} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span aria-hidden style={{ width: 10, height: 10, borderRadius: 2, background: anchorInks(hueOf(a)).mid, flex: "0 0 auto" }} />
            <span><span style={{ color: "var(--text)" }}>{nameOf(a)}</span> {papersCount(legend.get(a)!)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
