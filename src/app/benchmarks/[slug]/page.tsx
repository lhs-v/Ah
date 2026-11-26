import { notFound } from "next/navigation";
import RowLink from "@/app/row-link";
import { db } from "@/db/client";
import { benchmarkDetail } from "@/classify/lens-queries";
import { ConceptMarkdown } from "@/app/lens-markdown";
import { backLabel, backTarget, withFrom } from "@/app/nav-back";
import { descriptionSourceLabel, loadEntitySections } from "@/classify/entity-description";
import { loadEntityHistory } from "@/classify/entity-history";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { BenchmarkLinkCards } from "@/app/benchmarks/link-cards";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864·글 열 640은 home-scale 정본(옛 860·760·"1rem").
import { FS, PAGE_PAD, READ_FRAME_W, READ_MEASURE_W } from "@/app/home/home-scale";

// 벤치마크 상세 /benchmarks/[slug] (벤치마크 플랜 Task 6): 개념 상세 동형 — 정의(마크다운·KaTeX) ·
// 절 블록(편집·이력) · 내 서재 사용 논문 타임라인 + 벤치마크 고유 재료인 **링크 카드 블록**
// (공식/HF/GitHub/논문 · 새 탭 · reason 툴팁 · links null이면 블록 생략). 개념의 도입 논문·지도
// 링크 블록이 없는 이유: 벤치마크엔 sourcePaper 개념이 없고 지도 모드 어휘에도 없다.
export const dynamic = "force-dynamic";

export default async function BenchmarkDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  // ?from= 수신(audit A91): 칩·피드에서 온 곳으로 1단계 복귀, 없으면 /benchmarks.
  const back = backTarget((await props.searchParams).from, "/benchmarks");
  const detail = await benchmarkDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();

  // 절 블록 재료 — 개념 상세와 같은 계약(렌더용 1회 읽기 → 이력 로더에 전달, 이중 로드 제거).
  // cwcDescription이 상수 null인 이유: 벤치마크엔 CWC 원천 설명 층 자체가 없다(benchmarks에
  // description 컬럼이 없다 — loadCwcDescription도 benchmark면 조회 없이 null 즉답). 접이식
  // "원문(CWC) 보기"와 편집 대조가 설 자리가 없는 것이 정직한 상태다.
  const sectionEntry = (await loadEntitySections(db, "benchmark", [detail.benchmarkId])).get(detail.benchmarkId) ?? {};
  const historyView = await loadEntityHistory(db, "benchmark", detail.benchmarkId, sectionEntry);
  const cwcDescription = null;

  const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  const sourceLabel = descriptionSourceLabel(detail.description.source);

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="benchmark" id={detail.benchmarkId} />
      <p style={{ fontSize: FS[0], marginTop: 0 }}>
        <RowLink href={back} style={linkStyle}>{backLabel(back)}</RowLink>
      </p>

      {/* 제목 + 별칭 + 편수 — 개념 헤더의 fullName 자리에 aliases(표기 변형·병합 흡수분)가 앉는다 */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: FS[1] }}>{detail.name}</h1>
        {detail.aliases.length > 0 && (
          <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{detail.aliases.join(" · ")}</span>
        )}
        <span style={{ fontSize: FS[0], color: "var(--muted)" }}>· {detail.usage.length}편 사용</span>
      </div>

      {/* 링크 카드 블록 — links가 null(미탐색/못 찾음)이면 컴포넌트가 스스로 생략한다 */}
      <BenchmarkLinkCards links={detail.links} />

      {/* 정의(마크다운 + KaTeX) — 벤치마크는 CWC 층이 없어 우리 층(definition 절)만 온다 */}
      {detail.description.text ? (
        <div style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
          {sourceLabel && (
            <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>
          )}
          <ConceptMarkdown content={detail.description.text} />
        </div>
      ) : (
        <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 16 }}>아직 정의가 없습니다.</p>
      )}

      {/* 절 블록 — 정의 인라인 출처·편집 ✎·"내 서재에서"·이력 접이식(개념·분야와 공유 컴포넌트) */}
      <EntitySectionsView
        kind="benchmark"
        id={detail.benchmarkId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={cwcDescription}
        sections={sectionEntry}
        view={historyView}
      />

      {/* 내 서재 사용 논문 타임라인(연도순) — 개념 상세와 동형 */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>사용 타임라인</h2>
        {detail.usage.length === 0 ? (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 서재에 사용 논문이 없습니다.</p>
        ) : (
          detail.usage.map((u) => (
            <RowLink key={u.id} href={withFrom(`/papers/${u.id}`, `/benchmarks/${detail.slug}`)} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
                <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{u.year ?? "—"}</span>
                <span style={{ fontSize: FS[0], color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
                  {u.title ?? "(제목 인식 중)"}
                </span>
              </div>
            </RowLink>
          ))
        )}
      </section>
    </main>
  );
}
