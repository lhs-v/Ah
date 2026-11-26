import { notFound } from "next/navigation";
import RowLink from "@/app/row-link";
import { db } from "@/db/client";
import { taskDetail } from "@/classify/lens-queries";
import { TaskMarkdown } from "@/app/lens-markdown";
import { CollectButton } from "@/app/collect-button";
import { canCollect } from "@/ingest/collect-rule";
import { backLabel, backTarget, withFrom } from "@/app/nav-back";
import { clampInline } from "@/app/ui";
import {
  descriptionSourceLabel, loadCwcDescription, loadEntitySections,
} from "@/classify/entity-description";
import { loadEntityHistory } from "@/classify/entity-history";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { listAnchors } from "@/anchors/store";
import { AnchorToggle } from "@/app/anchor-toggle";
import { anchorToggleProps } from "@/app/anchor-ui";
import { anchorSectionLink } from "@/app/anchor-sections";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864·글 열 640은 home-scale 정본(옛 860·760·"1rem").
import { FS, FS_BADGE, PAGE_PAD, READ_FRAME_W, READ_MEASURE_W } from "@/app/home/home-scale";
import { AnchorStar } from "@/app/anchor-star";

// 분야 렌즈 상세 /tasks/[slug] (E-3 §4): 설명(마크다운·태스크 링크 재작성) · 내 논문 목록 ·
// 대표 자원 · "지도에서 이 섹터"(/graph?task=) · 수집 후보(CollectButton 재사용).
export const dynamic = "force-dynamic";

