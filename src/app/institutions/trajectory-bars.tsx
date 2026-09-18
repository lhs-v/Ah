// 궤적 막대 ⑤(기관 스펙 §8) — 연도(오름) × 내 Area 조각. 폭은 편수 비례, 색은 **my_areas.hue**를 그대로 쓴다
// (새 색 발명 금지 — lens-queries 머리주석). areaMeta에 없는 영역(misc·미매핑)은 테마 회색 var(--muted)로
// 떨어뜨린다: 팔레트에 없는 색을 지어내지 않으면서 "분류 안 된 몫"이 눈에 띄지 않게.
// 0건이면 null — 빈 틀은 정보가 없다(EntityLinkCards와 같은 판단).

import type { InstitutionDetail } from "@/classify/lens-queries";

export function TrajectoryBars(props: { trajectory: InstitutionDetail["trajectory"]; areaMeta: InstitutionDetail["areaMeta"] }) {
  const { trajectory, areaMeta } = props;
  if (trajectory.length === 0) return null;

  const byYear = new Map<string, InstitutionDetail["trajectory"]>();
  for (const c of trajectory) {
    const list = byYear.get(c.year) ?? [];
    list.push(c);
    byYear.set(c.year, list);
  }
  const years = [...byYear.keys()].sort();
  const totalOf = (y: string) => byYear.get(y)!.reduce((s, c) => s + c.count, 0);
  const max = Math.max(...years.map(totalOf));
  const hueOf = (area: string) => areaMeta[area]?.hue ?? "var(--muted)";
  const nameOf = (area: string) => areaMeta[area]?.name ?? "기타";

  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>연도별 궤적</h2>
      {years.map((y) => {
        // 조각 순서도 결정론: my Area position 오름 → slug 오름(미매핑은 뒤).
        const cells = [...byYear.get(y)!].sort(
          (a, b) => (areaMeta[a.area]?.position ?? 99) - (areaMeta[b.area]?.position ?? 99) || a.area.localeCompare(b.area),
        );
        const total = totalOf(y);
        return (
          <div key={y} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
            <span style={{ fontSize: 12, color: "var(--muted)", width: 40, flex: "0 0 auto" }}>{y}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "flex", width: `${(total / max) * 100}%`, height: 12, borderRadius: 3, overflow: "hidden" }}>
                {cells.map((c) => (
                  <span key={c.area} title={`${nameOf(c.area)} ${c.count}편`} style={{ flex: c.count, background: hueOf(c.area) }} />
                ))}
              </span>
            </span>
            <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{total}편</span>
          </div>
        );
      })}
    </section>
  );
}
