import Link from "next/link";
import { db } from "@/db/client";
import { topAuthors } from "@/graph/top-authors";
import type { TopAuthorRow } from "@/graph/top-authors";
import { backLabel, backLinkRedundant, backTarget } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { MISC_AREA } from "@/classify/my-areas";

export const dynamic = "force-dynamic";

function AuthorTable({ rows }: { rows: TopAuthorRow[] }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
      <thead>
        <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
          <th style={{ padding: "4px 8px", width: 32 }}>#</th>
          <th style={{ padding: "4px 8px" }}>이름</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>논문 수</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>h-index</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>총 인용</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={row.authorId} style={{ borderBottom: "1px solid var(--border)" }}>
            <td style={{ padding: "4px 8px", color: "var(--muted)" }}>{i + 1}</td>
            <td style={{ padding: "4px 8px" }}>
              {/* W1-A5: 막다른 표 탈출 — 이름 클릭 시 서재를 그 저자로 검색(UC③ 즉효분, 본질은 행위자 스펙). */}
              <Link href={`/library?q=${encodeURIComponent(row.name)}`} style={{ color: "var(--text)" }}>
                {row.name}
              </Link>
              {!row.s2AuthorId && (
                <span style={{ marginLeft: 6, fontSize: 11, color: "var(--muted)" }}>미정규화</span>
              )}
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right" }}>{row.papers}</td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "var(--muted)" }}>
              {row.hIndex ?? "—"}
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "var(--muted)" }}>
              {row.citationCount != null ? row.citationCount.toLocaleString() : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function AuthorsPage(props: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await props.searchParams;
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — 무효/부재면 서재 폴백.
  const back = backTarget(from, "/library");
  const result = await topAuthors(db);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 3라운드: nav 탭 맨 경로 복귀는 중복이라 숨김 — 필터 쿼리 실린 복귀(/library?q=…)만 생존. */}
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      {/* G-3 E: Explore 렌즈 허브 — /authors의 정면 거처(구 막다른 표 탈출). 백링크는 컨텍스트 운반(규약 2) 유지. */}
      <LensTabs current="authors" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가) — 구 "저자 Top 10"의 Top 10은 설명문으로 이동. */}
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("authors")}</h1>
      <p style={{ fontSize: 13, marginTop: 0, color: "var(--muted)" }}>
        코퍼스 내 논문 수 기준 상위 10 저자 · 동률은 총 인용 수 우선
      </p>

      <section style={{ marginBottom: "2rem" }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>전역</h2>
        <AuthorTable rows={result.global} />
      </section>

      {/* E-3 §1.10: 레인별 → 내 Area별. 색·라벨·순서는 topAuthors.areaMeta(myAreas) 소스. */}
      {Object.keys(result.byMyArea)
        .sort((a, b) => (result.areaMeta[a]?.position ?? 99) - (result.areaMeta[b]?.position ?? 99))
        .map((slug) => {
          const meta = result.areaMeta[slug];
          return (
            <section key={slug} style={{ marginBottom: "2rem" }}>
              <h2 style={{ fontSize: 16, marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    // S-Task C 리뷰: MISC 폴백 리터럴 4번째 사본 → my-areas MISC_AREA 파생(서버 컴포넌트라 제약 없음).
                    background: meta?.hue ?? MISC_AREA.hue,
                    display: "inline-block",
                    flexShrink: 0,
                  }}
                />
                {meta?.name ?? slug}
              </h2>
              <AuthorTable rows={result.byMyArea[slug]} />
            </section>
          );
        })}
    </main>
  );
}
