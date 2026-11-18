import Link from "next/link";
import { db } from "@/db/client";
import { aliasReassignTargets, institutionAliasSummary, institutionList, orphanAliases } from "@/classify/lens-queries";
import { loadPositionsBook, peopleAt } from "@/institutions/positions";
import { loadInstitutionContext } from "@/institutions/rebuild";
import { buildMoveLog } from "@/entity-map/moves";
import { groupRowSegs, movesLensHref } from "@/app/graph/moves-lens";
import { tFull } from "@/app/terms";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { inboxHref } from "@/inbox/streams";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import LensTabs, { LENSES } from "@/app/lens-tabs";
import { AliasSections } from "@/app/institutions/alias-table";
import { InstitutionListBody, InstitutionListManage } from "@/app/institutions/institution-list-body";
import { InstitutionMoves } from "@/app/institutions/institution-moves";
import { loadPaperAnchors } from "@/anchors/load";
import { AnchorRailMain, readSectionView } from "@/app/anchor-sections";
import { ANCHOR_DIST_SORTS } from "@/app/anchor-dist";
import {
  MANAGE, MANAGE_ALIASES, MAP_MOVES_TEXT, MOVES_SECTION_HELP, MOVES_SECTION_TITLE, institutionsSubtitle, orphanAliasesText,
} from "@/institutions/position-words";
import { FS, GAP, TOUCH_TARGET } from "@/app/home/home-scale";

// 기관 목록 /institutions(기관 스펙 §17.4 /institutions · 2단계) — 목록(주 앵커 색점 · 이름 · 서재 논문 · 앵커 비율 막대 · 연도 · 논문에 적힌 사람 —
// ?anchor=·?sort=recent|anchor) → 오간 사람(지도 `어디서 어디로` 보기와 같은 묶음 행 · 산하 접기만 · 앞 8줄 + 접기 · `지도에서 오간 사람 보기 →`) →
// `▸ 관리`(운영 표지 · 서재 논문이 없는 기관 · 표기 요약 · 기관으로 묶이지 않은 표기 표).
// 사람·기관·때의 재료는 자리 한 벌(positions.ts §16.6) 하나다: 자리 책을 한 번 읽어 ① 행의 사람 수(peopleAt — 맨 위 기관은 계열 단계, 산하 기관은
// 기관 단계 · 기관 페이지 머리와 같은 셈) ② 오간 사람 묶음(entity-map/moves.ts buildMoveLog — 지도와 같은 함수 · 같은 열)을 낸다.
// 옛 노드-링크 그림(movement-graph.tsx · movement-layout.ts — 이름이 겹쳐 읽을 수 없었다)과 "상위로 접기" 토글은 걷었다(감사 §2-4).
// 감사 B5 A112: 렌즈 탭 6칸의 한 칸. 백링크는 렌즈 탭·nav 탭이 이미 덮는 맨 경로면 숨긴다(규약 2). 컨텍스트 실린 복귀(지도·상세발 ?from)만 남는다.
export const dynamic = "force-dynamic";

const H3: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3, fontWeight: 600 };

