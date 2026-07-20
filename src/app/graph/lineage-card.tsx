"use client";

// 계보 카드(07-17 전면 개편 — 사용자 "난잡, 처음 봐도 한눈에"):
//   위계(인용 그래프 도구 관례 — Semantic Scholar 논문 페이지·Google Scholar "Cited by" 참조):
//   ① 정체(색 스트립·제목·Area·연도·Task) ② 계량(출처 표기: S2/서재 구분)
//   ③ 관계 두 방향 — "Cites"(이 논문이 인용, 금·과거)·"Cited by"(이 논문을 인용, 청록·미래).
//      행 레이아웃 양방향 동일(통일 리스팅): 제목·연도 + 신호 체크리스트 3슬롯(항상 3개 — 충족/미충족).
//   ④ 명목(nominal) 인용은 별도 접이식 섹션으로 분리(하중과 안 섞임 — 사용자 07-17).
//   ⑤ 행동 줄.
//   용어 통일(사용자 07-17): 조상/후손·유래/파급 → Cites/Cited by (영어 표기 + 한글 부제).

import { useEffect, useState } from "react";

type Item = {
  id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null;
  tier: "load" | "nominal" | null; grade: number;
  influential: boolean; methodology: boolean; mentionCount: number; sections: string[];
};
type Lineage = { ancestors: Item[]; descendants: Item[]; wikiSlug: string | null; selfDate: string | null; crossCount: number };

/** L2 카드 확장 데이터 — 부모(graph3-client)가 G2Node에서 계산해 주입. 카드는 표시만(자체 fetch 금지). */
export type CardExtra = {
  officialRepoStars: number | null; // 공식 레포 스타(없으면 null)
  repoKey: string | null;       // 대표 레포 "owner/name"(스타순 1위) — 자원 줄 링크
  trendingScore: number | null; // 스타/시간 — 혜성 꼬리와 동일 원천(gh 직접 측정 우선·CWC 폴백)
  trendingSource: "gh" | "cwc" | null; // 🔥 출처 표기(07-17i)
  hasModel: boolean;
  hasDataset: boolean;
  hfModelUrl: string | null;   // 대표 HF 모델 링크(07-17f) — 없으면 텍스트만
  hfModelId: string | null;    // 대표 HF 모델 id(07-17g — "무엇인지" 표기: openai/whisper-large-v3)
  hfModelCount: number;        // 총 개수("외 N")
  hfDatasetUrl: string | null; // 대표 HF 데이터셋 링크
  hfDatasetId: string | null;
  hfDatasetCount: number;
  degree: number;               // 서재 내 직계 인용 연결 수
  reception: number;            // 피인용 문맥 표본 수(S2 수집분, ≤30)
  citationCount: number | null; // S2 피인용수(미수확 null)
  influentialCitationCount: number | null; // S2 영향력 인용수(미수확 null)
  taskLabel: string | null;     // primaryTaskSlug 프리티(헤더 부제) — 없으면 생략
  areaName: string | null;      // 내 Area 표시명(색 스트립 레이블)
};

// 위성 색과 1:1(§1.7 Task 8 — 지도 위 점의 범례를 카드가 겸한다): 레포=회청·모델=주황·데이터셋=녹.
const SAT = { repo: "#cbd2ea", model: "#f2994a", dataset: "#5ecb8a" } as const;
const satDot = (c: string) => (
  <span aria-hidden style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: c, marginRight: 4, verticalAlign: "1px" }} />
);

const GOLD = "var(--accent-gold)";
const TEAL = "var(--accent-teal)";

/** 발행일(2017-06 또는 2017-06-12) → 연도 문자열. 없으면 null. */
function yearOf(date: string | null): string | null {
  if (!date) return null;
  const m = /^(\d{4})/.exec(date);
  return m ? m[1] : null;
}

/** 신호 체크리스트 3슬롯(대사층 신호와 1:1 — tier.ts decideTier 술어). 항상 3칸: 충족=금·미충족=흐림.
 *  라벨 = 공식 용어(07-17d 사용자): S2가 실제로 쓰는 "Highly Influential"·intent 분류명 "Methods",
 *  본문 등장은 서지학 관용 "Mentions"(섹션 표기 ·Methods§/·Exp§). 관계(간선) 속성이라 방향 중립 —
 *  주체는 툴팁이 방향별로 설명한다(Cites 행=이 논문이 인용자, Cited by 행=저 논문이 인용자). */
