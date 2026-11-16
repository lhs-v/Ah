import Link from "next/link";
import { db } from "@/db/client";
import { aliasReassignTargets, institutionAliasSummary, institutionList, orphanAliases } from "@/classify/lens-queries";
import { foldColumns, loadAuthorColumns, movesOf } from "@/institutions/movement";
import { institutionFamily } from "@/institutions/family";
import { loadInstitutionContext } from "@/institutions/rebuild";
import { tFull } from "@/app/terms";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { inboxHref } from "@/inbox/streams";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import LensTabs, { LENSES } from "@/app/lens-tabs";
import { AliasSections } from "@/app/institutions/alias-table";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph } from "@/app/institutions/movement-layout";
import { InstitutionListBody } from "@/app/institutions/institution-list-body";
import { loadPaperAnchors } from "@/anchors/load";
import { AnchorRailMain, readSectionView } from "@/app/anchor-sections";
import { ANCHOR_DIST_SORTS } from "@/app/anchor-dist";
import { FS } from "@/app/home/home-scale";

// 기관 목록 /institutions(기관 스펙 §8 → 앵커 분포 레일 2단계) — 한 목록(주 앵커 색점·앵커 비율 막대 · ?anchor=·?sort=recent|anchor)
// + 본문 아래 이동 소형 그래프·표기 요약·미귀속 표기(institution-list-body.tsx의 after).
// 감사 B5 A112: 렌즈 탭 6칸의 한 칸(전엔 탭 밖 — 4렌즈 동결 어휘). 백링크는 렌즈 탭·nav 탭이 이미 덮는 맨 경로면 숨긴다
// (규약 2 — 폴백 /authors는 렌즈 탭 "Authors"와 같은 목적지). 컨텍스트 실린 복귀(지도·상세발 ?from)만 남는다.
// 두 레이아웃(원본·상위 접기)을 **서버에서 둘 다** 계산해 내려보낸다 — 토글은 클라 상태뿐이라 재조회가 없다.
// 이동은 한 규칙(movement.ts): 칸 열을 한 번 읽어(접기 none·꼬리 포함) 원본은 그대로, 접기는 foldColumns(계열 맨 위 — family.ts)로
// 같은 열에서 낸다 — 화면이 "같은 계열이면 이동 아님" 규칙을 복제하지 않는다. 접은 노드의 편수는 계열 distinct 편수(목록과 같은 수).
// 그림 아래 목록은 옮긴 사람 이름을 글로 두고(호버 전용 아님), 줄마다 지도 `오간 사람` 렌즈로 간다 — 렌즈의 무리 키가 계열 slug라
// 노드마다 계열 맨 위 slug를 함께 내려보낸다(familySlug).
export const dynamic = "force-dynamic";

