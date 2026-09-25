// 엔티티 상세 → 엔티티 지도(감사 B5 A109 — 저자·기관 상세에서 지도로 가는 역방향 링크가 없었다).
// 목적지는 지도 엔티티 모드의 해당 렌즈(entityUrl — 지도가 쓰는 URL 조각 한 벌). 지도는 캔버스 페이지라 <a>(하드 네비 —
// concept-header "지도에서" 링크와 같은 문법). ?from=으로 지도의 ←가 이 상세로 돌아온다.
// 한계: 엔티티 모드에는 아직 focus 시딩이 없어 그 저자·기관을 골라 두지는 못한다(렌즈까지만 연다).
import { entityUrl } from "@/app/graph/entity-map-ui";
import { withFrom } from "@/app/nav-back";
import type { Lens } from "@/entity-map/types";

export function EntityMapLink({ lens, from }: { lens: Lens; from: string }) {
  const href = withFrom(`/graph?${entityUrl(lens, "time").toString()}`, from);
  return (
    <a href={href} title={lens === "author" ? "엔티티 지도 — 저자 렌즈" : "엔티티 지도 — 기관 렌즈"} style={{ color: "var(--link)", textDecoration: "none" }}>
      지도에서 보기 →
    </a>
  );
}
