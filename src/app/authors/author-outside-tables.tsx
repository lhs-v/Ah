// 서재 밖 논문 표 2개 ⑦(저자 스펙 §9 · 결정 4 — 인용 상위 10 / 최근 2년 **두 표 분리**, 겹침은 양쪽 표시 + 마커).
// "서재 보유"는 저장하지 않는다 — authorDetail이 렌더 시 inArray 조인한 inLibraryPaperId를 링크로 세운다(페이지 = 뷰).
// "서재 밖 인용 상위 미보유 N편"은 문구뿐(자동 인제스트 없음 — §14 범위 밖). 캡션에 fetchedAt·truncated 안내.

import Link from "next/link";
import type { AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorDetail, AuthorOutsidePaperRow } from "@/classify/lens-queries";
import { withFrom } from "@/app/nav-back";
import { snapPaperUrl } from "@/app/authors/author-labels";
import { FS, FS_BADGE } from "@/app/home/home-scale";

function OutsideTable(props: { title: string; rows: AuthorOutsidePaperRow[]; backPath: string }) {
  const { title, rows, backPath } = props;
  const th: React.CSSProperties = { padding: "4px 8px" };
  const td: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
  return (
    <div style={{ marginTop: 10 }}>
      <h3 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 6px" }}>{title} · {rows.length}편</h3>
      {rows.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>없음</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: FS[0] }}>
            <thead>
              <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                <th style={th}>제목</th><th style={th}>연도</th><th style={th}>출처</th>
                <th style={{ ...th, textAlign: "right" }}>인용</th><th style={th}>서재 보유</th><th style={th}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.s2Id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td style={td}>
                    <a href={snapPaperUrl(r)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none" }}>{r.title}</a>
                  </td>
                  <td style={{ ...td, color: "var(--muted)" }}>{r.year ?? "—"}</td>
                  <td style={{ ...td, color: "var(--muted)" }}>{r.venue ?? "—"}</td>
                  <td style={{ ...td, textAlign: "right", color: "var(--muted)" }}>{r.citationCount != null ? r.citationCount.toLocaleString() : "—"}</td>
                  <td style={td}>
                    {r.inLibraryPaperId ? (
                      <Link href={withFrom(`/papers/${r.inLibraryPaperId}`, backPath)} style={{ color: "var(--link)", textDecoration: "none" }}>보유</Link>
                    ) : (
                      <span style={{ color: "var(--muted)" }}>—</span>
                    )}
                  </td>
                  <td style={{ ...td, color: "var(--muted)", whiteSpace: "nowrap" }}>{r.inTopCited && r.inRecent ? "상위·최근" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AuthorOutsideTables(props: { outside: AuthorDetail["outside"]; snapshot: AuthorProfileSnapshot | null; backPath: string }) {
  const { outside, snapshot, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>서재 밖 논문</h2>
      {outside == null || snapshot == null ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>서재 밖 논문 스냅샷이 아직 없습니다 — 저자 프로필 잡(매일 한 회차 · 잡 관리에서 [지금 실행]) 뒤에 채워집니다.</p>
      ) : (
        <>
          <OutsideTable title="인용 상위 10" rows={outside.topCited} backPath={backPath} />
          <OutsideTable title="최근 2년" rows={outside.recent} backPath={backPath} />
          <p style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: 8 }}>
            S2 스냅샷 {snapshot.fetchedAt.slice(0, 10)} 기준 · 서재 밖 인용 상위 미보유 {outside.topCited.filter((r) => r.inLibraryPaperId == null).length}편(자동 수집 없음)
            {snapshot.truncated && " · S2 응답이 1,000편에서 잘려 목록·겹침 판정이 불완전합니다"}
          </p>
        </>
      )}
    </section>
  );
}