function repoLabel(owner: string | null, name: string | null, url: string): string {
  if (owner && name) return `${owner}/${name}`;
  return name ?? owner ?? url.replace(/^https?:\/\//, "");
}
function starLabel(stars: number | null): string | null {
  if (stars == null || stars <= 0) return null;
  return stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : String(stars);
}

export default async function TaskDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  // ?from= 수신(audit A91): 칩·범례·피드에서 온 곳으로 1단계 복귀, 없으면 /tasks.
  const back = backTarget((await props.searchParams).from, "/tasks");
  // 앵커 행은 한 번만 읽는다 — 제목 옆 앵커 표지(taskDetail.area)와 앵커 토글(앵커 묶음 §3)이 같은 행을 나눠 쓴다.
  const anchorRows = await listAnchors(db);
  const detail = await taskDetail(db, decodeURIComponent(slug), anchorRows);
  if (!detail) notFound();

  // 절 블록 재료 — 절 스냅샷은 렌더용으로 한 번만 읽어 이력 로더에 넘긴다(이력 로더와의 이중 로드
  // 제거, loadEntityHistory 시그니처 계약 — lens-queries 내부 1회는 동결 제약으로 잔존). CWC 원문은
  // curated가 가리고 있을 때만 재조회한다 — source가 'cwc'면 본문이 곧 CWC 원문이라 그대로 쓴다
  // (편집 중 대조가 어느 페이지에서든 가능해야 함, 목업 ②).
  const sectionEntry = (await loadEntitySections(db, "task", [detail.taskId])).get(detail.taskId) ?? {};
  const [historyView, cwcDescription] = await Promise.all([
    loadEntityHistory(db, "task", detail.taskId, sectionEntry),
    detail.description.source === "curated"
      ? loadCwcDescription(db, "task", detail.taskId)
      : detail.description.text,
  ]);

  const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  const sourceLabel = descriptionSourceLabel(detail.description.source);

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="task" id={detail.taskId} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: FS[0], marginBottom: 12 }}>
        {/* 백링크 라벨은 nav-back(backLabel → terms 단일 원천) */}
        <RowLink href={back} style={linkStyle}>{backLabel(back)}</RowLink>
        <AnchorToggle {...anchorToggleProps(anchorRows, "task", detail.taskId, `/tasks/${detail.slug}`)} />
      </div>

      {/* 제목 + 앵커 표지(이 태스크가 앵커 자신일 때만 — 소속은 논문 단위) + 편수 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {detail.area && (
          <AnchorStar hue={detail.area.hue} size={10} />
        )}
        <h1 style={{ margin: 0, fontSize: FS[1] }}>{detail.name}</h1>
        {/* 절이 비면(트리에 그 절이 없다) 링크 대신 문구만 — 빈 필터 화면으로 보내지 않는다.
            ?all=1을 싣는다(anchorSectionLink) — 그 절에서 1편뿐인 태스크도 접힘 줄이 아니라 행으로 보이게. */}
        {detail.area && detail.area.sectionCount > 0 && (
          <RowLink href={anchorSectionLink("/tasks", detail.area.anchorId)} style={{ fontSize: FS[0], color: "var(--muted)", textDecoration: "none" }}>
            앵커 절 →
          </RowLink>
        )}
        {detail.area && detail.area.sectionCount === 0 && (
          <span style={{ fontSize: FS[0], color: "var(--muted)" }} title="이 앵커에 든 논문이 아직 없습니다">앵커 절 0편</span>
        )}
        <span style={{ fontSize: FS[0], color: "var(--muted)" }}>· {detail.papers.length}편</span>
      </div>

      {/* "지도에서 이 섹터" — 하드 네비(그래프 페이지로 이동, ?task= 딥링크) */}
      <div style={{ marginTop: 10 }}>
        <a
          href={withFrom(`/graph?task=${detail.slug}`, `/tasks/${detail.slug}`)}
          style={{
            display: "inline-block",
            fontSize: FS[0],
            color: "var(--accent-teal)",
            border: "1px solid #2a5a58",
            borderRadius: 999,
            padding: "4px 14px",
            textDecoration: "none",
          }}
        >
          지도에서 이 섹터 →
        </a>
      </div>

      {/* 설명(마크다운 — 태스크 간 링크 /tasks/... 재작성). 본문·출처는 entityDescription 단일 원천. */}
      {detail.description.text ? (
        <div style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
          {sourceLabel && (
            <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>
          )}
          <TaskMarkdown content={detail.description.text} />
        </div>
      ) : (
        <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 16 }}>아직 설명이 없습니다.</p>
      )}

      {/* 절 블록(Pass D 프런트 Task 2·3) — 설명 인라인 출처·편집 ✎·"내 서재에서"·CWC 원문·이력 접이식 */}
      <EntitySectionsView
        kind="task"
        id={detail.taskId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={cwcDescription}
        sections={sectionEntry}
        view={historyView}
      />

      {/* 대표 자원: 공식 저장소 최고 스타 1 · 아티팩트 수 */}
      {(detail.topRepo || detail.artifactCount > 0) && (
        <section style={{ marginTop: 20 }}>
          <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>대표 자원</h2>
          {detail.topRepo && (
            <div style={{ fontSize: FS[0], display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: FS_BADGE, color: "var(--accent-gold)", border: "1px solid #6a5a2a", borderRadius: 8, padding: "0 5px" }}>공식</span>
              <a href={detail.topRepo.url} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                {repoLabel(detail.topRepo.owner, detail.topRepo.name, detail.topRepo.url)}
              </a>
              {starLabel(detail.topRepo.stars) && (
                <span style={{ color: "var(--accent-gold)", fontSize: FS[0] }}>★{starLabel(detail.topRepo.stars)}</span>
              )}
            </div>
          )}
          {detail.artifactCount > 0 && (
            <div style={{ fontSize: FS[0], color: "var(--muted)" }}>HF 아티팩트 {detail.artifactCount}개</div>
          )}
        </section>
      )}

      {/* 내 논문 목록 — library 행 문법 재사용(제목·연도·피인용) */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>내 논문</h2>
        {detail.papers.length === 0 ? (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 이 태스크의 논문이 없습니다.</p>
        ) : (
          detail.papers.map((p) => (
            <RowLink key={p.id} href={withFrom(`/papers/${p.id}`, `/tasks/${detail.slug}`)} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
              <article style={{ borderBottom: "1px solid var(--border)", padding: "0.5rem 0.4rem", minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
                  <div style={{ fontSize: FS[0], fontWeight: 600, ...clampInline, lineHeight: 1.35, flex: 1, minWidth: 0 }} title={p.title ?? undefined}>
                    {p.title ?? "(제목 인식 중)"}
                  </div>
                  {p.year && <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto" }}>{p.year}</span>}
                  {p.citationCount != null && (
                    <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto" }}>{p.citationCount.toLocaleString()}</span>
                  )}
                </div>
              </article>
            </RowLink>
          ))
        )}
      </section>

      {/* 수집 후보: 이 태스크 논문들이 공통 인용하는 코퍼스 밖 상위 3 */}
      {detail.candidates.length > 0 && (
        <section style={{ marginTop: 20 }}>
          <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 4px", letterSpacing: 0.3 }}>수집 후보</h2>
          <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, marginBottom: 8 }}>
            이 태스크의 논문들이 공통으로 인용하지만 아직 서재에 없는 논문입니다.
          </p>
          {detail.candidates.map((c, i) => {
            // 수집 입구와 같은 규칙(collect-rule canCollect — 2026-11-25부터 PDF가 없어도 S2 신원이 있으면 서지만 있는 논문으로 들인다 · 버튼 글자가 갈래를 말한다).
            const collectable = canCollect({ arxivId: c.citedArxivId, openAccessPdfUrl: c.citedOpenAccessPdfUrl, s2Id: c.citedS2Id });
            return (
              <div
                key={c.citedS2Id ?? c.citedArxivId ?? i}
                style={{ fontSize: FS[0], display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderBottom: "1px solid var(--border)", minWidth: 0 }}
              >
                <span style={{ color: "var(--text)", flex: 1, minWidth: 0, ...clampInline }} title={c.citedTitle ?? undefined}>
                  {c.citedTitle ?? "(제목 없음)"}
                  {c.citedYear != null && <span style={{ color: "var(--muted)", marginLeft: 4 }}>({c.citedYear})</span>}
                </span>
                <span style={{ fontSize: FS[0], color: "var(--accent-teal)", flex: "0 0 auto" }}>{c.citers}편 공통</span>
                {collectable && (
                  <CollectButton
                    input={{
                      s2Id: c.citedS2Id,
                      arxivId: c.citedArxivId,
                      title: c.citedTitle,
                      openAccessPdfUrl: c.citedOpenAccessPdfUrl,
                    }}
                  />
                )}
              </div>
            );
          })}
        </section>
      )}
    </main>
  );
}
