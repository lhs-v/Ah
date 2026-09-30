import Link from "next/link";
import type { VenueLensRow } from "@/insights/venue-lens";
import { NONE_SLUG } from "@/insights/venue-constants";
import { withFrom } from "@/app/nav-back";
import { ShareBar, sectionHref, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";

// /venues 본문(§9 → 앵커 분포 레일 2단계) — page.tsx가 async라 동기 본문으로 내렸다(렌더 테스트 경계).
// 행 = 주 앵커 색점 · 약칭·비고 · 유형 · 앵커 비율 막대 · 편수 · 하중 공급 % · 서재/지도 딥링크(기존 칸에 점·막대만 더함).
// 미게재 행(arXiv 직행)은 출처가 아니라 분포 밖(dominantKey null)이다 — "전체"에서만 나란히 서고 칩·필터·비율 분모에서 빠진다.

const BASE = "/venues";
const KIND_LABEL: Record<string, string> = { conference: "학회", journal: "저널", workshop: "워크숍", other: "기타" };

const keyOf = (r: VenueLensRow): DistKey => ({
  name: r.shortName, papers: r.paperCount, year: r.lastYear, anchorShare: listShare(r), dominantKey: r.dominantKey,
});

function Head() {
  // 열 머리 — 하중 공급 %는 편수가 아니라 load 간선 피인용측 점유율(§9 중요도 줄)
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.3rem 0.4rem", borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--muted)" }}>
      <span style={{ flex: "0 0 9px" }} />
      <span style={{ flex: "1 1 auto", minWidth: 0 }}>약칭 · 비고</span>
      <span style={{ flex: "0 0 44px" }}>유형</span>
      <span style={{ flex: "0 0 72px" }}>앵커</span>
      <span style={{ flex: "0 0 48px", textAlign: "right" }}>편수</span>
      <span style={{ flex: "0 0 56px", textAlign: "right" }} title="내 하중(load) 간선의 피인용측이 이 출처인 비율 — 편수 아님">하중 공급</span>
      <span style={{ flex: "0 0 72px", textAlign: "right" }}>보기</span>
    </div>
  );
}

function Row({ r, anchors, selfPath }: { r: VenueLensRow; anchors: readonly DistAnchor[]; selfPath: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.5rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
      <span style={{ flex: "0 0 9px", display: "flex" }}>
        <AnchorDot dominantKey={r.dominantKey} anchors={anchors} />
      </span>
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
      <span style={{ flex: "0 0 44px", fontSize: 12, color: "var(--muted)" }}>{r.kind ? KIND_LABEL[r.kind] : "—"}</span>
      <span style={{ flex: "0 0 72px", display: "flex" }}>
        {r.dominantKey == null ? <span style={{ fontSize: 12, color: "var(--muted)" }}>—</span> : <ShareBar share={listShare(r)} anchors={anchors} />}
      </span>
      <span style={{ flex: "0 0 48px", fontSize: 13, color: "var(--text)", textAlign: "right" }}>{r.paperCount}편</span>
      <span style={{ flex: "0 0 56px", fontSize: 13, textAlign: "right", color: r.loadPct > 0 ? "var(--text)" : "var(--muted)" }}>{r.loadPct}%</span>
      <span style={{ flex: "0 0 72px", fontSize: 12, textAlign: "right", whiteSpace: "nowrap" }}>
        <Link href={`/library?venue=${encodeURIComponent(r.slug)}`} style={{ color: "var(--link)" }}>서재</Link>
        {" · "}
        <Link href={withFrom(`/graph?venue=${encodeURIComponent(r.slug)}`, selfPath)} style={{ color: "var(--link)" }}>지도</Link>
      </span>
    </div>
  );
}

export function VenueListBody({ rows, anchors, view }: { rows: VenueLensRow[]; anchors: readonly DistAnchor[]; view: SectionView }) {
  if (rows.length === 0) {
    return <p style={{ color: "var(--muted)" }}>아직 출처 라벨이 없습니다. 논문을 수집하면 원문 출처 표기에서 자동으로 쌓입니다.</p>;
  }
  const selfPath = sectionHref(BASE, view, {});
  const published = rows.filter((r) => r.dominantKey != null);
  const none = rows.find((r) => r.slug === NONE_SLUG);
  return (
    <AnchorDistList
      basePath={BASE}
      view={view}
      anchors={anchors}
      items={rows}
      get={keyOf}
      summary={[`출처 ${published.length}`, `게재 ${published.reduce((s, r) => s + r.paperCount, 0)}편`, `미게재 ${none?.paperCount ?? 0}편`]}
      head={<Head />}
      render={(r) => <Row r={r} anchors={anchors} selfPath={selfPath} />}
      after={
        <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 10 }}>
          하중 공급 % = 내 하중(load) 인용 간선의 피인용측이 그 출처인 비율(편수 비례 아님). 앵커 막대 = 그 출처 논문의 1순위 앵커 비율
          (회색 = 잔여) — 미게재는 출처가 아니라 분포에서 뺐습니다.
          미게재 행의 지도 보기는 <code>?venue={NONE_SLUG}</code> — 라벨 없는 논문만 밝힙니다.
        </p>
      }
    />
  );
}