function SignalChecklist({ it, dir }: { it: Item; dir: "cites" | "citedBy" }) {
  const strongMention = it.sections.some((s) => s === "method" || s === "experiment") || it.mentionCount >= 3;
  const sec = it.sections.includes("method") ? " ·Methods§" : it.sections.includes("experiment") ? " ·Exp§" : "";
  const cites = dir === "cites";
  const slot = (on: boolean, label: string, title: string) => (
    <span
      title={title}
      style={{
        fontSize: 10, borderRadius: 6, padding: "0 5px", whiteSpace: "nowrap", lineHeight: "16px",
        border: `1px solid ${on ? "#6a5a2a" : "var(--border)"}`,
        color: on ? GOLD : "var(--muted)",
        opacity: on ? 1 : 0.45,
      }}
    >
      {on ? "✓" : "·"} {label}
    </span>
  );
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {slot(it.influential, "Highly Influential",
        cites ? "S2 공식 판정 — 이 논문이 저 논문에 강하게 의존한 인용" : "S2 공식 판정 — 저 논문이 이 논문에 강하게 의존한 인용")}
      {slot(it.methodology, "Methods",
        cites ? "S2 인용 의도 분류 — 이 논문이 저 논문의 방법을 사용" : "S2 인용 의도 분류 — 저 논문이 이 논문의 방법을 사용")}
      {slot(strongMention, `Mentions ${it.mentionCount}${sec}`,
        cites ? "로컬 본문 분석 — 이 논문 본문에서의 언급 횟수(Methods/Experiments 섹션 또는 3회+면 신호 성립)" : "로컬 본문 분석 — 저 논문 본문에서 이 논문 언급 횟수(Methods/Experiments 섹션 또는 3회+면 신호 성립)")}
    </span>
  );
}

/** 관계 행 — Cites/Cited by 공용(통일 리스팅): [연도] 제목(방향색) / 체크리스트 한 줄.
 *  호버 = 지도 스포트라이트(부모 콜백 — 카드↔지도 연동, 07-17). */
