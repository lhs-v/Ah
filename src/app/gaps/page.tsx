import { db } from "@/db/client";
import { citationGaps } from "@/citations/gaps";
import { CollectButton } from "@/app/collect-button";
import { backLabel, backTarget } from "@/app/nav-back";
import { clampInline } from "@/app/ui";

export const dynamic = "force-dynamic";

export default async function GapsPage(props: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await props.searchParams;
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — 무효/부재면 서재 폴백.
  const back = backTarget(from, "/library");
  const gaps = await citationGaps(db, 50);

  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <a href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</a>
      </p>
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>인용 빈틈</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
        코퍼스 논문들이 공통으로 인용하지만 아직 수집되지 않은 논문입니다.
      </p>
      {gaps.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>아직 빈틈이 없습니다 — 참고문헌 데이터가 쌓이면 여기로 옵니다.</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: "2px solid var(--border)", color: "var(--muted)", textAlign: "left" }}>
              <th style={{ padding: "4px 8px" }}>#</th>
              <th style={{ padding: "4px 8px" }}>제목</th>
              <th style={{ padding: "4px 8px" }}>인용수</th>
              <th style={{ padding: "4px 8px" }}>코퍼스 인용</th>
              <th style={{ padding: "4px 8px" }}></th>
            </tr>
          </thead>
          <tbody>
            {gaps.map((g, i) => {
              const isCollectable = g.citedArxivId != null || g.citedOpenAccessPdfUrl != null;
              return (
                <tr
                  key={g.citedS2Id ?? g.citedArxivId ?? i}
                  style={{ borderBottom: "1px solid var(--border)" }}
                >
                  <td style={{ padding: "6px 8px", color: "var(--muted)" }}>{i + 1}</td>
                  {/* G-2b 클램프 2규칙: 제목=1줄 ellipsis+title 툴팁(긴 제목이 표 행을 다단으로 키우던 지점). */}
                  <td style={{ padding: "6px 8px", maxWidth: 380 }}>
                    <span style={{ color: "var(--text)", display: "block", ...clampInline }} title={g.citedTitle ?? undefined}>
                      {g.citedTitle ?? "(제목 없음)"}
                      {g.citedYear != null && (
                        <span style={{ color: "var(--muted)", marginLeft: 4 }}>({g.citedYear})</span>
                      )}
                    </span>
                  </td>
                  <td style={{ padding: "6px 8px", color: "var(--muted)" }}>
                    {g.citedCitationCount != null
                      ? g.citedCitationCount.toLocaleString()
                      : "—"}
                  </td>
                  <td style={{ padding: "6px 8px", color: "var(--accent-teal)" }}>
                    {g.citers}편
                  </td>
                  <td style={{ padding: "6px 8px" }}>
                    {isCollectable && (
                      <CollectButton
                        input={{
                          s2Id: g.citedS2Id,
                          arxivId: g.citedArxivId,
                          title: g.citedTitle,
                          openAccessPdfUrl: g.citedOpenAccessPdfUrl,
                        }}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}
