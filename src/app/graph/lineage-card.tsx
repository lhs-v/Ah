"use client";

// 계보 카드(07-20 재작성 — CardShell 조립):
//   ① 정체(왼쪽 색 스트립=Area · 제목 2줄 클램프 · 메타 = 저자·연도·출처·기관 + Task 칩).
//   ② 계량(피인용·영향력·서재 연결 3열 + 자원 줄: 레포★·🔥trending·HF 모델/데이터셋).
//   ③ 관계 — Cites(→금·이 논문이 인용)와 Cited by(←청록·이 논문을 인용)를 하나의 목록으로 통합.
//      행 = [방향+연도][제목 2줄 클램프][신호 3칩]. Highly Influential·Methods·Mentions N.
//      더보기 = 초기 5개, "N개 더" 클릭 시 점진 확장.
//   ④ 명목(nominal) 인용 — 별도 접이식(기본 접힘). ⑤ 주목 교차. ⑥ 행동 줄.
//   행 클릭 = 그 논문으로 점화(onSelectItem) · 호버 = 지도 스포트라이트(onHoverItem).

import { useEffect, useState } from "react";
import { CardShell, CardHead, CardSection, CardRow, SigChip, MetaChip, CARD, clamp2 } from "./card-shell";
import { SAT_COLOR, SAT_SHAPE, type SatShape } from "./satellite-encoding";
import { cometColor } from "./comet-color";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/entity-refresh-client";

type Item = {
  id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null;
  tier: "load" | "nominal" | null; grade: number;
  influential: boolean; methodology: boolean; mentionCount: number; sections: string[];
};
type Lineage = { ancestors: Item[]; descendants: Item[]; selfDate: string | null; crossCount: number };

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
  citationCount: number | null; // S2 피인용수(미수확 null)
  influentialCitationCount: number | null; // S2 영향력 인용수(미수확 null)
  taskLabel: string | null;     // primaryTaskSlug 프리티(헤더 부제) — 없으면 생략
  year: string | null;          // 발표연도(node.t·지도 반지름 원천) — 메타 줄, 계보 fetch 대기 없이 즉시
  authorsLabel: string | null;  // "제1저자 외 N명"(authors-format)
  org: string | null;           // 대표 기관(orgs[0])
  venueDisplay: string | null;  // 출처 약칭
};

// 위성 모양과 1:1(§1.7 Task 8 — 지도 위 점의 범례를 카드가 겸한다). G-1: 색은 SAT_COLOR 단일이고
// 레포·모델·데이터셋 구분은 모양(채운 원·사각·윤곽 원)이 진다 — satellite-encoding 단일 원천.
/** 모양별 CSS — switch 망라 검사로 SAT_SHAPE 확장이 컴파일 오류를 내게 한다(조용한 disc 폴백 금지). */
function satDotForm(shape: SatShape): React.CSSProperties {
  switch (shape) {
    case "disc":
      return { borderRadius: "50%", background: SAT_COLOR };
    case "square":
      return { borderRadius: 2, background: SAT_COLOR };
    case "ring":
      // border-box: 7×7을 유지해야 레포·모델 점과 크기가 어긋나지 않는다(테두리가 밖으로 붙지 않게).
      return { borderRadius: "50%", border: `1px solid ${SAT_COLOR}`, boxSizing: "border-box" };
    default: {
      const _exhaustive: never = shape;
      void _exhaustive; // 도달 불가
      return { borderRadius: "50%", background: SAT_COLOR };
    }
  }
}
const satDot = (shape: SatShape) => (
  <span
    aria-hidden
    style={{ display: "inline-block", width: 7, height: 7, marginRight: 4, verticalAlign: "1px", ...satDotForm(shape) }}
  />
);

/** 자원 줄 한 항목(A안 통일 — 07-20): [위성 모양점][이름 flex·말줄임][값 오른쪽 고정].
 *  레포·모델·데이터셋이 이 단일 규칙을 공유 — id/링크 길이가 달라도 이름이 남는 폭에서 말줄임돼
 *  행 폭이 카드에 고정되고 값(★·외 N)이 오른쪽에 줄맞춤(전체 이름은 title 툴팁). 값 없으면 자리만 유지. */