function RelationRow({ it, color, dir, onHover, onSelectItem }: { it: Item; color: string; dir: "cites" | "citedBy"; onHover?: (id: string | null) => void; onSelectItem?: (id: string) => void }) {
  const y = yearOf(it.publicationDate);
  return (
    <li
      style={{ listStyle: "none", padding: "6px 0", borderTop: "1px solid rgba(30,37,64,0.55)", cursor: onSelectItem ? "pointer" : onHover ? "default" : undefined }}
      onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
      onMouseEnter={onHover ? () => onHover(it.id) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
    >
      <div style={{ display: "flex", gap: 6, alignItems: "baseline" }}>
        <span style={{ color: "var(--muted)", fontSize: 10, flex: "0 0 30px" }}>{y ?? "—"}</span>
        <span style={{ color, fontSize: 12, lineHeight: 1.4 }} title={it.insight ?? undefined}>{it.title}</span>
      </div>
      <div style={{ marginLeft: 36, marginTop: 3 }}>
        <SignalChecklist it={it} dir={dir} />
      </div>
    </li>
  );
}

/** 방향 섹션 — Cites(금)·Cited by(청록) 공용. load 행만(명목은 아래 별도 섹션). Top5 + 펼치기.
 *  caption(07-17e 사용자 "같은 단어면 헷갈림"): 섹션 단위로 신호의 주체·Mentions의 본문 기준을 한 줄 고정. */
function DirectionSection({
  en, ko, caption, color, items, dir, onHover, onSelectItem,
}: { en: string; ko: string; caption: string; color: string; items: Item[]; dir: "cites" | "citedBy"; onHover?: (id: string | null) => void; onSelectItem?: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
        <span style={{ color, fontWeight: 700, fontSize: 13 }}>{en}</span>
        <span style={{ color: "var(--muted)", fontSize: 11 }}>{ko}</span>
        <span style={{ color, fontSize: 12, marginLeft: "auto" }}>{items.length}</span>
      </div>
      {items.length > 0 && (
        <div style={{ color: "var(--muted)", fontSize: 10, opacity: 0.75, margin: "1px 0 2px" }}>{caption}</div>
      )}
      {items.length === 0 ? (
        <div style={{ color: "var(--muted)", fontSize: 11, opacity: 0.6, padding: "4px 0" }}>서재 안에 없음</div>
      ) : (
        <ul style={{ padding: 0, margin: "4px 0 0" }}>
          {shown.map((it) => <RelationRow key={it.id} it={it} color={color} dir={dir} onHover={onHover} onSelectItem={onSelectItem} />)}
        </ul>
      )}
      {items.length > 5 && (
        <button
          onClick={() => setAll((v) => !v)}
          style={{ background: "none", border: "none", color: "var(--link)", fontSize: 11, cursor: "pointer", padding: "2px 0 0 36px" }}
        >
          {all ? "접기 ▲" : `전체 ${items.length}개 보기 ▼`}
        </button>
      )}
    </div>
  );
}

export function LineageCard({
  node,
  extra,
  onClose,
  onHoverItem,
  onSelectItem,
  onCollect,
  onShelve,
}: {
  // E-3 §1.10: lane 철거 — 카드는 id·title·hue·kind만 소비.
  node: { id: string; title: string; hue?: string | null; isStub?: boolean } | null;
  extra?: CardExtra | null;
  onClose: () => void;
  /** 카드 행 호버 → 지도 스포트라이트(부모가 그 노드·간선 강조, 07-17). 미지원(비계보 모드)이면 무동작. */
  onHoverItem?: (id: string | null) => void;
  /** 카드 행 클릭 → 그 논문으로 점화 전환 + 카메라 이동(부모가 igniteById 주입, 07-20). */
  onSelectItem?: (id: string) => void;
  /** 스텁 [+수집] — 스텁 노드일 때만. 부모가 수집 인큐. */
  onCollect?: () => void;
  /** 지도에서 내리기(F-1 §6.6) — active 실물 논문일 때만. 부모가 shelved 전환+재배분 전이+선택 해제. */
  onShelve?: () => void;
}) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [error, setError] = useState(false);
  const [nominalOpen, setNominalOpen] = useState(false); // 명목 섹션 — 기본 접힘(사용자 07-17 분리)

  useEffect(() => {
    if (!node) return;
    setError(false);
    setLineage(null);
    setNominalOpen(false);
    let cancelled = false;
    fetch(`/api/papers/${node.id}/lineage`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setLineage(d); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [node?.id]);

  // 인사이트 생성 동결(2026-07-14, 사용자 결정) — D-2c에서 증거 문장 기반으로 재설계 시 부활.

  if (!node) return null;

  const year = yearOf(lineage?.selfDate ?? null);
  const hue = node.hue ?? "var(--muted)";

  // 하중/명목 분리(사용자 07-17): 방향 섹션은 load만, 명목은 하단 접이식 통합 섹션.
  //   tier null(대사 미판정 — 재수확 직후 등)은 하중 목록에 두되 체크리스트가 전부 미충족으로 표시된다.
  const loadAnc = (lineage?.ancestors ?? []).filter((i) => i.tier !== "nominal");
  const loadDesc = (lineage?.descendants ?? []).filter((i) => i.tier !== "nominal");
  const nominal = [
    ...(lineage?.ancestors ?? []).filter((i) => i.tier === "nominal").map((i) => ({ it: i, dir: "cites" as const })),
    ...(lineage?.descendants ?? []).filter((i) => i.tier === "nominal").map((i) => ({ it: i, dir: "citedBy" as const })),
  ];

  const actionBtn: React.CSSProperties = {
    background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
    fontSize: 12, padding: "3px 8px", cursor: "pointer", whiteSpace: "nowrap",
  };
  const srcTag: React.CSSProperties = { fontSize: 9, color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 4, padding: "0 3px", marginLeft: 2, verticalAlign: "1px" };

  return (
    <div
      style={{
        position: "absolute", top: 0, right: 0, zIndex: 3, width: 320, maxWidth: "90vw", height: "100%",
        background: "rgba(12,16,32,0.96)", color: "var(--text)", padding: 16,
        borderLeft: "1px solid var(--border)", overflowY: "auto", boxSizing: "border-box",
      }}
    >
      <button onClick={onClose} style={{ float: "right", background: "none", border: "none", color: "var(--muted)", fontSize: 20, cursor: "pointer" }}>×</button>

      {/* ── ① 정체: myArea 색 스트립 + 제목 + Area·연도·Task ─────────────────── */}
      <div style={{ display: "flex", gap: 8, paddingRight: 24 }}>
        <span style={{ flex: "0 0 4px", alignSelf: "stretch", background: hue, borderRadius: 2 }} title={extra?.areaName ?? undefined} />
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 16, lineHeight: 1.25 }}>{node.title}</h3>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>
            {[extra?.areaName, year, extra?.taskLabel].filter(Boolean).join(" · ")}
          </div>
        </div>
      </div>

      {/* ── ② 계량: 출처를 나눠 표기 — 세상(S2) / 이 서재(로컬). isInfluential=S2 명시(사용자 07-17). ── */}
      {extra && !node.isStub && (
        <div style={{ margin: "12px 0 2px", fontSize: 12, lineHeight: 1.9 }}>
          <div>
            {extra.citationCount != null && <span>피인용 <strong>{extra.citationCount.toLocaleString()}</strong></span>}
            {extra.influentialCitationCount != null && extra.influentialCitationCount > 0 && (
              <span style={{ marginLeft: 10, color: GOLD }}>영향력 <strong>{extra.influentialCitationCount.toLocaleString()}</strong></span>
            )}
            {(extra.citationCount != null || (extra.influentialCitationCount ?? 0) > 0) && <span style={srcTag}>S2</span>}
          </div>
          <div style={{ color: "var(--muted)" }}>
            서재 연결 {extra.degree} · 피인용 문맥 {extra.reception}
          </div>
          {/* 자원 줄(07-17e "위성에 의미 있는 정보를") = 지도 위성 점의 범례를 겸한다(색 1:1).
              공식 레포명(외부 링크)·★스타·🔥trending(혜성과 동일 원천, 스타/시간)·HF 모델/데이터셋. */}
          {(extra.officialRepoStars != null || extra.hasModel || extra.hasDataset) && (
            <div style={{ color: "var(--muted)", display: "flex", flexWrap: "wrap", gap: 10, alignItems: "baseline" }}>
              {extra.officialRepoStars != null && (
                <span>
                  {satDot(SAT.repo)}
                  {extra.repoKey ? (
                    <a href={`https://github.com/${extra.repoKey}`} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none" }}>
                      {extra.repoKey}
                    </a>
                  ) : (
                    <span>공식 코드</span>
                  )}
                  <span style={{ color: GOLD, marginLeft: 5 }}>★{extra.officialRepoStars >= 1000 ? `${(extra.officialRepoStars / 1000).toFixed(1)}k` : extra.officialRepoStars}</span>
                  {extra.trendingScore != null && extra.trendingScore > 0 && (
                    <span
                      title={extra.trendingSource === "gh"
                        ? "GitHub 직접 측정(주간 평균) — 이 논문 구현 레포가 얻는 스타 속도(지도 혜성 꼬리와 동일 원천)"
                        : "CWC trending(직접 측정 부트스트랩 중 폴백) — 구현 레포의 스타 속도"}
                      style={{ marginLeft: 5, color: "#f2994a" }}
                    >
                      🔥{extra.trendingScore.toFixed(1)}★/h{extra.trendingSource === "cwc" ? " ·CWC" : ""}
                    </span>
                  )}
                </span>
              )}
              {/* HF 대표 항목을 이름으로(07-17g "무엇인지 알 수 있게"): id(owner/name) + 외 N. 긴 id는 말줄임. */}
              {extra.hasModel && (
                <span title={`HuggingFace 모델(지도 주황 위성)${extra.hfModelId ? ` — ${extra.hfModelId}` : ""}${extra.hfModelCount > 1 ? ` 외 ${extra.hfModelCount - 1}개` : ""}`} style={{ display: "inline-flex", alignItems: "baseline", maxWidth: "100%" }}>
                  {satDot(SAT.model)}
                  {extra.hfModelUrl ? (
                    <a href={extra.hfModelUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none", maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "inline-block", verticalAlign: "bottom" }}>
                      {extra.hfModelId ?? "HF 모델"}
                    </a>
                  ) : (
                    <span>{extra.hfModelId ?? "HF 모델"}</span>
                  )}
                  {extra.hfModelCount > 1 && <span style={{ marginLeft: 4, opacity: 0.6 }}>외 {extra.hfModelCount - 1}</span>}
                </span>
              )}
              {extra.hasDataset && (
                <span title={`HuggingFace 데이터셋(지도 녹색 위성)${extra.hfDatasetId ? ` — ${extra.hfDatasetId}` : ""}${extra.hfDatasetCount > 1 ? ` 외 ${extra.hfDatasetCount - 1}개` : ""}`} style={{ display: "inline-flex", alignItems: "baseline", maxWidth: "100%" }}>
                  {satDot(SAT.dataset)}
                  {extra.hfDatasetUrl ? (
                    <a href={extra.hfDatasetUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none", maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "inline-block", verticalAlign: "bottom" }}>
                      {extra.hfDatasetId ?? "HF 데이터셋"}
                    </a>
                  ) : (
                    <span>{extra.hfDatasetId ?? "HF 데이터셋"}</span>
                  )}
                  {extra.hfDatasetCount > 1 && <span style={{ marginLeft: 4, opacity: 0.6 }}>외 {extra.hfDatasetCount - 1}</span>}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── ③ 관계 — Cites(금·이 논문이 인용) / Cited by(청록·이 논문을 인용). load만·행 통일. ── */}
      {error ? (
        <p style={{ opacity: 0.6, color: "#e88", fontSize: 13 }}>계보를 불러오지 못했습니다.</p>
      ) : !lineage ? (
        <p style={{ opacity: 0.5, fontSize: 13 }}>불러오는 중…</p>
      ) : (
        <div style={{ borderTop: "1px solid var(--border)", marginTop: 10 }}>
          <DirectionSection
            en="→ Cites" ko="이 논문이 인용" color={GOLD} items={loadAnc} dir="cites" onHover={onHoverItem} onSelectItem={onSelectItem}
            caption="신호 = 이 논문이 아래 논문을 어떻게 썼나 · Mentions = 이 논문 본문 언급 수"
          />
          <DirectionSection
            en="← Cited by" ko="이 논문을 인용" color={TEAL} items={loadDesc} dir="citedBy" onHover={onHoverItem} onSelectItem={onSelectItem}
            caption="신호 = 아래 논문이 이 논문을 어떻게 썼나 · Mentions = 그쪽 본문 언급 수"
          />

          {/* ── ④ 명목(nominal) — 계승·의례적 인용. 하중과 분리(기본 접힘, 사용자 07-17). ── */}
          {nominal.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <button
                onClick={() => setNominalOpen((v) => !v)}
                title="명목 인용 — 실질 신호(영향력·방법론·본문 멘션) 없이 계보 표기로 남은 인용(예: 삼각형 빗변)"
                style={{ background: "none", border: "none", color: "var(--muted)", fontSize: 11, cursor: "pointer", padding: 0 }}
              >
                {nominalOpen ? "▾" : "▸"} 명목 인용 {nominal.length} <span style={{ opacity: 0.6 }}>— 실질 신호 없음</span>
              </button>
              {nominalOpen && (
                <ul style={{ padding: 0, margin: "4px 0 0", opacity: 0.75 }}>
                  {nominal.map(({ it, dir }) => (
                    <li
                      key={it.id}
                      style={{ listStyle: "none", padding: "4px 0", borderTop: "1px solid rgba(30,37,64,0.45)", fontSize: 11, cursor: onSelectItem ? "pointer" : undefined }}
                      onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
                      onMouseEnter={onHoverItem ? () => onHoverItem(it.id) : undefined}
                      onMouseLeave={onHoverItem ? () => onHoverItem(null) : undefined}
                    >
                      <span style={{ color: dir === "cites" ? GOLD : TEAL, marginRight: 6 }}>{dir === "cites" ? "→" : "←"}</span>
                      <span style={{ color: "var(--muted)" }}>{it.title}</span>
                      <span style={{ color: "var(--muted)", opacity: 0.6, marginLeft: 6 }}>{yearOf(it.publicationDate) ?? ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {lineage.crossCount > 0 && (
            <div style={{ fontSize: 12, marginTop: 10, color: TEAL }} title="내 밑줄이 세상의 피인용 문장과 근접한 수(E-4 §5)">
              ✦ 주목 교차 {lineage.crossCount}
            </div>
          )}
        </div>
      )}

      {/* ── ⑤ 행동 줄: 허브 열기·계보만(G)·비교에 추가·(스텁이면)+수집·내리기 ──────── */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "14px 0 0", borderTop: "1px solid var(--border)", paddingTop: 12 }}>
        {/* 허브 열기: 의도적 하드 네비게이션(<a>) — 그래프를 떠나 논문 허브로. Next <Link> 아님 */}
        <a href={`/papers/${node.id}`} style={{ ...actionBtn, textDecoration: "none", color: "var(--link)" }}>허브 열기 →</a>
        {lineage?.wikiSlug && (
          <a href={`/wiki/${encodeURIComponent(lineage.wikiSlug)}`} style={{ ...actionBtn, textDecoration: "none", color: TEAL }}>위키 →</a>
        )}
        {/* (구 계보만(G)·비교에 추가 버튼은 07-17d 기능 폐지와 함께 제거.) */}
        {node.isStub && onCollect && (
          <button onClick={onCollect} style={{ ...actionBtn, color: GOLD, borderColor: "#6a5a2a" }}>+수집</button>
        )}
        {/* 지도에서 내리기(F-1 §6.6) — active 실물만(부모가 onShelve 주입 여부로 게이트). 렌더만 제외·데이터 무영향. */}
        {!node.isStub && onShelve && (
          <button
            onClick={onShelve}
            title="지도에서 내리기 — 렌더만 제외(서재·허브·렌즈·통계·DB 무영향). 복원은 좌하단 '지도 밖' 도크·서재 행에서."
            style={{ ...actionBtn, color: "var(--muted)" }}
          >
            지도에서 내리기
          </button>
        )}
      </div>
    </div>
  );
}
