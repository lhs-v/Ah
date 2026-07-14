import { db } from "@/db/client";
import { topAuthors } from "@/graph/top-authors";
import { LANES } from "@/graph/lanes";
import { laneHue } from "@/graph/view3";
import type { TopAuthorRow } from "@/graph/top-authors";

export const dynamic = "force-dynamic";

function AuthorTable({ rows }: { rows: TopAuthorRow[] }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
      <thead>
        <tr style={{ color: "#61708f", textAlign: "left", borderBottom: "1px solid #e2e5ec" }}>
          <th style={{ padding: "4px 8px", width: 32 }}>#</th>
          <th style={{ padding: "4px 8px" }}>이름</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>논문 수</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>h-index</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>총 인용</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={row.authorId} style={{ borderBottom: "1px solid #f0f2f5" }}>
            <td style={{ padding: "4px 8px", color: "#8a94ad" }}>{i + 1}</td>
            <td style={{ padding: "4px 8px" }}>
              {row.name}
              {!row.s2AuthorId && (
                <span style={{ marginLeft: 6, fontSize: 11, color: "#b0b8cc" }}>미정규화</span>
              )}
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right" }}>{row.papers}</td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "#61708f" }}>
              {row.hIndex ?? "—"}
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "#61708f" }}>
              {row.citationCount != null ? row.citationCount.toLocaleString() : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function AuthorsPage() {
  const result = await topAuthors(db);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <h1 style={{ marginBottom: 4 }}>저자 Top 10</h1>
      <p style={{ fontSize: 13, marginTop: 0, color: "#61708f" }}>
        코퍼스 내 논문 수 기준 상위 저자 · 동률은 총 인용 수 우선
      </p>

      <section style={{ marginBottom: "2rem" }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>전역</h2>
        <AuthorTable rows={result.global} />
      </section>

      {LANES.filter((lane) => result.byLane[lane]?.length).map((lane) => (
        <section key={lane} style={{ marginBottom: "2rem" }}>
          <h2 style={{ fontSize: 16, marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: laneHue(lane),
                display: "inline-block",
                flexShrink: 0,
              }}
            />
            {lane}
          </h2>
          <AuthorTable rows={result.byLane[lane]} />
        </section>
      ))}
    </main>
  );
}
