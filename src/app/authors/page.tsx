import Link from "next/link";
import { db } from "@/db/client";
import { topAuthors } from "@/graph/top-authors";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { loadPaperAnchors } from "@/anchors/load";
import { authorList } from "@/classify/lens-queries";
import { ProfileAuthorTable } from "@/app/authors/profile-author-table";
import { TopAuthorsSection } from "@/app/authors/top-authors-section";
import { AnchorRailMain, readSectionView } from "@/app/anchor-sections";
import { ANCHOR_DIST_SORTS } from "@/app/anchor-dist";
import { FS } from "@/app/home/home-scale";

// 저자 렌즈 /authors — 프로필 저자(서재 3편+) 한 목록 + 앵커 분포 레일(2단계: ?anchor=·?sort=recent|anchor) + Top 10 표.
// Top 10도 레일 필터를 따른다(감사 잔여): ?anchor=면 주 앵커가 그것인 저자로 좁힌 "Top 10 · <앵커명>", 없으면 전역
// (앵커 목록 밖 키면 목록의 0건 안내만 남고 Top 10 절은 서지 않는다 — top-authors-section 머리주석).
// 구 앵커별 Top 10 블록(topAuthors.byAnchor)은 레일 필터·앵커 열 정렬이 대신해 뺐다(모듈은 수확 대상 선정이 계속 쓴다).
// 앵커 로더는 요청당 1회 — 여기서 읽어 authorList·topAuthors에 넘긴다.
export const dynamic = "force-dynamic";

export default async function AuthorsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await props.searchParams;
  const view = readSectionView(sp, ANCHOR_DIST_SORTS);
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — 무효/부재면 서재 폴백.
  const back = backTarget(typeof sp.from === "string" ? sp.from : undefined, "/library");
  const anchorsView = await loadPaperAnchors(db);
  const result = await topAuthors(db, 10, anchorsView, { dominantAnchor: view.anchor });
  const profiles = await authorList(db, anchorsView);

  return (
    <AnchorRailMain>
      {/* G-3 3라운드: nav 탭 맨 경로 복귀는 중복이라 숨김 — 필터 쿼리 실린 복귀(/library?q=…)만 생존. */}
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: FS[0], marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      {/* G-3 E: Explore 렌즈 허브 — /authors의 정면 거처(구 막다른 표 탈출). 백링크는 컨텍스트 운반(규약 2) 유지. */}
      <LensTabs current="authors" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가) — 구 "저자 Top 10"의 Top 10은 설명문으로 이동. */}
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("authors")}</h1>
      <p style={{ fontSize: FS[0], marginTop: 0, color: "var(--muted)" }}>
        서재 3편+ 저자 {profiles.length}명 — 앵커별로 거르고 열 머리(편수·앵커·연도)로 정렬할 수 있습니다
        {" · "}
        <Link href={withFrom("/institutions", "/authors")} style={{ color: "var(--link)" }}>기관 보기</Link>
      </p>

      {/* 저자 사이클(스펙 §9): 서재 3편+ 저자 = 프로필 페이지 대상(AUTHOR_ENTITY_MIN_PAPERS). 첫 소진 진행이
          여기서 보인다 — 배지·마지막 갱신·요청 점. Top 10 표는 질문이 달라("누가 많이 썼나" — 3편 문턱 없음·총 인용·미정규화 칸)
          목록 아래에 남고, 목록과 같은 레일 필터(주 앵커)로 좁혀진다. */}
      <ProfileAuthorTable
        rows={profiles}
        anchors={anchorsView.anchors}
        view={view}
        after={<TopAuthorsSection rows={result.global} view={view} anchors={anchorsView.anchors} />}
      />
    </AnchorRailMain>
  );
}
