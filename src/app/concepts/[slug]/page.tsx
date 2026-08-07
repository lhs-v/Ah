import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { conceptDetail } from "@/classify/lens-queries";
import { ConceptMarkdown } from "@/app/lens-markdown";
import { CollectButton } from "@/app/collect-button";
import { withFrom } from "@/app/nav-back";
import { t } from "@/app/terms";
import {
  descriptionSourceLabel, loadCwcDescription, loadEntitySections,
} from "@/classify/entity-description";
import { loadEntityHistory } from "@/classify/entity-history";
import { EntitySectionsView } from "@/app/entity-sections-view";

// 개념 렌즈 상세 /concepts/[slug] (E-3 §4): 정의(마크다운·KaTeX) · 도입 논문(코퍼스 매칭 시 허브 링크,
// 밖이면 arXiv 링크+수집 버튼) · 내 서재 사용 논문 타임라인(연도순) · 지도 개념 모드 링크(/graph?mode=concept).
export const dynamic = "force-dynamic";

export default async function ConceptDetailPage(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const detail = await conceptDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();

  // 절 블록 재료 — 절 스냅샷은 렌더용으로 한 번만 읽어 이력 로더에 넘긴다(이력 로더와의 이중 로드
  // 제거, loadEntityHistory 시그니처 계약 — lens-queries 내부 1회는 동결 제약으로 잔존). CWC 원문은
  // curated가 가리고 있을 때만 재조회한다 — source가 'cwc'면 본문이 곧 CWC 원문이라 그대로 쓴다
  // (편집 중 대조가 어느 페이지에서든 가능해야 함, 목업 ②).
  const sectionEntry = (await loadEntitySections(db, "method", [detail.methodId])).get(detail.methodId) ?? {};
  const [historyView, cwcDescription] = await Promise.all([
    loadEntityHistory(db, "method", detail.methodId, sectionEntry),
    detail.description.source === "curated"
      ? loadCwcDescription(db, "method", detail.methodId)
      : detail.description.text,
  ]);

  const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  const arxivUrl = detail.sourcePaperArxivId ? `https://arxiv.org/abs/${detail.sourcePaperArxivId}` : null;
  const sourceLabel = descriptionSourceLabel(detail.description.source);

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        {/* 감사 G-3: 백링크 라벨 하드코딩 잔존 2곳 중 하나 — terms 단일 원천으로(영어 Base 규약) */}
        <Link href="/concepts" style={linkStyle}>← {t("concepts")}</Link>
      </p>

      {/* 제목 + 풀네임 + 도입연도 + 편수 */}
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 17 }}>{detail.name}</h1>
        {detail.fullName && detail.fullName !== detail.name && (
          <span style={{ fontSize: 13, color: "var(--muted)" }}>{detail.fullName}</span>
        )}
        {detail.introducedYear != null && (
          <span style={{ fontSize: 13, color: "var(--muted)" }}>· {detail.introducedYear} 도입</span>
        )}
        <span style={{ fontSize: 13, color: "var(--muted)" }}>· {detail.usage.length}편 사용</span>
      </div>

      {/* 지도 개념 모드 링크 */}
      <div style={{ marginTop: 10 }}>
        <a
          href={withFrom("/graph?mode=concept", `/concepts/${detail.slug}`)}
          style={{
            display: "inline-block",
            fontSize: 13,
            color: "var(--accent-teal)",
            border: "1px solid #2a5a58",
            borderRadius: 999,
            padding: "4px 14px",
            textDecoration: "none",
          }}
        >
          지도에서 개념 모드 →
        </a>
      </div>

      {/* 정의(마크다운 + KaTeX 수식) — 본문과 출처는 entityDescription 단일 원천에서만 온다 */}
      {detail.description.text ? (
        <div style={{ marginTop: 16, maxWidth: 760 }}>
          {sourceLabel && (
            <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>
          )}
          <ConceptMarkdown content={detail.description.text} />
        </div>
      ) : (
        <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 16 }}>아직 정의가 없습니다.</p>
      )}

      {/* 절 블록(Pass D 프런트 Task 2·3) — 정의 인라인 출처·편집 ✎·"내 서재에서"·CWC 원문·이력 접이식 */}
      <EntitySectionsView
        kind="method"
        id={detail.methodId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={cwcDescription}
        sections={sectionEntry}
        view={historyView}
      />

      {/* 도입 논문: 코퍼스 매칭 시 허브 링크, 밖이면 arXiv 외부 링크 + 수집 버튼 */}
      {detail.sourcePaperArxivId && (
        <section style={{ marginTop: 20 }}>
          <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>도입 논문</h2>
          {detail.sourcePaperId ? (
            <Link href={withFrom(`/papers/${detail.sourcePaperId}`, `/concepts/${detail.slug}`)} style={{ ...linkStyle, fontSize: 13 }}>
              서재에서 보기 → <span style={{ color: "var(--muted)" }}>(arXiv:{detail.sourcePaperArxivId})</span>
            </Link>
          ) : (
            <div style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {arxivUrl && (
                <a href={arxivUrl} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                  arXiv:{detail.sourcePaperArxivId} ↗
                </a>
              )}
              <span style={{ color: "var(--muted)" }}>코퍼스 밖</span>
              <CollectButton input={{ arxivId: detail.sourcePaperArxivId, title: detail.name }} />
            </div>
          )}
        </section>
      )}

      {/* 내 서재 사용 논문 타임라인(연도순) */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>사용 타임라인</h2>
        {detail.usage.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>아직 서재에 사용 논문이 없습니다.</p>
        ) : (
          detail.usage.map((u) => (
            <Link key={u.id} href={withFrom(`/papers/${u.id}`, `/concepts/${detail.slug}`)} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
                <span style={{ fontSize: 12, color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{u.year ?? "—"}</span>
                <span style={{ fontSize: 14, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
                  {u.title ?? "(제목 인식 중)"}
                </span>
              </div>
            </Link>
          ))
        )}
      </section>

    </main>
  );
}