export default async function InstitutionsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — /authors 설명문의 "기관 보기"가 실어 보낸다. 무효/부재면 그 폴백.
  const sp = await props.searchParams;
  const view = readSectionView(sp, ANCHOR_DIST_SORTS);
  const back = backTarget(typeof sp.from === "string" ? sp.from : undefined, "/authors");
  const anchorsView = await loadPaperAnchors(db);
  const list = await institutionList(db, anchorsView);
  const ctx = await loadInstitutionContext(db);
  const family = institutionFamily(ctx.insts);
  const columns = await loadAuthorColumns(db, { fold: "none", tail: true }, ctx);
  const aliasSummary = await institutionAliasSummary(db);
  const orphans = await orphanAliases(db);

  // 원본 노드 = 기관 자신의 링크 수 · 접은 노드 = 계열 맨 위만, 계열 distinct 편수(목록 카드의 첫 수와 같다 — 두 자식에 걸린 논문 1편).
  const nodes = list.map((r) => ({ id: r.institutionId, slug: r.slug, name: r.name, papers: r.directPaperCount }));
  const familyPapers = new Map(list.map((r) => [r.institutionId, r.paperCount] as const));
  const raw = layoutMovementGraph(buildMovementGraph(nodes, movesOf(columns)));
  const collapsed = layoutMovementGraph(
    buildMovementGraph(collapseMovementNodes(nodes, family, familyPapers), movesOf(foldColumns(columns, family))),
  );
  const familySlug = Object.fromEntries(nodes.map((n) => [n.id, ctx.insts.get(family.topOf(n.id))?.slug ?? n.slug] as const));

  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };

  // 미귀속 표기의 재지정 대상 = 흡수되지 않은 기관 전량(aliasReassignTargets — 상세 페이지·인박스 alias 카드와 같은 목록).
  // 미귀속 행이 없으면 절 자체를 그리지 않으므로 조회도 하지 않는다.
  const institutionOptions = orphans.length === 0 ? [] : await aliasReassignTargets(db);

  return (
    <AnchorRailMain>
      {!backLinkRedundant(back, [...NAV_TAB_HREFS, ...LENSES.map((l) => l.href)]) && (
        <p style={{ fontSize: FS[0], marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      <LensTabs current="institutions" />
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("institutions")}</h1>
      <p style={{ ...muted, marginTop: 0 }}>
        서재 논문의 소속·기관 표기를 표기 원장으로 접어 세운 기관 {list.length}곳(흡수된 기관 제외) — 앵커별로 거르고 열 머리(편수·앵커·연도)로 정렬할 수 있습니다
      </p>

      <InstitutionListBody
        list={list}
        anchors={anchorsView.anchors}
        view={view}
        after={
          <>
            <div style={{ marginTop: 20 }}>
              <MovementGraph raw={raw} collapsed={collapsed} familySlug={familySlug} />
            </div>
            {/* 승격 회차 진행 한 줄(§11 운영) — /status 카드(T7)와 같은 사실을 여기서도 한 줄로 말한다.
                "3회 실패" = 인박스 소속 표기 흐름의 대기 수(같은 술어 ALIAS_AWAITING_USER) — 그 흐름으로 잇는다. */}
            <p style={{ ...muted, marginTop: 16 }}>
              표기: 자동 처리 대기 {aliasSummary.pending} ·{" "}
              <Link href={withFrom(inboxHref("alias"), "/institutions")} style={{ color: "var(--link)" }}>
                3회 실패 {aliasSummary.failed}
              </Link>{" "}
              · 기관 아님 {aliasSummary.notInstitution}
            </p>

            {/* 미귀속 표기(institution_id IS NULL) — 기관별 별칭 표는 기관 문맥이라 승격 대기·"기관 아님" 행이 갈 곳이
                없다(§11 운영 "별칭 표에서 훑어보기"를 화면이 닫는 자리 — 코디네이터 판정, 스펙 §8 보강).
                표 컴포넌트는 상세 ⑨와 **같은 AliasSections**(AliasTable + "쓰이지 않는 옛 표기" 접힘 — §15.6)다 — 재지정 select·되돌리기·
                재시도가 같은 술어로 선다.
                행이 든 institutionId(null이면 미귀속)로 재시도 버튼이 갈린다: 이 절의 행은 전부 null이라 "기관 아님"·
                되돌려 미귀속이 된 행에도 버튼이 서고, 상세 ⑨의 행은 전부 귀속이라 pending 조건만 남아 표시가 무변이다.
                0행이면 절째 생략 — 빈 틀은 정보가 없다(EntityLinkCards와 같은 판단). */}
            {orphans.length > 0 && (
              <section style={{ marginTop: 20 }}>
                <h2 style={{ fontSize: FS[1], marginBottom: 4 }}>미귀속 표기 {orphans.length}건</h2>
                <p style={{ ...muted, marginTop: 0 }}>
                  아직 기관으로 접히지 않은 표기(승격 대기)와 &ldquo;기관 아님&rdquo; 판정 — 재지정하거나 다음 승격 회차로 되돌릴 수 있습니다.
                </p>
                <AliasSections rows={orphans} institutions={institutionOptions} />
              </section>
            )}
          </>
        }
      />
    </AnchorRailMain>
  );
}
