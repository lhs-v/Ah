// 궤적 막대 ⑤(기관 스펙 §8) — 연도(오름) × 앵커 조각(키 anchorId). 폭은 편수 비례, 색은 **앵커 hue**(areaMeta — 앵커 position
// 팔레트, 새 색 발명 금지). areaMeta에 없는 조각(잔여 "residual")은 테마 회색 var(--muted)·RESIDUAL_ANCHOR.name으로
// 떨어뜨린다: 팔레트에 없는 색을 지어내지 않으면서 "어느 앵커에도 안 든 몫"이 눈에 띄지 않게.
// 0건이면 null — 빈 틀은 정보가 없다(EntityLinkCards와 같은 판단).

import { cmpStr } from "@/lib/cmp";
import type { InstitutionDetail } from "@/classify/lens-queries";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { anchorInks } from "@/graph/light-color";
import { anchorGlowLayer, anchorGlowInk } from "@/app/anchor-star";
import { FS, FS_BADGE } from "@/app/home/home-scale";

/** note: 산하를 둔 기관 페이지에서 궤적이 이 기관 자신의 링크만 센다는 것을 머리에 적는다("직접 N편" — 프로필 스냅샷과 같은 묶음). */
export function TrajectoryBars(props: { trajectory: InstitutionDetail["trajectory"]; areaMeta: InstitutionDetail["areaMeta"]; note?: string }) {
  const { trajectory, areaMeta, note } = props;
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
  const nameOf = (area: string) => areaMeta[area]?.name ?? RESIDUAL_ANCHOR.name;

  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>연도별 궤적{note ? ` · ${note}` : ""}</h2>
      {years.map((y) => {
        // 조각 순서도 결정론: 앵커 position 오름 → 키 오름(잔여는 뒤).
        const cells = [...byYear.get(y)!].sort(
          (a, b) => (areaMeta[a.area]?.position ?? 99) - (areaMeta[b.area]?.position ?? 99) || cmpStr(a.area, b.area),
        );
        const total = totalOf(y);
        return (
          <div key={y} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
            <span style={{ fontSize: FS[0], color: "var(--muted)", width: 40, flex: "0 0 auto" }}>{y}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ position: "relative", display: "flex", width: `${(total / max) * 100}%`, height: 12 }}>
                {/* 번짐 층 — 같은 조각을 앵커 색 그대로 흐리게(몸 아래) */}
                <span aria-hidden style={anchorGlowLayer(3)}>
                  {cells.map((c) => <span key={c.area} style={{ flex: c.count, background: anchorGlowInk(hueOf(c.area)) }} />)}
                </span>
                {/* 몸 — 또렷한 중간 색 조각 */}
                <span style={{ position: "relative", display: "flex", width: "100%", height: "100%", borderRadius: 3, overflow: "hidden" }}>
                  {cells.map((c) => (
                    <span key={c.area} title={`${nameOf(c.area)} ${c.count}편`} style={{ flex: c.count, background: anchorInks(hueOf(c.area)).mid }} />
                  ))}
                </span>
              </span>
            </span>
            <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>{total}편</span>
          </div>
        );
      })}
    </section>
  );
}
