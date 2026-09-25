import Link from "next/link";
import { isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { loadVenueLens, NONE_SLUG } from "@/insights/venue-lens";
import { isVenueCandidate } from "@/ops/status-data";
import { withFrom } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";

// 출처 렌즈 /venues (§9, 07-18): 정본 venue별 편수·비고(oral 등)·하중 공급 % + 미게재 동등 행.
// 행마다 서재(/library?venue=)·지도(/graph?venue=) 딥링크 — 렌즈 문법(/tasks·/concepts)과 동형.
export const dynamic = "force-dynamic";

const KIND_LABEL: Record<string, string> = {
  conference: "학회",
  journal: "저널",
  workshop: "워크숍",
  other: "기타",
};

export default async function VenuesPage() {
  const rows = await loadVenueLens(db);
  const totalPapers = rows.reduce((s, r) => s + r.paperCount, 0);
  // W1-A2: 확정 대기(정본 미연결·유의미 문자열) 건수 — /status 대기열과 같은 술어(isVenueCandidate) 재사용.
  const unassignedRows = await db.select({ venue: papers.venue }).from(papers).where(isNull(papers.venueId));
  const candidateCount = unassignedRows.filter((r) => isVenueCandidate(null, r.venue)).length;

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭(nav Explore 1칸이 정면 진입로). */}
      <LensTabs current="venues" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("venues")}</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        서재를 게재 출처별로 자릅니다 — 미게재(arXiv 직행)도 나란한 한 범주입니다.
        <span style={{ marginLeft: "auto" }}>출처 {rows.length}곳 · {totalPapers}편</span>
      </p>
      {/* W1-A2: 렌즈에서 운영 덱으로 가는 상시 진입로 — 확정 대기가 있을 때만 노출 */}
      {candidateCount > 0 && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={withFrom("/venues/confirm", "/venues")} style={{ color: "var(--link)" }}>출처 미연결 {candidateCount}건 확정 →</Link>
        </p>
      )}

      {rows.length === 0 && <p style={{ color: "var(--muted)" }}>아직 출처 라벨이 없습니다. 논문을 수집하면 원문 출처 표기에서 자동으로 쌓입니다.</p>}

      {rows.length > 0 && (
        <>
          {/* 열 머리 — 하중 공급 %는 편수가 아니라 load 간선 피인용측 점유율(§9 중요도 줄) */}
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.3rem 0.4rem", borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--muted)" }}>
            <span style={{ flex: "1 1 auto", minWidth: 0 }}>약칭 · 비고</span>
            <span style={{ flex: "0 0 44px" }}>유형</span>
            <span style={{ flex: "0 0 48px", textAlign: "right" }}>편수</span>
            <span style={{ flex: "0 0 56px", textAlign: "right" }} title="내 하중(load) 간선의 피인용측이 이 출처인 비율 — 편수 아님">하중 공급</span>
            <span style={{ flex: "0 0 72px", textAlign: "right" }}>보기</span>
          </div>
          {rows.map((r) => (
            <div
              key={r.slug}
              style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.5rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}
            >
              <span style={{ flex: "1 1 auto", minWidth: 0, display: "flex", alignItems: "baseline", gap: 8, overflow: "hidden" }}>
                {/* ellipsis 4종(07-19 리뷰): 375px에서 flex min-width:auto가 축소를 막아 글자 중간이
                    하드 클립되던 것 — /tasks 대표작 span과 동일 문법. */}
                <span
                  style={{ fontSize: 14, fontWeight: 500, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}
                  title={r.fullName ?? undefined}
                >
                  {r.shortName}
                </span>
                {r.noteCounts.length > 0 && (
                  <span style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {r.noteCounts.map((c) => `${c.note} ${c.n}`).join(" · ")}
                  </span>
                )}
              </span>
              <span style={{ flex: "0 0 44px", fontSize: 12, color: "var(--muted)" }}>
                {r.kind ? KIND_LABEL[r.kind] : "—"}
              </span>
              <span style={{ flex: "0 0 48px", fontSize: 13, color: "var(--text)", textAlign: "right" }}>{r.paperCount}편</span>
              <span style={{ flex: "0 0 56px", fontSize: 13, textAlign: "right", color: r.loadPct > 0 ? "var(--text)" : "var(--muted)" }}>
                {r.loadPct}%
              </span>
              <span style={{ flex: "0 0 72px", fontSize: 12, textAlign: "right", whiteSpace: "nowrap" }}>
                <Link href={withFrom(`/library?venue=${encodeURIComponent(r.slug)}`, "/venues")} style={{ color: "var(--link)" }}>서재</Link>
                {" · "}
                <Link href={withFrom(`/graph?venue=${encodeURIComponent(r.slug)}`, "/venues")} style={{ color: "var(--link)" }}>지도</Link>
              </span>
            </div>
          ))}
          <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 10 }}>
            하중 공급 % = 내 하중(load) 인용 간선의 피인용측이 그 출처인 비율(편수 비례 아님).
            미게재 행의 지도 보기는 <code>?venue={NONE_SLUG}</code> — 라벨 없는 논문만 밝힙니다.
          </p>
        </>
      )}
    </main>
  );
}