function ResourceRow({ shape, name, href, title, value }: { shape: SatShape; name: string; href?: string; title?: string; value?: React.ReactNode }) {
  const nameStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  return (
    <div title={title} style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: 12, padding: "2px 0" }}>
      {satDot(shape)}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" style={{ ...nameStyle, flex: 1, minWidth: 0 }}>{name}</a>
      ) : (
        <span style={{ ...nameStyle, flex: 1, minWidth: 0 }}>{name}</span>
      )}
      <span style={{ flex: "0 0 auto", color: "var(--muted)", whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}

const GOLD = CARD.gold;
const TEAL = CARD.teal;
// 역할색 3번째: 급상승(트렌딩). 지도 혜성 꼬리 머리색과 같은 원천(comet-color) — 이 카드는 지도 점의
//   범례를 겸하므로 "🔥 = 혜성 = 급상승"이 두 곳에서 같은 색이어야 한다. 텍스트라 알파 1로 받는다
//   (지도 꼬리는 0.25 — 알파만 다르고 RGB는 하나). G-1 이전엔 #f2994a = HUE.generative 완전 동일 리터럴.
const COMET = cometColor(1);

/** 발행일(2017-06 또는 2017-06-12) → 연도 문자열. 없으면 null. */
function yearOf(date: string | null): string | null {
  if (!date) return null;
  const m = /^(\d{4})/.exec(date);
  return m ? m[1] : null;
}

/** 연도 2자리 표기(’15). 없으면 —. 방향 셀 협소 → 통일 리스팅에서 2자리로. */
function shortYear(date: string | null): string {
  const y = yearOf(date);
  return y ? `’${y.slice(2)}` : "—";
}

/** 신호 판정(대사층 신호와 1:1 — tier.ts decideTier 술어 그대로). 강멘션 = method/experiment 섹션 또는 mentionCount≥3.
 *  라벨 = 공식 용어(07-17d): S2 "Highly Influential"·intent 분류명 "Methods"·서지 관용 "Mentions N(·Methods§/·Exp§)". */
function signalsOf(it: Item) {
  const strongMention = it.sections.some((s) => s === "method" || s === "experiment") || it.mentionCount >= 3;
  const sec = it.sections.includes("method") ? " ·Methods§" : it.sections.includes("experiment") ? " ·Exp§" : "";
  return (
    <>
      <SigChip on={it.influential}>Highly Influential</SigChip>
      <SigChip on={it.methodology}>Methods</SigChip>
      <SigChip on={strongMention}>Mentions {it.mentionCount}{sec}</SigChip>
    </>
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
  const [shownCount, setShownCount] = useState(5);        // 통합 관계 목록 표시 개수(더보기 A — 점진 확장)
  const [reloadKey, setReloadKey] = useState(0);          // [다시 불러오기] — 같은 노드 재fetch(audit A30)

  useEffect(() => {
    if (!node) return;
    setError(false);
    setLineage(null);
    setNominalOpen(false);
    setShownCount(5);
    let cancelled = false;
    // 비-200(404 {error} 등)은 "빈 계보"가 아니라 오류다(audit A30).
    apiCall<Lineage>(`/api/papers/${node.id}/lineage`, "GET").then((r) => {
      if (cancelled) return;
      if (r.ok) setLineage(r.data);
      else setError(true);
    });
    return () => { cancelled = true; };
  }, [node?.id, reloadKey]);

  // 인사이트 생성 동결(2026-07-14, 사용자 결정) — D-2c에서 증거 문장 기반으로 재설계 시 부활.

  if (!node) return null;

  const hue = node.hue ?? "var(--muted)";

  // 하중/명목 분리(사용자 07-17): 관계 목록은 load만(Cites→ 먼저, Cited by← 뒤로 통합), 명목은 하단 접이식.
  //   tier null(대사 미판정 — 재수확 직후 등)은 하중 목록에 두되 신호칩이 전부 미충족으로 표시된다.
  const loadAnc = (lineage?.ancestors ?? []).filter((i) => i.tier !== "nominal");
  const loadDesc = (lineage?.descendants ?? []).filter((i) => i.tier !== "nominal");
  const relations = [
    ...loadAnc.map((it) => ({ it, dir: "cites" as const })),
    ...loadDesc.map((it) => ({ it, dir: "citedBy" as const })),
  ];
  const nominal = [
    ...(lineage?.ancestors ?? []).filter((i) => i.tier === "nominal").map((i) => ({ it: i, dir: "cites" as const })),
    ...(lineage?.descendants ?? []).filter((i) => i.tier === "nominal").map((i) => ({ it: i, dir: "citedBy" as const })),
  ];
  const shownRelations = relations.slice(0, shownCount);
  const moreCount = relations.length - shownRelations.length;

  const actionBtn: React.CSSProperties = {
    background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
    fontSize: 12, padding: "3px 8px", cursor: "pointer", whiteSpace: "nowrap",
  };
  const metricCol: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 1 };
  const metricLabel: React.CSSProperties = { fontSize: 10, color: "var(--muted)" };

  // 메타 줄 = 저자·연도·출처·기관(Area는 왼쪽 색 스트립이 대신 — 07-20 메타에서 제거).
  const metaText = [extra?.authorsLabel, extra?.year, extra?.venueDisplay, extra?.org].filter(Boolean).join(" · ");

  return (
    <CardShell stripHue={hue} onClose={onClose}>
      {/* ── ① 정체 ─────────────────────────────────────────────────────────── */}
      <CardHead
        title={node.title}
        meta={(metaText || extra?.taskLabel) ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {metaText && <span>{metaText}</span>}
            {extra?.taskLabel && <MetaChip>{extra.taskLabel}</MetaChip>}
          </span>
        ) : undefined}
      />

      {/* ── ② 계량: 피인용·영향력·서재 연결 3열 + 자원 줄 ───────────────────── */}
      {extra && !node.isStub && (
        <CardSection label="계량">
          <div style={{ display: "flex", gap: 16, alignItems: "baseline", flexWrap: "wrap" }}>
            <div style={metricCol}>
              <div style={metricLabel}>피인용</div>
              <div style={{ fontSize: 13 }}>
                {extra.citationCount != null ? extra.citationCount.toLocaleString() : "—"}
              </div>
            </div>
            <div style={metricCol}>
              {/* G-3 용어 브리지: 이 수치가 아래 신호 칩 "Highly Influential"과 같은 S2 개념임을 잇는다 */}
              <div style={metricLabel} title="S2 Highly Influential Citations — 신호 칩의 Highly Influential과 같은 개념">영향력(HI)</div>
              <div style={{ fontSize: 13, color: GOLD }}>
                {extra.influentialCitationCount != null && extra.influentialCitationCount > 0 ? extra.influentialCitationCount.toLocaleString() : "—"}
              </div>
            </div>
            <div style={metricCol}>
              <div style={metricLabel}>서재 연결</div>
              <div style={{ fontSize: 13 }}>{extra.degree}</div>
            </div>
          </div>

          {/* 자원 줄(07-17e "위성에 의미 있는 정보를") = 지도 위성 점의 범례를 겸한다(모양 1:1 — G-1).
              A안 통일(07-20): 항목당 한 줄 [아이콘][이름 flex·말줄임][값 오른쪽 고정]. 개수·id 길이가
              달라도 세로로 쌓여 정렬 일관 — 긴 링크는 남는 폭에서 말줄임(전체는 title 툴팁). ResourceRow 단일 규칙. */}
          {(extra.officialRepoStars != null || extra.hasModel || extra.hasDataset) && (
            <div style={{ marginTop: 8 }}>
              {extra.officialRepoStars != null && (
                <ResourceRow
                  shape={SAT_SHAPE.repo}
                  name={extra.repoKey ?? "공식 코드"}
                  href={extra.repoKey ? `https://github.com/${extra.repoKey}` : undefined}
                  title={`GitHub 레포(지도 채운 원 위성)${extra.repoKey ? ` — ${extra.repoKey}` : ""}`}
                  value={
                    <>
                      <span style={{ color: GOLD }}>★{extra.officialRepoStars >= 1000 ? `${(extra.officialRepoStars / 1000).toFixed(1)}k` : extra.officialRepoStars}</span>
                      {extra.trendingScore != null && extra.trendingScore > 0 && (
                        <span
                          title={extra.trendingSource === "gh"
                            ? "GitHub 직접 측정(주간 평균) — 이 논문 구현 레포가 얻는 스타 속도(지도 혜성 꼬리와 동일 원천)"
                            : "CWC trending(직접 측정 부트스트랩 중 폴백) — 구현 레포의 스타 속도"}
                          style={{ marginLeft: 5, color: COMET }}
                        >
                          🔥{extra.trendingScore.toFixed(1)}★/h{extra.trendingSource === "cwc" ? " ·CWC" : ""}
                        </span>
                      )}
                    </>
                  }
                />
              )}
              {/* HF 대표 항목을 이름으로(07-17g "무엇인지 알 수 있게"): id(owner/name) + 외 N. */}
              {extra.hasModel && (
                <ResourceRow
                  shape={SAT_SHAPE.model}
                  name={extra.hfModelId ?? "HF 모델"}
                  href={extra.hfModelUrl ?? undefined}
                  title={`HuggingFace 모델(지도 사각 위성)${extra.hfModelId ? ` — ${extra.hfModelId}` : ""}${extra.hfModelCount > 1 ? ` 외 ${extra.hfModelCount - 1}개` : ""}`}
                  value={extra.hfModelCount > 1 ? <span style={{ opacity: 0.6 }}>외 {extra.hfModelCount - 1}</span> : null}
                />
              )}
              {extra.hasDataset && (
                <ResourceRow
                  shape={SAT_SHAPE.dataset}
                  name={extra.hfDatasetId ?? "HF 데이터셋"}
                  href={extra.hfDatasetUrl ?? undefined}
                  title={`HuggingFace 데이터셋(지도 윤곽 원 위성)${extra.hfDatasetId ? ` — ${extra.hfDatasetId}` : ""}${extra.hfDatasetCount > 1 ? ` 외 ${extra.hfDatasetCount - 1}개` : ""}`}
                  value={extra.hfDatasetCount > 1 ? <span style={{ opacity: 0.6 }}>외 {extra.hfDatasetCount - 1}</span> : null}
                />
              )}
            </div>
          )}
        </CardSection>
      )}

      {/* ── ③ 관계 — Cites(→금)·Cited by(←청록) 통합 한 섹션. 신호 3칩·2줄 클램프·점진 확장. ── */}
      {error ? (
        <CardSection label="관계">
          <p style={{ opacity: 0.6, color: "var(--err)", fontSize: 13, margin: 0 }}>
            관계를 불러오지 못했습니다.{" "}
            <button onClick={() => setReloadKey((k) => k + 1)} style={actionBtn}>다시 불러오기</button>
          </p>
        </CardSection>
      ) : !lineage ? (
        <CardSection label="관계"><p style={{ opacity: 0.5, fontSize: 13, margin: 0 }}>불러오는 중…</p></CardSection>
      ) : (
        <>
          <CardSection
            label="관계"
            aside={
              <span style={{ display: "inline-flex", gap: 8 }}>
                <span style={{ color: GOLD }}>→ Cites {loadAnc.length}</span>
                <span style={{ color: TEAL }}>← Cited by {loadDesc.length}</span>
              </span>
            }
          >
            {relations.length === 0 ? (
              <div style={{ color: "var(--muted)", fontSize: 11, opacity: 0.6, padding: "4px 0" }}>서재 안에 연결된 논문 없음</div>
            ) : (
              <div>
                {shownRelations.map(({ it, dir }) => (
                  <CardRow
                    key={`${dir}:${it.id}`}
                    dir={`${dir === "cites" ? "→" : "←"} ${shortYear(it.publicationDate)}`}
                    dirColor={dir === "cites" ? GOLD : TEAL}
                    title={it.title}
                    insight={it.insight}
                    onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
                    onHover={onHoverItem ? (on) => onHoverItem(on ? it.id : null) : undefined}
                    signals={signalsOf(it)}
                    // W1-A6: 행 본체 클릭(점화)과 별개로 그 논문 허브로 바로 가는 상시 액션.
                    action={
                      <a
                        // W2-1(?from=): 지도 상태(mode·h·venue 쿼리)째로 from에 실어 허브에서 그대로 복귀.
                        //   카드는 클라 상호작용 후에만 렌더 — window 접근 안전(SSR 불일치 없음).
                        href={withFrom(`/papers/${it.id}`, currentPathWithQuery("/graph"))}
                        title="논문 허브 열기"
                        style={{ fontSize: 11, color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap" }}
                      >
                        허브 ↗
                      </a>
                    }
                  />
                ))}
                {moreCount > 0 && (
                  <button
                    onClick={() => setShownCount((n) => n + 5)}
                    style={{ background: "none", border: "none", color: "var(--link)", fontSize: 11, cursor: "pointer", padding: "6px 0 0 42px" }}
                  >
                    {moreCount}개 더 ▼
                  </button>
                )}
              </div>
            )}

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
                        key={`${dir}:${it.id}`}
                        style={{ listStyle: "none", padding: "4px 0", borderTop: "1px solid rgba(30,37,64,0.45)", fontSize: 11, cursor: onSelectItem ? "pointer" : undefined }}
                        onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
                        onMouseEnter={onHoverItem ? () => onHoverItem(it.id) : undefined}
                        onMouseLeave={onHoverItem ? () => onHoverItem(null) : undefined}
                      >
                        <span style={{ color: dir === "cites" ? GOLD : TEAL, marginRight: 6 }}>{dir === "cites" ? "→" : "←"}</span>
                        <span style={{ color: "var(--muted)", ...clamp2 }}>{it.title}</span>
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
          </CardSection>
        </>
      )}

      {/* ── ⑤ 행동 줄: 허브 열기·위키·(스텁이면)+수집·내리기 ─────────────────── */}
      <CardSection>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {/* 허브 열기: 의도적 하드 네비게이션(<a>) — 그래프를 떠나 논문 허브로. Next <Link> 아님 */}
          <a href={withFrom(`/papers/${node.id}`, currentPathWithQuery("/graph"))} style={{ ...actionBtn, textDecoration: "none", color: "var(--link)" }}>허브 열기 →</a>
          {/* W1-A3: "위키 →" 제거 — /wiki 라우트 봉인(위키 동결). 08-04 후속으로 계보 응답의 wikiSlug 필드도 제거. */}
          {/* (구 계보만(G)·비교에 추가 버튼은 07-17d 기능 폐지와 함께 제거.) */}
          {node.isStub && onCollect && (
            <button onClick={onCollect} style={{ ...actionBtn, color: GOLD, borderColor: "#6a5a2a" }}>+수집</button>
          )}
          {/* 지도에서 내리기(F-1 §6.6) — active 실물만(부모가 onShelve 주입 여부로 게이트). 렌더만 제외·데이터 무영향. */}
          {!node.isStub && onShelve && (
            <button
              onClick={onShelve}
              title="지도에서 내리기 — 렌더만 제외(서재·허브·렌즈·DB 무영향. 통계는 지도 도넛 분야 비율에서만 빠진다). 복원은 좌하단 '지도 밖' 도크·서재 행에서."
              style={{ ...actionBtn, color: "var(--muted)" }}
            >
              지도에서 내리기
            </button>
          )}
        </div>
      </CardSection>
    </CardShell>
  );
}
