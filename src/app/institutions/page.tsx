import Link from "next/link";
import { db } from "@/db/client";
import { institutionAliasSummary, institutionList } from "@/classify/lens-queries";
import { collapseToParent, institutionMovements } from "@/institutions/movement";
import { tFull } from "@/app/terms";
import { withFrom } from "@/app/nav-back";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph } from "@/app/institutions/movement-layout";

// 기관 목록 /institutions(기관 스펙 §8) — 카드 목록 + 상단 이동 소형 그래프.
// LensTabs가 없는 이유는 /benchmarks와 같다(page.tsx:6-8): 4렌즈 동결 어휘 밖이다. 진입은 nav Explore 활성
// 판정(nav-tabs activePrefixes)과 /authors 설명문 한 줄이 맡는다(⌘K 팔레트 항목은 §13 이월 — palette route는
// 타 세션 미커밋 파일이라 무접촉).
// 두 레이아웃(원본·상위 접기)을 **서버에서 둘 다** 계산해 내려보낸다 — 토글은 클라 상태뿐이라 재조회가 없다.
// 간선 접기는 T3 collapseToParent(§7 소유)를 부른다 — 화면이 "같은 상위면 이동 아님" 규칙을 복제하지 않는다.
export const dynamic = "force-dynamic";

export default async function InstitutionsPage() {
  const list = await institutionList(db);
  const moves = await institutionMovements(db);
  const aliasSummary = await institutionAliasSummary(db);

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
      {r.verifyAttempts >= 3 && <span style={{ fontSize: 11, color: "var(--err)" }}>3회 실패</span>}
    </div>
  );

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("institutions")}</h1>
      <p style={{ ...muted, marginTop: 0 }}>
        서재 논문의 소속·기관 표기를 표기 원장으로 접어 세운 기관 {list.length}곳 · 편수 내림차순(흡수된 기관 제외)
      </p>

      <MovementGraph raw={raw} collapsed={collapsed} />

      <section style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>서재 기관 {withPapers.length}곳</h2>
        {withPapers.length === 0 ? (
          <p style={muted}>아직 서재 논문이 걸린 기관이 없습니다 — 씨앗 적용(institutions:seed) 뒤 재구축이 필요합니다.</p>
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
    </main>
  );
}
