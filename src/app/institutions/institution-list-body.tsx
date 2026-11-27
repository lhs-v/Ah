import RowLink from "@/app/row-link";
import type { CSSProperties, ReactNode } from "react";
import { INSTITUTION_VERIFY_MAX_ATTEMPTS } from "@/db/schema";
import type { InstitutionListItem } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { ListHead, ShareBar, lensRow, sectionHref, sortColumns, type LensNarrow, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";
import {
  FAILED_INSTITUTIONS, LIST_PAPERS_COLUMN, LIST_PEOPLE_COLUMN, PARENT_SUFFIX, REFRESH_WAITING_INSTITUTIONS, childrenShortText, noPapersInstitutions,
  noProfileInstitutions,
} from "@/institutions/position-words";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";

// /institutions 본문(기관 스펙 §17.4 /institutions · 2단계) — page.tsx가 async라 동기 본문으로 내렸다(렌더 테스트 경계).
// 레일 목록 = 서재 논문 1편+ 기관(한 목록, 캡 없음). 행 = 주 앵커 색점 · 이름(`X 산하` 또는 `산하 N곳`) · 서재 논문 N편 · 앵커 비율 막대 · 연도(링크 논문의
// 가장 늦은 게재 연도) · 논문에 적힌 사람 N명(기관 페이지 머리와 같은 셈 — 자리 한 벌 peopleAt, 페이지가 people로 내려준다). 산하를 둔 기관의 편수·막대·연도는
// 계열 전체 묶음이다(lens-queries institutionList) — 옛 "계열 전체 · 직접 N편" 꼬리(§17.1 규칙 3 금지어)는 `산하 N곳`으로.
// 운영 표지(● 갱신 요청됨 · 프로필 없음 · 3회 실패)와 서재 논문이 없는 기관 접힘은 행에서 걷어 `▸ 관리`(InstitutionListManage)로 옮겼다(감사 §2-4 — 운영 상태가
// 이름보다 눈에 띄었다). after = 페이지가 넣는 오간 사람 절·관리(본문 아래 — 레일 필터와 무관).

const BASE = "/institutions";
const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
/** 이름 옆 덧말("…산하"·"산하 N곳") — 이름 링크와 같은 말줄임(2026-11-27 Reflow: nowrap만이라 320·360에서 칸 밖으로 나갔다). */
const subNote: CSSProperties = { ...muted, fontSize: FS_BADGE, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, maxWidth: "100%" };

const keyOf = (r: InstitutionListItem): DistKey => ({
  name: r.name, papers: r.paperCount, year: r.lastYear, anchorShare: listShare(r), dominantKey: r.dominantKey,
});

const COLUMNS = "9px minmax(0, 1.6fr) 72px 72px 44px 52px";
/** 좁은 칸(600 아래 — 460 폴드 커버) — 앵커 막대·연도를 접고 이름 칸을 넓힌다(논문·사람 수는 남긴다). 감싸는 칸은 anchor-dist.tsx .lens-rows. */
const NARROW: LensNarrow = { cols: "9px minmax(0, 1fr) 72px 52px", hide: [4, 5] };
const ROW_LENS = lensRow(COLUMNS, NARROW);
const PAD_X = "0.4rem";

/** 기관 행 — anchors null이면 관리 안 "서재 논문이 없는 기관" 줄(점·막대 칸은 비운다 — 분포 없음). people = 논문에 적힌 사람 수(없으면 —). */
function Card({ r, anchors, selfPath, people }: { r: InstitutionListItem; anchors: readonly DistAnchor[] | null; selfPath: string; people: number | null }) {
  return (
    <div className={ROW_LENS.className} style={{ ...ROW_LENS.style, columnGap: 10, alignItems: "baseline", padding: `0.5rem ${PAD_X}`, borderBottom: "1px solid var(--border)" }}>
      <span style={{ display: "flex", alignSelf: "center" }}>{anchors && <AnchorDot dominantKey={r.dominantKey} anchors={anchors} />}</span>
      <span style={{ minWidth: 0, display: "flex", alignItems: "baseline", columnGap: 8, flexWrap: "wrap" }}>
        <RowLink
          href={withFrom(ENTITY_PAGE_HREF.institution(r.slug), selfPath)}
          title={r.name}
          style={{ fontSize: FS[0], color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, maxWidth: "100%" }}
        >
          {r.name}
        </RowLink>
        {r.parentName && <span style={subNote} title={`${r.parentName}${PARENT_SUFFIX}`}>{`${r.parentName}${PARENT_SUFFIX}`}</span>}
        {r.childCount > 0 && <span style={subNote}>{childrenShortText(r.childCount)}</span>}
      </span>
      <span style={{ ...muted, textAlign: "right" }}>{r.paperCount}편</span>
      <span style={{ display: "flex", alignSelf: "center" }}>{anchors && <ShareBar share={listShare(r)} anchors={anchors} />}</span>
      <span style={{ ...muted, fontSize: FS[0], fontVariantNumeric: "tabular-nums" }}>{r.lastYear ?? "—"}</span>
      {/* 0명은 "—" — 논문이 팀 이름으로만 적힌 기관(Qwen Team)의 "0명"이 "사람이 없다"로 거꾸로 읽히지 않게(기관 머리 `N편 모두 팀 이름으로만 적힘`과 같은 판단) */}
      <span style={{ ...muted, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{people == null || people === 0 ? "—" : `${people}명`}</span>
    </div>
  );
}

export function InstitutionListBody(props: {
  list: InstitutionListItem[]; anchors: readonly DistAnchor[]; view: SectionView;
  /** 기관 id → 논문에 적힌 사람 수(기관 페이지 머리와 같은 셈 — 페이지가 자리 한 벌에서 센다). 없으면 칸이 —. */
  people?: Readonly<Record<string, number>>;
  /** 오간 사람 수(레일 요약 타일 — #moves로 간다). */
  movers?: number;
  after?: ReactNode;
}) {
  const { list, anchors, view, after } = props;
  const people = props.people ?? {};
  const withPapers = list.filter((r) => r.paperCount > 0);
  const selfPath = sectionHref(BASE, view, {});
  const c = sortColumns(view, anchors);

  if (withPapers.length === 0) {
    return (
      <>
        <p style={muted}>아직 서재 논문에 소속으로 적힌 기관이 없습니다.</p>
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
      stats={[
        { label: "산하 기관", value: withPapers.filter((r) => r.parentId != null).length },
        ...(props.movers ? [{ label: "오간 사람", value: props.movers, href: "#moves" }] : []),
      ]}
      head={
        <ListHead
          basePath={BASE}
          view={view}
          columns={COLUMNS}
          narrow={NARROW}
          padding={`0 ${PAD_X}`}
          cells={[{ label: "", ariaLabel: "주 앵커" }, { label: "이름" }, { ...c.papers, label: LIST_PAPERS_COLUMN }, c.anchor, c.year, { label: LIST_PEOPLE_COLUMN, align: "right" }]}
        />
      }
      render={(r) => <Card r={r} anchors={anchors} selfPath={selfPath} people={people[r.institutionId] ?? 0} />}
      after={after}
    />
  );
}

/**
 * /institutions `▸ 관리` 안의 기관 목록 쪽(2단계) — 행에서 걷은 운영 표지와 서재 논문이 없는 기관:
 * 프로필 갱신을 기다리는 기관 · 자동 처리 3회 실패한 기관(이름 링크) · 프로필이 없는 기관 수 · 서재 논문이 없는 기관(접힘 — 옛 "서재 편수 0인 기관").
 */
export function InstitutionListManage(props: { list: InstitutionListItem[]; view: SectionView }) {
  const { list, view } = props;
  const selfPath = sectionHref(BASE, view, {});
  const waiting = list.filter((r) => r.refreshRequestedAt != null);
  // 상한은 schema 한 원천(D21) — 서버 컴포넌트라 값 import이 허용된다(클라 번들인 institution-labels와 다름).
  const failed = list.filter((r) => r.verifyAttempts >= INSTITUTION_VERIFY_MAX_ATTEMPTS);
  const noProfile = list.filter((r) => r.profileCheckedAt == null).length;
  const empty = list.filter((r) => r.paperCount === 0);
  const names = (rows: InstitutionListItem[]) => rows.map((r, i) => (
    <span key={r.institutionId}>
      {i > 0 && " · "}
      <RowLink href={withFrom(ENTITY_PAGE_HREF.institution(r.slug), selfPath)} style={{ color: "var(--link)", textDecoration: "none" }}>{r.name}</RowLink>
    </span>
  ));
  return (
    <section style={{ marginTop: GAP.inner }}>
      {waiting.length > 0 && <p style={{ ...muted, margin: "0 0 8px", lineHeight: 1.6 }}>{`${REFRESH_WAITING_INSTITUTIONS} ${waiting.length}곳 — `}{names(waiting)}</p>}
      {failed.length > 0 && <p style={{ ...muted, margin: "0 0 8px", lineHeight: 1.6 }}>{`${FAILED_INSTITUTIONS} ${failed.length}곳 — `}{names(failed)}</p>}
      {noProfile > 0 && <p style={{ ...muted, margin: "0 0 8px" }}>{noProfileInstitutions(noProfile)}</p>}
      {empty.length > 0 && (
        <details style={{ marginTop: GAP.inner }}>
          <summary style={{ ...muted, cursor: "pointer" }}>{noPapersInstitutions(empty.length)}</summary>
          <div style={{ marginTop: 8 }}>{empty.map((r) => <Card key={r.institutionId} r={r} anchors={null} selfPath={selfPath} people={null} />)}</div>
        </details>
      )}
    </section>
  );
}
