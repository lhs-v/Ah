import Link from "next/link";
import type { ReactNode } from "react";
import { INSTITUTION_VERIFY_MAX_ATTEMPTS } from "@/db/schema";
import type { InstitutionListItem } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { ACTION } from "@/app/terms";
import { ListHead, ShareBar, sectionHref, sortColumns, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// /institutions 본문(기관 스펙 §8 → 앵커 분포 레일 2단계) — page.tsx가 async라 동기 본문으로 내렸다(렌더 테스트 경계).
// 레일 목록 = 서재 편수 1+ 기관(한 목록, 캡 없음). 산하를 둔 기관(family.ts)의 편수·막대·연도는 계열 전체 묶음이다(lens-queries institutionList —
// 이름 옆에 "계열 전체 · 직접 N편"). 열 = 주 앵커 색점 · 이름(산하) · 편수 · 앵커 비율 막대 · 연도(링크 논문 최근 게재 연도) ·
// 저자 수·프로필 마커 — 편수·앵커·연도 열 머리가 정렬 링크(ListHead, 목록 UX 2026-10-01). 편수 0 기관은 분포가 없어(전부 잔여) 레일에 넣지 않고
// 목록 아래 접힘 줄로 둔다 — 씨앗만 선 기관이 **사라지면** "왜 안 보이나"를 화면이 답할 수 없다(기존 판단 유지).
// after = 페이지가 넣는 이동 소형 그래프·표기 요약·미귀속 표기(본문 아래 — 레일 필터와 무관).

const BASE = "/institutions";
const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };

const keyOf = (r: InstitutionListItem): DistKey => ({
  name: r.name, papers: r.paperCount, year: r.lastYear, anchorShare: listShare(r), dominantKey: r.dominantKey,
});

const COLUMNS = "9px minmax(0, 1.4fr) 40px 72px 44px minmax(0, 1.2fr)";
const PAD_X = "0.4rem";

/** 기관 행 — anchors null이면 편수 0 접힘 줄의 행(점·막대 칸은 비운다 — 분포 없음). */
function Card({ r, anchors, selfPath }: { r: InstitutionListItem; anchors: readonly DistAnchor[] | null; selfPath: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: COLUMNS, columnGap: 10, alignItems: "baseline", padding: `0.5rem ${PAD_X}`, borderBottom: "1px solid var(--border)" }}>
      <span style={{ display: "flex", alignSelf: "center" }}>{anchors && <AnchorDot dominantKey={r.dominantKey} anchors={anchors} />}</span>
      <span style={{ minWidth: 0, display: "flex", alignItems: "baseline", gap: 8, overflow: "hidden" }}>
        <Link
          href={withFrom(ENTITY_PAGE_HREF.institution(r.slug), selfPath)}
          title={r.name}
          style={{ fontSize: FS[0], color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}
        >
          {r.name}
        </Link>
        {r.parentName && <span style={{ ...muted, fontSize: FS_BADGE, whiteSpace: "nowrap" }}>{r.parentName} 산하</span>}
        {/* 산하를 둔 기관 — 편수 칸은 계열 전체(family.ts distinct)라 그 사실과 자기 링크 수를 이름 옆에 글로 둔다(호버 아님) */}
        {r.childCount > 0 && <span style={{ ...muted, fontSize: FS_BADGE, whiteSpace: "nowrap" }}>계열 전체 · 직접 {r.directPaperCount}편</span>}
      </span>
      <span style={{ ...muted, textAlign: "right" }}>{r.paperCount}편</span>
      <span style={{ display: "flex", alignSelf: "center" }}>{anchors && <ShareBar share={listShare(r)} anchors={anchors} />}</span>
      <span style={{ ...muted, fontSize: FS[0], fontVariantNumeric: "tabular-nums" }}>{r.lastYear ?? "—"}</span>
      <span style={{ ...muted, minWidth: 0, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
        <span>저자 {r.authorCount}명</span>
        {/* 프로필 마커 — 승격·검증 회차의 진행이 목록에서 보인다(/authors 프로필 저자 목록과 같은 어휘). */}
        {r.profileCheckedAt == null && <span style={{ fontSize: FS_BADGE }}>프로필 없음</span>}
        {r.refreshRequestedAt && <span style={{ fontSize: FS_BADGE, color: "var(--accent-teal)" }}>● 갱신 요청됨</span>}
        {/* 상한은 schema 한 원천(D21) — 서버 컴포넌트라 값 import이 허용된다(클라 번들인 institution-labels와 다름). */}
        {r.verifyAttempts >= INSTITUTION_VERIFY_MAX_ATTEMPTS && <span style={{ fontSize: FS_BADGE, color: "var(--err)" }}>3회 실패</span>}
      </span>
    </div>
  );
}

export function InstitutionListBody(props: { list: InstitutionListItem[]; anchors: readonly DistAnchor[]; view: SectionView; after?: ReactNode }) {
  const { list, anchors, view, after } = props;
  const withPapers = list.filter((r) => r.paperCount > 0);
  const empty = list.filter((r) => r.paperCount === 0);
  const selfPath = sectionHref(BASE, view, {});
  const c = sortColumns(view, anchors);
  const emptyFold = empty.length > 0 && (
    <details style={{ marginTop: 16 }}>
      <summary style={{ ...muted, cursor: "pointer" }}>서재 편수 0인 기관 {empty.length}곳</summary>
      <div style={{ marginTop: 8 }}>{empty.map((r) => <Card key={r.institutionId} r={r} anchors={null} selfPath={selfPath} />)}</div>
    </details>
  );

  if (withPapers.length === 0) {
    return (
      <>
        <p style={muted}>
          아직 서재 논문이 걸린 기관이 없습니다 — 소속 표기를 기관으로 묶는 일은 {ACTION.autoHandled}(기관 검증 잡 ·{" "}
          <Link href="/status/jobs" style={{ color: "var(--link)" }}>잡 관리</Link>).
        </p>
        {emptyFold}
        {after}
      </>
    );
  }
  return (
    <AnchorDistList
      basePath={BASE}
      view={view}
      anchors={anchors}
      items={withPapers}
      get={keyOf}
      stats={[{ label: "서재 기관", value: withPapers.length }, { label: "편수 0", value: empty.length }, { label: "상위 있음", value: withPapers.filter((r) => r.parentId != null).length }]}
      head={
        <ListHead
          basePath={BASE}
          view={view}
          columns={COLUMNS}
          padding={`0 ${PAD_X}`}
          cells={[{ label: "", ariaLabel: "주 앵커" }, { label: "이름" }, c.papers, c.anchor, c.year, { label: "저자 · 프로필" }]}
        />
      }
      render={(r) => <Card r={r} anchors={anchors} selfPath={selfPath} />}
      after={
        <>
          {emptyFold}
          {after}
        </>
      }
    />
  );
}
