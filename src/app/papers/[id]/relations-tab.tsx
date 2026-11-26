"use client";

import { useEffect, useState } from "react";
import RowLink from "@/app/row-link";
import { TierBadge } from "@/app/ui";
import type { RelationRow, Relations } from "@/citations/relations-view";
import { withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import { FS } from "@/app/home/home-scale";

// 관계 탭 (E-3 §3): 유래 Top5 · 파급 Top5(각 행 문맥 1문장) · 미니 계보 · 지도에서 점화.
// 유래/파급 목록은 서버(page.tsx)가 loadRelations로 조립해 주입. 미니 계보만 /api/papers/[id]/lineage를
// 클라에서 1회 조회(lineage-card와 동일 계약 — 목록 부품을 여기 경량 재현).

type LineageItem = { id: string; title: string; publicationDate: string | null };
type LineagePayload = { ancestors: LineageItem[]; descendants: LineageItem[] };

// from: 이 논문 경로 — 논문→논문 링크와 지도 점화에 ?from=을 실어 ←가 이 논문으로 돌아온다(audit A90·A94).
function RelationList({ title, emptyText, rows, from }: { title: string; emptyText: string; rows: RelationRow[]; from: string }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <h3 style={{ fontSize: FS[0], margin: "0 0 8px", color: "var(--text)" }}>{title}</h3>
      {rows.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{emptyText}</p>
      ) : (
        <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
          {rows.map((r) => (
            <li key={r.paperId} style={{ borderBottom: "1px solid var(--border)", padding: "8px 0" }}>
              <div style={{ fontSize: FS[0] }}>
                <RowLink href={withFrom(`/papers/${r.paperId}`, from)} style={{ color: "var(--link)", textDecoration: "none" }}>
                  {r.title}
                </RowLink>
                {r.year != null && <span style={{ color: "var(--muted)", marginLeft: 4 }}>({r.year})</span>}
                <TierBadge
                  tier={r.tier}
                  grade={r.grade}
                  influential={r.influential}
                  mentionCount={r.mentionCount}
                  sections={r.sections}
                />
              </div>
              {r.context && (
                <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 3, lineHeight: 1.5, fontStyle: "italic" }}>
                  “{r.context}”
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function RelationsTab({ paperId, relations }: { paperId: string; relations: Relations }) {
  const [lineage, setLineage] = useState<LineagePayload | null>(null);
  const [lineageError, setLineageError] = useState(false);
  const from = `/papers/${paperId}`;

  useEffect(() => {
    let cancelled = false;
    void apiCall<LineagePayload>(`/api/papers/${paperId}/lineage`, "GET").then((r) => {
      if (cancelled) return;
      if (r.ok) setLineage(r.data);
      else setLineageError(true);
    });
    return () => {
      cancelled = true;
    };
  }, [paperId]);

  return (
    <div style={{ padding: "0 1rem 2rem" }}>
      {/* 용어 통일(사용자 07-17): 유래/파급·조상/후손 → Cites/Cited by(지도 카드와 동일 문법). */}
      <RelationList
        title="→ Cites · 이 논문이 인용"
        emptyText="서재 안에 이 논문이 인용한 논문이 없습니다."
        rows={relations.origins}
        from={from}
      />
      <RelationList
        title="← Cited by · 이 논문을 인용"
        emptyText="서재 안에 이 논문을 인용한 논문이 없습니다."
        rows={relations.impacts}
        from={from}
      />

      {/* 미니 계보(직계 인용 이웃 — /api/papers/[id]/lineage). 위 목록이 grade Top5라면 이건 전량 직계 요약. */}
      <div style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: FS[0], margin: "0 0 8px", color: "var(--text)" }}>계보 요약</h3>
        {lineageError ? (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>관계를 불러오지 못했습니다.</p>
        ) : !lineage ? (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>불러오는 중…</p>
        ) : (
          <div style={{ display: "flex", gap: 20, fontSize: FS[0], color: "var(--muted)", flexWrap: "wrap" }}>
            <span>
              <span style={{ color: "var(--accent-gold)" }}>→ Cites</span> {lineage.ancestors.length}편
            </span>
            <span>
              <span style={{ color: "var(--accent-teal)" }}>← Cited by</span> {lineage.descendants.length}편
            </span>
          </div>
        )}
      </div>

      {/* 지도에서 점화(하드 네비게이션 — 그래프를 떠난다) */}
      <a
        href={withFrom(`/graph?focus=${paperId}`, from)}
        style={{
          display: "inline-block",
          fontSize: FS[0],
          color: "var(--accent-gold)",
          border: "1px solid #6a5a2a",
          borderRadius: 999,
          padding: "4px 14px",
          textDecoration: "none",
        }}
      >
        지도에서 점화 →
      </a>
    </div>
  );
}
