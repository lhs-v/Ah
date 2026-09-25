import Link from "next/link";
import { db } from "@/db/client";
import { asc, isNull } from "drizzle-orm";
import { INSTITUTION_VERIFY_MAX_ATTEMPTS, institutions } from "@/db/schema";
import { institutionAliasSummary, institutionList, orphanAliases } from "@/classify/lens-queries";
import { collapseToParent, institutionMovements } from "@/institutions/movement";
import { ACTION, tFull } from "@/app/terms";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import LensTabs, { LENSES } from "@/app/lens-tabs";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { AliasTable } from "@/app/institutions/alias-table";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph } from "@/app/institutions/movement-layout";

// 기관 목록 /institutions(기관 스펙 §8) — 카드 목록 + 상단 이동 소형 그래프.
// 감사 B5 A112: 렌즈 탭 6칸의 한 칸(전엔 탭 밖 — 4렌즈 동결 어휘). 백링크는 렌즈 탭·nav 탭이 이미 덮는 맨 경로면 숨긴다
// (규약 2 — 폴백 /authors는 렌즈 탭 "Authors"와 같은 목적지). 컨텍스트 실린 복귀(지도·상세발 ?from)만 남는다.
// 두 레이아웃(원본·상위 접기)을 **서버에서 둘 다** 계산해 내려보낸다 — 토글은 클라 상태뿐이라 재조회가 없다.
// 간선 접기는 T3 collapseToParent(§7 소유)를 부른다 — 화면이 "같은 상위면 이동 아님" 규칙을 복제하지 않는다.
export const dynamic = "force-dynamic";

