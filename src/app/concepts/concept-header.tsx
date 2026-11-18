import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { createdByLabel } from "@/app/entity-labels";
import { fmtDate } from "@/app/format-time";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo } from "@/curate/history";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { eulreul } from "@/lib/ko-particle";

// 개념 페이지 ① 헤더(§4): 이름·풀네임·별칭·편수·도입연도 + 계보 한 줄 + "이 논문에서만" 배지 + 지도 링크.
// 지도 링크(지도 보기 구조 2026-11-18 — 개념 탭을 걷었다): 개념 모드 전체가 아니라 이 개념을 쓴 별만 켜는 찾기(/graph?concept=<slug>)로 간다.
// 배지의 술어는 파생이다(§2.3 — 스키마 없음): 링크 편수 = detail.usage.length.
export function ConceptHeader(props: { detail: ConceptDetail; lineage: ConceptLineageInfo }) {
  const { detail, lineage } = props;
  const backPath = `/concepts/${detail.slug}`;
  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: FS[1] }}>{detail.name}</h1>
        {detail.fullName && detail.fullName !== detail.name && <span style={muted}>{detail.fullName}</span>}
        {detail.introducedYear != null && <span style={muted}>· {detail.introducedYear} 도입</span>}
        <span style={muted}>· {detail.usage.length}편 사용</span>
        {detail.usage.length === 1 && (
          <span style={{ fontSize: FS_BADGE, color: "var(--accent-gold)", border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px" }}>
            이 논문에서만
          </span>
        )}
      </div>
      {detail.aliases.length > 0 && (
        <div style={{ ...muted, marginTop: 4 }}>별칭: {detail.aliases.join(" · ")}</div>
      )}
      <div style={{ ...muted, marginTop: 4 }}>
        {lineage.firstPaper && (
          <>
            처음:{" "}
            <Link href={withFrom(`/papers/${lineage.firstPaper.id}`, backPath)} style={{ color: "var(--link)", textDecoration: "none" }}>
              {lineage.firstPaper.title ?? "(제목 없음)"}
            </Link>
            {" · "}
          </>
        )}
        {createdByLabel(lineage.createdBy)} · {fmtDate(lineage.createdAt)}
      </div>
      <div style={{ marginTop: 10 }}>
        <a
          href={withFrom(`/graph?concept=${encodeURIComponent(detail.slug)}`, backPath)}
          style={{ display: "inline-block", fontSize: FS[0], color: "var(--accent-teal)", border: "1px solid #2a5a58", borderRadius: 999, padding: "4px 14px", textDecoration: "none" }}
        >
          지도에서 {detail.name}{eulreul(detail.name)} 쓴 별 보기 →
        </a>
      </div>
    </>
  );
}