export default async function InstitutionsPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — /authors 설명문의 "기관 보기"가 실어 보낸다. 무효/부재면 그 폴백.
  const sp = await props.searchParams;
  const view = readSectionView(sp, ANCHOR_DIST_SORTS);
  const back = backTarget(typeof sp.from === "string" ? sp.from : undefined, "/authors");
  const anchorsView = await loadPaperAnchors(db);
  const list = await institutionList(db, anchorsView);
  const ctx = await loadInstitutionContext(db);
  const book = await loadPositionsBook(db, { checks: true }, ctx);
  const aliasSummary = await institutionAliasSummary(db);
  const orphans = await orphanAliases(db);

  // ① 행의 사람 수 — 기관 페이지 머리 "논문에 적힌 사람 N명"과 같은 셈(맨 위 기관 = 계열 단계 · 산하 기관 = 기관 단계)
  const familyPeople = peopleAt(book.authors, "family");
  const instPeople = peopleAt(book.authors, "institution");
  const people = Object.fromEntries(list.map((r) => {
    const at = (book.family.topOf(r.institutionId) === r.institutionId ? familyPeople : instPeople).get(r.institutionId);
    return [r.institutionId, at?.printed.length ?? 0] as const;
  }));
  // ② 오간 사람 — 지도 `어디서 어디로` 보기와 같은 묶음(같은 열 · 같은 함수). 별(onSky)은 이 화면에 없다.
  const log = buildMoveLog({
    columns: book.columns, topOf: book.family.topOf, onSky: new Set(), nowOf: book.ctx.nowOf,
    verified: new Set(book.authors.filter((p) => p.identity.verified).map((p) => p.authorId)),
    institutions: new Map([...book.insts.values()].map((i) => [i.id, { name: i.name, slug: i.slug }] as const)),
  });
  const moveRows = log.groups.pair.map((g) => ({ key: g.key, segs: groupRowSegs(log, g, { showYears: true, showUnknown: true, links: true }) }));
  const movers = new Set(log.moves.map((m) => m.authorId)).size;

  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  const withPapers = list.filter((r) => r.paperCount > 0).length;

  // 기관으로 묶이지 않은 표기의 재지정 대상 = 흡수되지 않은 기관 전량(aliasReassignTargets — 상세 페이지·인박스 alias 카드와 같은 목록).
  // 그 행이 없으면 절 자체를 그리지 않으므로 조회도 하지 않는다.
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
      <p style={{ ...muted, marginTop: 0 }}>{institutionsSubtitle(withPapers)}</p>

      <InstitutionListBody
        list={list}
        anchors={anchorsView.anchors}
        view={view}
        people={people}
        movers={movers}
        after={
          <>
            <InstitutionMoves
              title={MOVES_SECTION_TITLE} help={MOVES_SECTION_HELP} rows={moveRows}
              mapHref={movesLensHref({ by: "pair" })} mapText={MAP_MOVES_TEXT} from="/institutions"
            />

            {/* ▸ 관리 — 읽는 흐름 밖(기관 상세와 같은 자리): 행에서 걷은 운영 표지 · 서재 논문이 없는 기관 · 표기 요약 · 기관으로 묶이지 않은 표기 표. */}
            <details id="manage" style={{ marginTop: GAP.block, borderTop: "1px solid var(--border)", paddingTop: GAP.inner }}>
              <summary className="pl-manage" style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer", minHeight: TOUCH_TARGET, display: "flex", alignItems: "center" }}>{MANAGE}</summary>
              <InstitutionListManage list={list} view={view} />
              {/* 승격 회차 진행 한 줄(§11 운영) — /status 카드(T7)와 같은 사실. "3회 실패" = 인박스 소속 표기 흐름의 대기 수(같은 술어 ALIAS_AWAITING_USER). */}
              <section style={{ marginTop: GAP.block }}>
                <h3 style={H3}>{MANAGE_ALIASES}</h3>
                <p style={{ ...muted, margin: "0 0 8px" }}>
                  자동 처리 대기 {aliasSummary.pending} ·{" "}
                  <Link href={withFrom(inboxHref("alias"), "/institutions")} style={{ color: "var(--link)" }}>
                    3회 실패 {aliasSummary.failed}
                  </Link>{" "}
                  · 기관 아님 {aliasSummary.notInstitution}
                </p>
                {/* 기관으로 묶이지 않은 표기(institution_id IS NULL) — 기관별 별칭 표는 기관 문맥이라 승격 대기·"기관 아님" 행이 갈 곳이 없다(§11 운영).
                    표 컴포넌트는 상세 관리와 같은 AliasSections(재지정 select·되돌리기·재시도가 같은 술어로 선다). 0행이면 절째 생략. */}
                {orphans.length > 0 && (
                  <>
                    <p style={{ ...muted, margin: "8px 0 4px" }}>{orphanAliasesText(orphans.length)}</p>
                    <AliasSections rows={orphans} institutions={institutionOptions} />
                  </>
                )}
              </section>
            </details>
          </>
        }
      />
    </AnchorRailMain>
  );
}