export default async function InstitutionsPage(props: { searchParams: Promise<{ from?: string }> }) {
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — /authors 설명문의 "기관 보기"가 실어 보낸다. 무효/부재면 그 폴백.
  const { from } = await props.searchParams;
  const back = backTarget(from, "/authors");
  const list = await institutionList(db);
  const moves = await institutionMovements(db);
  const aliasSummary = await institutionAliasSummary(db);
  const orphans = await orphanAliases(db);

  const nodes = list.map((r) => ({ id: r.institutionId, slug: r.slug, name: r.name, papers: r.paperCount, parentId: r.parentId }));
  const parentOf = new Map(list.map((r) => [r.institutionId, r.parentId]));
  const toEdgeInput = (m: { fromId: string; toId: string; authorName: string }) => ({ fromId: m.fromId, toId: m.toId, authorName: m.authorName });
  const raw = layoutMovementGraph(buildMovementGraph(nodes, moves.map(toEdgeInput)));
  const collapsed = layoutMovementGraph(
    buildMovementGraph(collapseMovementNodes(nodes), collapseToParent(moves, parentOf).map(toEdgeInput)),
  );

  const withPapers = list.filter((r) => r.paperCount > 0);
  const empty = list.filter((r) => r.paperCount === 0);
  const muted: React.CSSProperties = { fontSize: 13, color: "var(--muted)" };

  const card = (r: (typeof list)[number]) => (
    <div key={r.institutionId} style={{ padding: "0.5rem 0.4rem", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
      <Link href={withFrom(ENTITY_PAGE_HREF.institution(r.slug), "/institutions")} style={{ fontSize: 14, color: "var(--text)", textDecoration: "none" }}>
        {r.name}
      </Link>
      {r.parentName && <span style={{ ...muted, fontSize: 11 }}>{r.parentName} 산하</span>}
      <span style={{ ...muted, flex: 1, minWidth: 0 }}>
        서재 {r.paperCount}편 · 저자 {r.authorCount}명{r.latestYear && ` · 최근 ${r.latestYear}`}
      </span>
      {/* 프로필 마커 — 승격·검증 회차의 진행이 목록에서 보인다(/authors ProfileAuthorTable과 같은 어휘). */}
      {r.profileCheckedAt == null && <span style={{ ...muted, fontSize: 11 }}>프로필 없음</span>}
      {r.refreshRequestedAt && <span style={{ fontSize: 11, color: "var(--accent-teal)" }}>● 갱신 요청됨</span>}
      {/* 상한은 schema 한 원천(D21) — 서버 컴포넌트라 값 import이 허용된다(클라 번들인 institution-labels와 다름). */}
      {r.verifyAttempts >= INSTITUTION_VERIFY_MAX_ATTEMPTS && <span style={{ fontSize: 11, color: "var(--err)" }}>3회 실패</span>}
    </div>
  );

  // 미귀속 표기의 재지정 대상 = 흡수되지 않은 기관 전량(상세 페이지와 같은 집합 — T5 PATCH 가드와 한 쌍).
  // 미귀속 행이 없으면 절 자체를 그리지 않으므로 조회도 하지 않는다.
  const institutionOptions = orphans.length === 0 ? [] : await db
    .select({ institutionId: institutions.id, name: institutions.name })
    .from(institutions)
    .where(isNull(institutions.mergedIntoId))
    .orderBy(asc(institutions.name));

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {!backLinkRedundant(back, [...NAV_TAB_HREFS, ...LENSES.map((l) => l.href)]) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      <LensTabs current="institutions" />
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("institutions")}</h1>
      <p style={{ ...muted, marginTop: 0 }}>
        서재 논문의 소속·기관 표기를 표기 원장으로 접어 세운 기관 {list.length}곳 · 편수 내림차순(흡수된 기관 제외)
      </p>

      <MovementGraph raw={raw} collapsed={collapsed} />

      <section style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>서재 기관 {withPapers.length}곳</h2>
        {withPapers.length === 0 ? (
          <p style={muted}>
            아직 서재 논문이 걸린 기관이 없습니다 — 소속 표기를 기관으로 묶는 일은 {ACTION.autoHandled}(기관 검증 잡 ·{" "}
            <Link href="/status/jobs" style={{ color: "var(--link)" }}>잡 관리</Link>).
          </p>
        ) : (
          withPapers.map(card)
        )}
      </section>

      {/* 편수 0 기관은 접어 둔다 — 씨앗만 선 기관이 목록에서 **사라지면** "왜 안 보이나"를 화면이 답할 수 없다. */}
      {empty.length > 0 && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ ...muted, cursor: "pointer" }}>서재 편수 0인 기관 {empty.length}곳</summary>
          <div style={{ marginTop: 8 }}>{empty.map(card)}</div>
        </details>
      )}

      {/* 승격 회차 진행 한 줄(§11 운영) — /status 카드(T7)와 같은 사실을 여기서도 한 줄로 말한다. */}
      <p style={{ ...muted, marginTop: 16 }}>
        표기: 자동 처리 대기 {aliasSummary.pending} · 3회 실패 {aliasSummary.failed} · 기관 아님 {aliasSummary.notInstitution}
      </p>

      {/* 미귀속 표기(institution_id IS NULL) — 기관별 별칭 표는 기관 문맥이라 승격 대기·"기관 아님" 행이 갈 곳이
          없다(§11 운영 "별칭 표에서 훑어보기"를 화면이 닫는 자리 — 코디네이터 판정, 스펙 §8 보강).
          표 컴포넌트는 상세 ⑨와 **같은 AliasTable**이다 — 재지정 select·되돌리기·재시도가 같은 술어로 선다.
          행이 든 institutionId(null이면 미귀속)로 재시도 버튼이 갈린다: 이 절의 행은 전부 null이라 "기관 아님"·
          되돌려 미귀속이 된 행에도 버튼이 서고, 상세 ⑨의 행은 전부 귀속이라 pending 조건만 남아 표시가 무변이다.
          0행이면 절째 생략 — 빈 틀은 정보가 없다(EntityLinkCards와 같은 판단). */}
      {orphans.length > 0 && (
        <section style={{ marginTop: 20 }}>
          <h2 style={{ fontSize: 16, marginBottom: 4 }}>미귀속 표기 {orphans.length}건</h2>
          <p style={{ ...muted, marginTop: 0 }}>
            아직 기관으로 접히지 않은 표기(승격 대기)와 &ldquo;기관 아님&rdquo; 판정 — 재지정하거나 다음 승격 회차로 되돌릴 수 있습니다.
          </p>
          <AliasTable rows={orphans} institutions={institutionOptions} />
        </section>
      )}
    </main>
  );
}
