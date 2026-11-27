import RowLink from "@/app/row-link";
import type { VenueLensRow } from "@/insights/venue-lens";
import { NONE_SLUG } from "@/insights/venue-constants";
import { withFrom } from "@/app/nav-back";
import { ListHead, ShareBar, lensRow, sectionHref, sortColumns, type LensNarrow, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// /venues 본문(§9 → 앵커 분포 레일 2단계) — page.tsx가 async라 동기 본문으로 내렸다(렌더 테스트 경계).
// 열 = 주 앵커 색점 · 약칭·비고 · 편수 · 앵커 비율 막대 · 연도(링크 논문 최근 게재 연도) · 유형 · 하중 공급 % · 서재/지도 딥링크.
// 편수·앵커·연도 열 머리가 정렬 링크다(레일 목록 공용 ListHead — 목록 UX 2026-10-01).
// 미게재 행(arXiv 직행)은 출처가 아니라 분포 밖(dominantKey null)이다 — "전체"에서만 나란히 서고 칩·필터·비율 분모에서 빠진다.

const BASE = "/venues";
const KIND_LABEL: Record<string, string> = { conference: "학회", journal: "저널", workshop: "워크숍", other: "기타" };

const keyOf = (r: VenueLensRow): DistKey => ({
  name: r.shortName, papers: r.paperCount, year: r.lastYear, anchorShare: listShare(r), dominantKey: r.dominantKey,
});

const COLUMNS = "9px minmax(0, 1fr) 48px 72px 44px 44px 56px 72px";
// 좁은 칸(600 아래 — 2026-11-27 Reflow 훑기: 412 이하에서 줄이 437px로 고정돼 페이지가 넘쳤다): 앵커 막대·연도·유형·하중 공급을 접고
// 이름·편수·보기(서재·지도)만 — 다른 렌즈 목록과 같은 lensRow 한 자리.
const NARROW: LensNarrow = { cols: "9px minmax(0, 1fr) 48px 72px", hide: [4, 5, 6, 7] };
const ROW_LENS = lensRow(COLUMNS, NARROW);
const PAD_X = "0.4rem";
const num: React.CSSProperties = { fontSize: FS[0], textAlign: "right" };

function Head({ view, anchors }: { view: SectionView; anchors: readonly DistAnchor[] }) {
  const c = sortColumns(view, anchors);
  return (
    <ListHead
      basePath={BASE}
      view={view}
      columns={COLUMNS}
      narrow={NARROW}
      padding={`0 ${PAD_X}`}
      cells={[
        { label: "", ariaLabel: "주 앵커" }, { label: "약칭 · 비고" }, c.papers, c.anchor, c.year, { label: "유형" },
        // 하중 공급 %는 편수가 아니라 load 간선 피인용측 점유율(§9 중요도 줄)
        { label: "하중 공급", align: "right", title: "내 하중(load) 간선의 피인용측이 이 출처인 비율 — 편수 아님" },
        { label: "보기", align: "right" },
      ]}
    />
  );
}

function Row({ r, anchors, selfPath }: { r: VenueLensRow; anchors: readonly DistAnchor[]; selfPath: string }) {
  return (
    <div className={ROW_LENS.className} style={{ ...ROW_LENS.style, columnGap: 10, alignItems: "baseline", padding: `0.5rem ${PAD_X}`, borderBottom: "1px solid var(--border)" }}>
      <span style={{ display: "flex", alignSelf: "center" }}>
        <AnchorDot dominantKey={r.dominantKey} anchors={anchors} />
      </span>
      <span style={{ minWidth: 0, display: "flex", alignItems: "baseline", gap: 8, overflow: "hidden" }}>
        {/* ellipsis 4종(07-19 리뷰): 375px에서 flex min-width:auto가 축소를 막아 글자 중간이
            하드 클립되던 것 — /tasks 대표작 span과 동일 문법. */}
        <span
          style={{ fontSize: FS[0], fontWeight: 500, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}
          title={r.fullName ?? undefined}
        >
          {r.shortName}
        </span>
        {r.noteCounts.length > 0 && (
          <span style={{ fontSize: FS_BADGE, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {r.noteCounts.map((c) => `${c.note} ${c.n}`).join(" · ")}
          </span>
        )}
      </span>
      <span style={{ ...num, color: "var(--text)" }}>{r.paperCount}편</span>
      <span style={{ display: "flex", alignSelf: "center" }}>
        {r.dominantKey == null ? <span style={{ fontSize: FS[0], color: "var(--muted)" }}>—</span> : <ShareBar share={listShare(r)} anchors={anchors} />}
      </span>
      <span style={{ fontSize: FS[0], color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{r.lastYear ?? "—"}</span>
      <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{r.kind ? KIND_LABEL[r.kind] : "—"}</span>
      <span style={{ ...num, color: r.loadPct > 0 ? "var(--text)" : "var(--muted)" }}>{r.loadPct}%</span>
      <span style={{ fontSize: FS[0], textAlign: "right", whiteSpace: "nowrap" }}>
        <RowLink href={`/library?venue=${encodeURIComponent(r.slug)}`} style={{ color: "var(--link)" }}>서재</RowLink>
        {" · "}
        <RowLink href={withFrom(`/graph?venue=${encodeURIComponent(r.slug)}`, selfPath)} style={{ color: "var(--link)" }}>지도</RowLink>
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
      stats={[{ label: "출처", value: published.length }, { label: "게재(편)", value: published.reduce((s, r) => s + r.paperCount, 0) }, { label: "미게재(편)", value: none?.paperCount ?? 0 }]}
      head={<Head view={view} anchors={anchors} />}
      render={(r) => <Row r={r} anchors={anchors} selfPath={selfPath} />}
      after={
        <p style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: 10 }}>
          하중 공급 % = 내 하중(load) 인용 간선의 피인용측이 그 출처인 비율(편수 비례 아님). 앵커 막대 = 그 출처 논문의 1순위 앵커 비율
          (회색 = 잔여) — 미게재는 출처가 아니라 분포에서 뺐습니다.
          미게재 행의 지도 보기는 <code>?venue={NONE_SLUG}</code> — 라벨 없는 논문만 밝힙니다.
        </p>
      }
    />
  );
}
