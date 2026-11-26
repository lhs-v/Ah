"use client";

// 계보 카드(07-20 재작성 — CardShell 조립):
//   ① 정체(왼쪽 색 스트립=Area · 제목 2줄 클램프 · 메타 = 저자·연도·출처·기관·인용 +n/주 + Task 칩).
//   ② 계량(피인용·영향력·서재 연결 3열 + 자원 줄: 레포★·★ +n/주·HF 모델/데이터셋).
//   ③ 관계 — Cites(→금·이 논문이 인용)와 Cited by(←청록·이 논문을 인용)를 하나의 목록으로 통합.
//      행 = [방향+연도][제목 2줄 클램프][신호 3칩]. Highly Influential·Methods·Mentions N.
//      더보기 = 초기 5개, "N개 더" 클릭 시 점진 확장.
//   ④ 명목(nominal) 인용 — 별도 접이식(기본 접힘). ⑤ 주목 교차. ⑥ 행동 줄.
//   행 클릭 = 그 논문으로 점화(onSelectItem) · 호버 = 지도 스포트라이트(onHoverItem).

import { useEffect, useState } from "react";
import { CardShell, CardHead, CardSection, CardRow, SigChip, MetaChip, CARD, clamp2 } from "./card-shell";
import { SAT_COLOR, SAT_SHAPE, type SatShape } from "./satellite-encoding";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import { ACTION } from "@/app/terms";
import { isStrongMention, mentionSuffix } from "@/citations/tier";
import { yearStr } from "@/lib/year";
import { FS, FS_BADGE, GAP, RADIUS, TOUCH_TARGET } from "@/app/home/home-scale";
import { KIND_GLYPH, KIND_NAME } from "@/journal/glyphs";
import { journalHref, type LensSession } from "@/graph/journal-lens";
import { BIBLIO_ONLY, CARD_UPLOAD_LINK, NO_PDF_REASON_TEXT, PDF_UPLOAD_HINT, type NoPdfReason } from "@/papers/no-pdf";
import type { PaperCardIdentity, PaperTeaser } from "@/papers/card-identity";
import { NAME_LINK } from "@/app/position-parts";
import { LeadText, type LeadMode } from "./lead-text";

/** 요약 칸 머리 — 출처를 낱말로(노트 요약 · S2 TL;DR · 초록). 지도 UX 스펙 §12. */
const TEASER_HEAD: Record<PaperTeaser["source"], string> = { note: "요약 · 정리 노트", tldr: "요약 · Semantic Scholar TL;DR", abstract: "요약 · 초록" };

/** 시트 half의 관계 목록 상한(지도 UX §3.3 "half: 관계 목록 상위 5") — 더보기 없음. */
export const SHEET_HALF_RELATIONS = 5;
/** 관계 목록에서 보이는 수 — peek 0(관계 절 없음) · half 상위 SHEET_HALF_RELATIONS 고정 · full·side는 점진 확장(shownCount). */
export function shownRelationCount(total: number, stage: "peek" | "half" | "full", shownCount: number): number {
  return Math.min(total, stage === "peek" ? 0 : stage === "half" ? SHEET_HALF_RELATIONS : shownCount);
}

/** 찾기 맥락 줄(지도 보기 구조 2026-11-18 §4.3) — 찾기(검색 · 기관·저자 · 출처 거르기 · 앵커만)가 켜진 채 별을 고르면 카드 맨 위 한 줄.
 *  lead = 이 별에서 그 찾기가 무엇인가("이 별의 OpenAI 저자 · Alec Radford 외 2명") · count = 찾은 별 중 몇 번째 · ‹ › = 찾은 별 사이(발표 시기 순).
 *  hidden = 찾은 별 밖으로 이어진 인용선(지도에서 숨김) 수의 말과 `모두 보기`. 말은 src/graph/find-context.ts. */
export type CardContext = {
  lead: string | null; count: string; onPrev: () => void; onNext: () => void;
  hidden: { text: string; shown: boolean; onToggle: () => void } | null;
};

/** 입장 줄(일지 2묶음) 재료 —이 별이 선 관측 세션과 그 별을 다시 본 세션 수. 부모(graph3-client)가 관측 일지 렌즈에서 계산해 넣는다.
 *  일지 밖 노드(스텁·일지에 없는 논문)는 null → 줄 없음. */
export type CardEntry = { sessionId: string; kind: LensSession["kind"]; label: string; day: string; revisits: number };

type Item = {
  id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null;
  tier: "load" | "nominal" | null; grade: number;
  influential: boolean; methodology: boolean; mentionCount: number; sections: string[];
  /** 왜 이어졌나(별빛 띠 §10) — 본문 인용 문장(서재 PDF 파싱). 계보 응답이 싣는다. */
  evidence?: { sentence: string; section: string } | null;
};

/** 본문 인용 문장이 나온 절 — 문장 앞 짧은 표지. */
const EVIDENCE_SECTION_LABEL: Record<string, string> = { method: "방법 절", experiment: "실험 절", related: "관련 연구 절", intro: "서론", other: "본문" };
type Lineage = { ancestors: Item[]; descendants: Item[]; selfDate: string | null; crossCount: number };

/** L2 카드 확장 데이터 — 부모(graph3-client)가 G2Node에서 계산해 주입. 카드는 표시만(자체 fetch 금지). */
export type CardExtra = {
  officialRepoStars: number | null; // 공식 레포 스타(없으면 null)
  repoKey: string | null;       // 대표 레포 "owner/name"(스타순 1위) — 자원 줄 링크
  starVelocity: number | null;     // 공식 레포 스타/주 — 지도 위성 꼬리와 같은 원천(G2Node.starVelocity)
  citationVelocity: number | null; // 인용/주 — 지도 별 혜성과 같은 원천(G2Node.citationVelocity)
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
    <div title={title} style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: FS[0], padding: "2px 0" }}>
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
// (구 역할색 3번째 COMET — 🔥 트렌딩 스타/시간 표기 — 는 혜성 2묶음에서 걷었다: 속도는 이제 둘이고(인용 = 별 혜성 · 스타 = 위성 꼬리)
//   카드는 메타 줄 "인용 +n/주"·자원 줄 "★ +n/주" 글자로 말한다.)

/** 주당 속도 표기 — 10 이상은 정수, 그 아래는 소수 한 자리(뒤 0은 버림: "3"·"0.4"). */
function perWeek(v: number): string {
  return v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
}

/** 연도 2자리 표기(’15). 없으면 —. 방향 셀 협소 → 통일 리스팅에서 2자리로. */
function shortYear(date: string | null): string {
  const y = yearStr(date);
  return y ? `’${y.slice(2)}` : "—";
}

/** 신호 판정(대사층 신호와 1:1 — tier.ts isStrongMention 한 벌, audit A32).
 *  라벨 = 공식 용어(07-17d): S2 "Highly Influential"·intent 분류명 "Methods"·서지 관용 "Mentions N(·Methods§/·Exp§)". */
function signalsOf(it: Item) {
  const strongMention = isStrongMention(it.sections, it.mentionCount);
  const sec = mentionSuffix(it.sections);
  return (
    <>
      <SigChip on={it.influential}>Highly Influential</SigChip>
      <SigChip on={it.methodology}>Methods</SigChip>
      <SigChip on={strongMention}>Mentions {it.mentionCount}{sec}</SigChip>
    </>
  );
}

/** 정체 두 줄(지도 UX 스펙 §12) — 저자(셋 이하면 모두 · 넘으면 앞 2명 … 끝 저자 · 저자 N명) · 기관(display.ts 한 줄 전부). 이름 = 저자·기관 페이지 링크
 *  (같은 링크 모양 NAME_LINK). */
export function PaperIdentityLines({ identity, from }: { identity: PaperCardIdentity; from: string }) {
  return (
    <>
      {identity.authors.length > 0 && (
        <div data-card-authors="">
          {identity.authors.map((a, i) => (
            <span key={a.slug}>{i > 0 ? " · " : ""}<a href={withFrom(`/authors/${a.slug}`, from)} style={NAME_LINK}>{a.name}</a></span>
          ))}
          {identity.lastAuthor && (
            <span>
              {" … "}<a href={withFrom(`/authors/${identity.lastAuthor.slug}`, from)} style={NAME_LINK}>{identity.lastAuthor.name}</a>
              <span style={{ whiteSpace: "nowrap" }}>{` · 저자 ${identity.authorCount}명`}</span>
            </span>
          )}
        </div>
      )}
      {identity.institutions.length > 0 && (
        <div data-card-institutions="">
          {identity.institutions.map((o, i) => (
            <span key={`${o.slug ?? ""}${o.name}`}>{i > 0 ? " · " : ""}{o.slug ? <a href={withFrom(`/institutions/${o.slug}`, from)} style={NAME_LINK}>{o.name}</a> : o.name}</span>
          ))}
        </div>
      )}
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
  entry,
  onPickSession,
  variant = "side",
  sheetStage = "full",
  sheetFocus = null,
  onCenterItem,
  onCenterSelf,
  activeId = null,
  stripMode = false,
  context = null,
  fitLine = null,
  venueLine = null,
  noPdf = null,
  leadMode = "first",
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
  /** 입장 줄(일지 2묶음) — 들어온 때·세션. 없으면 줄 없음. */
  entry?: CardEntry | null;
  /** [이 세션 짚기] → 그 질문을 지도에 고정(부모가 pinSession — 별자리·기록 줄). */
  onPickSession?: (sessionId: string) => void;
  /** 폴드(지도 UX §3.3): "sheet"면 아래 시트 안에서 단계별로 — 기본 "side"(데스크톱 오른쪽 카드, 지금 그대로). */
  variant?: "side" | "sheet";
  /** 시트 단계 — peek: 제목·메타·들어온 때 + 논문 열기 · half: + 자원 줄·관계 상위 5 · full: 카드 전부. side는 늘 full. */
  sheetStage?: "peek" | "half" | "full";
  /** 위성 탭(§3.4)으로 열린 시트 — peek에서 들어온 때 줄 대신 자원 줄(레포·HF 링크). */
  sheetFocus?: "resources" | null;
  /** 시트 관계 항목 끝 `→` 버튼 → 지도 센터 이동(항목 탭 = 점화 = onHoverItem의 터치판). 두 번 탭 대신(§7.1 R5). */
  onCenterItem?: (id: string) => void;
  /** 시트 머리 `이 별로 →` —이 별로 센터 + Z2 줌. 없으면 버튼 없음(데스크톱·venue). */
  onCenterSelf?: () => void;
  /** 별빛 띠(§10)에서 지금 읽는 관계 — 그 행을 밝히고 보이게 한다. */
  activeId?: string | null;
  /** 별빛 띠가 켜져 있다 — 관계 머리를 띠와 같은 방향(왼쪽 과거 · 오른쪽 미래)으로 적는다. */
  stripMode?: boolean;
  /** 찾기 맥락 줄 — 찾기가 켜져 있을 때만(없으면 줄 없음). */
  context?: CardContext | null;
  /** 앵커 맞춤 한 줄("두 앵커 사이: Agents · Agent Memory") — 군집 탭에서 옮겨 온 정보(§4.4). 없으면 줄 없음. */
  fitLine?: string | null;
  /** 가스 별 한 줄(출처 은하수 v8.8 — "아직 게재 전 — 출처 못 정함(2026-11-15 자동 확인) · 다음 재확인 2027-02-13쯤"). 출처 배치의 가스 별만, 없으면 줄 없음. */
  venueLine?: string | null;
  /** 서지만 있는 별(2026-11-25 — 본문 PDF가 없는 논문, G2Node.noPdf)이면 그 까닭 — 한 줄 `서지만 있는 논문 · 까닭 · PDF 올리기 →`(계보·출처 모두). 없으면 줄 없음. */
  noPdf?: NoPdfReason | null;
  /** 요약 칸 시안(지도 UX 스펙 §12 — `?card=first|full|fold`, 기본 first = 첫 문장 + 더 보기). */
  leadMode?: LeadMode;
}) {
  const sheet = variant === "sheet";
  const stage = sheet ? sheetStage : "full";
  const peek = sheet && stage === "peek";
  // 시트 관계 항목 탭(§3.3): 그 별 점화(호버 점화의 터치판 — 다음 탭까지 남는다). 센터 이동은 항목 끝 `→`.
  const onRowTap = (id: string) => { onHoverItem?.(id); };
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [error, setError] = useState(false);
  const [nominalOpen, setNominalOpen] = useState(false); // 명목 섹션 — 기본 접힘(사용자 07-17 분리)
  const [shownCount, setShownCount] = useState(5);        // 통합 관계 목록 표시 개수(더보기 A — 점진 확장)
  const [reloadKey, setReloadKey] = useState(0);          // [다시 불러오기] — 같은 노드 재조회(audit A30)
  // 정체(지도 UX 스펙 §12) — 요약 · 저자 · 기관. 계보와 같은 때 한 번 받는다(지도 전체 응답은 늘리지 않는다). 받기 전·실패면 옛 한 줄(1저자 외 N명 · 대표 기관).
  const [identity, setIdentity] = useState<PaperCardIdentity | null>(null);

  useEffect(() => {
    if (!node) return;
    setError(false);
    setLineage(null);
    setNominalOpen(false);
    setShownCount(5);
    setIdentity(null);
    let cancelled = false;
    // 비-200(404 {error} 등)은 "빈 계보"가 아니라 오류다(audit A30).
    apiCall<Lineage>(`/api/papers/${node.id}/lineage`, "GET").then((r) => {
      if (cancelled) return;
      if (r.ok) setLineage(r.data);
      else setError(true);
    });
    // 정체는 덧붙이는 칸 — 실패해도 카드는 옛 한 줄로 선다(오류 표시 없음).
    apiCall<PaperCardIdentity>(`/api/papers/${node.id}/identity`, "GET").then((r) => {
      if (!cancelled && r.ok) setIdentity(r.data);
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
  // 시트 half(§3.3)는 관계 상위 5 고정(더보기 없음) — full·side는 지금 그대로 점진 확장.
  const shownRelations = relations.slice(0, shownRelationCount(relations.length, stage, shownCount));
  // 띠에서 읽는 관계가 잘린 뒤쪽에 있으면 그 행을 덧붙인다(읽는 행은 늘 카드에 보인다).
  if (activeId && stage !== "peek" && !shownRelations.some((r) => r.it.id === activeId)) {
    const r = relations.find((x) => x.it.id === activeId);
    if (r) shownRelations.push(r);
  }
  const moreCount = relations.length - shownRelations.length;
  // 왜 이어졌나 — 데스크톱 카드는 모든 행, 시트는 읽는 행만(자리가 좁다).
  const noteOf = (it: Item) => {
    if (!it.evidence || (sheet && it.id !== activeId)) return undefined;
    return <><span style={{ color: "var(--text)" }}>{EVIDENCE_SECTION_LABEL[it.evidence.section] ?? "본문"}</span> “{it.evidence.sentence}”</>;
  };

  const actionBtn: React.CSSProperties = {
    background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
    fontSize: FS[0], padding: "3px 8px", cursor: "pointer", whiteSpace: "nowrap",
  };
  const metricCol: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 1 };
  const metricLabel: React.CSSProperties = { fontSize: FS_BADGE, color: "var(--muted)" };

  // 메타 줄 = 저자·연도·출처·기관(Area는 왼쪽 색 스트립이 대신 — 07-20 메타에서 제거).
  //   + 인용 속도(혜성 2묶음 — 지도 별 혜성과 같은 원천)가 양수면 "인용 +n/주".
  const citeRate = extra?.citationVelocity != null && extra.citationVelocity > 0 ? `인용 +${perWeek(extra.citationVelocity)}/주` : null;
  const metaText = [extra?.authorsLabel, extra?.year, extra?.venueDisplay, extra?.org, citeRate].filter(Boolean).join(" · ");
  // 정체 세 줄(지도 UX 스펙 §12 — 논문 첫 쪽·학술 검색 결과의 관습: 제목 → 저자 → 소속 → 출처·해, 그다음 요약). 정체를 받으면 저자·기관이 제 줄로
  //   나서고(이름 = 저자·기관 페이지 링크) 메타 줄에는 해·출처·인용 속도만 남는다(같은 사실을 두 줄에 쓰지 않는다). 받기 전엔 옛 한 줄 그대로.
  //   폴드 peek(세 줄 고정 — §3.3)은 늘 옛 한 줄.
  const fromHere = currentPathWithQuery("/graph");
  const named = !peek && identity != null;
  const shortMeta = [extra?.year, extra?.venueDisplay, citeRate].filter(Boolean).join(" · ");
  const identityLines = named ? <PaperIdentityLines identity={identity} from={fromHere} /> : null;

  // 자원 줄(07-17e "위성에 의미 있는 정보를") = 지도 위성 점의 범례를 겸한다(모양 1:1 — G-1).
  //   A안 통일(07-20): 항목당 한 줄 [아이콘][이름 flex·말줄임][값 오른쪽 고정]. 개수·id 길이가
  //   달라도 세로로 쌓여 정렬 일관 — 긴 링크는 남는 폭에서 말줄임(전체는 title 툴팁). ResourceRow 단일 규칙.
  //   한 벌을 계량 절(side·full)·시트 half 자원 절·위성 탭 peek(§3.4)이 같이 쓴다.
  const resourceRows = extra && (extra.officialRepoStars != null || extra.hasModel || extra.hasDataset) ? (
    <>
      {extra.officialRepoStars != null && (
        <ResourceRow
          shape={SAT_SHAPE.repo}
          name={extra.repoKey ?? "공식 코드"}
          href={extra.repoKey ? `https://github.com/${extra.repoKey}` : undefined}
          title={`GitHub 레포(지도 채운 원 위성)${extra.repoKey ? ` — ${extra.repoKey}` : ""}`}
          value={
            <>
              <span style={{ color: GOLD }}>★{extra.officialRepoStars >= 1000 ? `${(extra.officialRepoStars / 1000).toFixed(1)}k` : extra.officialRepoStars}</span>
              {extra.starVelocity != null && extra.starVelocity > 0 && (
                <span
                  title="공식 레포가 얻는 스타 속도(GitHub 관측 이력 — 지도 위성 꼬리와 같은 원천)"
                  style={{ marginLeft: 5, opacity: 0.75 }}
                >
                  ★ +{perWeek(extra.starVelocity)}/주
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
    </>
  ) : null;

  // 시트 peek의 `논문 열기 →`(§3.3) — 들어온 때 줄 끝(없으면 혼자 한 줄). 행동 줄의 같은 링크와 같은 목적지.
  //   그 앞에 `이 별로 →`(센터 + Z2) — 시트 머리 줄이라 peek·half·full 모두에 보인다.
  const openLink = (
    <span style={{ marginLeft: "auto", flex: "0 0 auto", display: "inline-flex", alignItems: "baseline", gap: GAP.inner, whiteSpace: "nowrap" }}>
      {onCenterSelf && (
        <button
          type="button"
          onClick={onCenterSelf}
          title="지도에서 이 별로 — 가운데로 옮기고 확대"
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: FS[0], color: "var(--link)", touchAction: "manipulation" }}
        >
          이 별로 →
        </button>
      )}
      <a
        href={withFrom(`/papers/${node.id}`, currentPathWithQuery("/graph"))}
        style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}
      >
        {ACTION.openPaper}
      </a>
    </span>
  );
  // 위성 탭(§3.4)으로 연 peek — 들어온 때 줄 대신 자원 줄.
  const peekResources = sheet && stage === "peek" && sheetFocus === "resources";

  // ‹ › 단추 — 보이는 크기는 글 줄 높이(peek 세 줄 안에 제목이 남게), 폴드 시트는 누르는 자리만 위아래로 TOUCH_TARGET까지 넓힌다
  //   (안쪽 여백 + 같은 크기의 바깥 음수 여백 — 오간 사람 카드의 작은 글 링크와 같은 수).
  const stepPad = sheet ? (TOUCH_TARGET - 24) / 2 : 0;
  const stepBtn: React.CSSProperties = {
    flex: "0 0 auto", minWidth: sheet ? 36 : 26, height: 24 + stepPad * 2, padding: `${stepPad}px 0`, margin: `-${stepPad}px 0`,
    border: "none", background: "transparent", cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center",
  };
  const stepFace: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", justifyContent: "center", width: "100%", height: 24, borderRadius: RADIUS,
    border: "1px solid var(--border)", color: "var(--text)", fontSize: FS[0], lineHeight: 1,
  };
  return (
    <CardShell stripHue={hue} onClose={onClose} variant={variant}>
      {/* ── ⓪ 찾기 맥락 줄(§4.3): 찾기가 켜져 있으면 맨 위 — 이 별이 그 찾기에서 무엇인가 + 몇 번째 + ‹ ›. 카드 종류는 바뀌지 않는다(별은 언제나 논문). ── */}
      {context && (
        <div role="group" aria-label="찾은 별 사이 옮기기" data-find-context="" style={{
          display: "flex", alignItems: "center", gap: GAP.inner / 2, marginBottom: peek ? GAP.inner / 2 : GAP.inner, paddingRight: 24, // 오른쪽 위 × 자리
          fontSize: FS_BADGE, lineHeight: 1.45, color: "var(--text)",
        }}>
          {/* 폴드 peek은 세 줄(제목·메타·들어온 때)이 정해져 있다 — 앞말은 half부터, 이 줄은 한 줄로 자른다. */}
          <span style={{ flex: "1 1 auto", minWidth: 0, ...(peek ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : {}) }}>
            {context.lead && !peek && <><span>{context.lead}</span><span style={{ color: CARD.muted }}> · </span></>}
            <span style={{ color: context.lead && !peek ? CARD.muted : "var(--text)" }}>{context.count}</span>
          </span>
          <button type="button" aria-label="찾은 별 중 이전 별" title="이전 별(발표 시기 순)" onClick={context.onPrev} style={stepBtn}><span style={stepFace}>‹</span></button>
          <button type="button" aria-label="찾은 별 중 다음 별" title="다음 별(발표 시기 순)" onClick={context.onNext} style={stepBtn}><span style={stepFace}>›</span></button>
        </div>
      )}
      {context?.hidden && !peek && (
        <div style={{ marginTop: -GAP.inner / 2, marginBottom: GAP.inner, fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.45 }}>
          {context.hidden.text} ·{" "}
          <button type="button" onClick={context.hidden.onToggle} style={{ background: "none", border: "none", padding: 0, color: "var(--link)", fontSize: FS_BADGE, cursor: "pointer", minHeight: sheet ? TOUCH_TARGET : undefined }}>
            {context.hidden.shown ? "다시 숨기기" : "모두 보기"}
          </button>
        </div>
      )}
      {/* ── ① 정체 ─────────────────────────────────────────────────────────── */}
      <CardHead
        title={node.title}
        meta={named ? (
          <>
            {identityLines}
            {(shortMeta || extra?.taskLabel) && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                {shortMeta && <span>{shortMeta}</span>}
                {extra?.taskLabel && <MetaChip>{extra.taskLabel}</MetaChip>}
              </span>
            )}
          </>
        ) : (metaText || extra?.taskLabel) ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {metaText && <span>{metaText}</span>}
            {extra?.taskLabel && <MetaChip>{extra.taskLabel}</MetaChip>}
          </span>
        ) : undefined}
      />
      {/* 요약(지도 UX 스펙 §12) — 정체 바로 아래: 누가·어디서·언제 다음에 무엇을(학술 검색 결과의 TLDR 자리). 폴드 peek에는 없다(세 줄 고정). */}
      {!peek && identity?.teaser && <LeadText head={TEASER_HEAD[identity.teaser.source]} text={identity.teaser.text} mode={leadMode} touch={sheet} />}
      {/* 앵커 맞춤 한 줄(§4.4 — 군집 탭에서 옮겨 옴): 두 앵커 사이에 걸친 별 · 어느 앵커에도 들지 않은 별의 가장 가까운 앵커. 말로 쓴다(수 대신).
          폴드 peek(세 줄 고정)에서는 half부터. */}
      {fitLine && !peek && (
        <div data-anchor-fit="" style={{ marginTop: GAP.inner / 2, fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.45 }}>{fitLine}</div>
      )}
      {/* 가스 별 한 줄(v8.8): 이 별이 왜 가스에 있나 — 출처 없음 · 출처 못 정함 · 아직 찾아보지 않음 + 확인한 날 + 다음 재확인. 폴드 peek은 half부터(fitLine과 같다). */}
      {venueLine && !peek && (
        <div data-venue-gas="" style={{ marginTop: GAP.inner / 2, fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.45 }}>{venueLine}</div>
      )}
      {/* 서지만 있는 별(2026-11-25): 본문이 없다는 것과 까닭을 말로 — 지도의 속이 빈 옅은 별이 무엇인지. `PDF 올리기 →`는 논문 페이지(올리는 칸이 거기 있다).
          폴드 peek(세 줄 고정)은 half부터(위 두 줄과 같다 — peek에서는 별 모양이 말한다). */}
      {noPdf && !peek && (
        <div data-no-pdf="" style={{ marginTop: GAP.inner / 2, fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.45 }}>
          <span style={{ color: "var(--text)" }}>{BIBLIO_ONLY}</span> · {NO_PDF_REASON_TEXT[noPdf]} ·{" "}
          <a
            href={withFrom(`/papers/${node.id}`, currentPathWithQuery("/graph"))} title={PDF_UPLOAD_HINT}
            style={{ color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap" }}
          >
            {CARD_UPLOAD_LINK}
          </a>
        </div>
      )}
      {/* 입장 줄(일지 2묶음): 이 별이 언제·어떤 질문으로 들어왔나 — 라벨은 일지 두루마리의 그 행, [이 세션 짚기]는 그 질문 고정(별자리). */}
      {/* 위성 탭 peek(§3.4): 들어온 때 줄 대신 자원 줄(레포·HF 링크) + 논문 열기. */}
      {peekResources && (
        <div style={{ marginTop: GAP.inner / 2 }}>
          {resourceRows}
          <div style={{ display: "flex" }}>{openLink}</div>
        </div>
      )}
      {/* 시트인데 들어온 때 줄이 없으면(일지 밖 별) 논문 열기만 한 줄. */}
      {sheet && !peekResources && !entry && (
        <div style={{ display: "flex", marginTop: GAP.inner / 2 }}>{openLink}</div>
      )}
      {entry && !peekResources && (
        // 폴드 실측(821폭 peek 넘침): peek에선 한 줄 고정 — 들어온 때 글자는 남는 폭에서 말줄임, 끝에 `이 별로 →`·`논문 열기 →` 둘만.
        //   `이 세션 짚기`는 half 이상에서만(side는 늘 full이라 그대로).
        <div style={{
          display: "flex", alignItems: "baseline", flexWrap: peek ? "nowrap" : "wrap", gap: GAP.inner, marginTop: GAP.inner / 2,
          fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.5, overflow: peek ? "hidden" : undefined,
        }}>
          <span style={peek ? { flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : undefined}>
            들어온 때 {entry.day} · <span title={KIND_NAME[entry.kind]}>{KIND_GLYPH[entry.kind]}</span>{" "}
            <a
              href={journalHref(entry.sessionId, currentPathWithQuery("/graph"))}
              title="관측 일지에서 이 세션 행 열기"
              style={{ color: "var(--link)", textDecoration: "none" }}
            >
              {entry.label}
            </a>
            {entry.revisits > 0 && <span title="다른 질문(세션)이 이 별을 다시 본 수"> · 다시 본 {entry.revisits}</span>}
          </span>
          {onPickSession && !peek && (
            <button
              onClick={() => onPickSession(entry.sessionId)}
              title="이 질문(세션)을 지도에 고정한다 — 그 별들이 들어온 순서대로 별자리로 이어진다(별은 숨기지 않는다)"
              style={{
                background: "none", border: "1px solid var(--border)", borderRadius: RADIUS, color: "var(--link)",
                fontSize: FS_BADGE, padding: `0 ${GAP.inner / 2}px`, cursor: "pointer", whiteSpace: "nowrap",
              }}
            >
              이 세션 짚기
            </button>
          )}
          {sheet && openLink}
        </div>
      )}

      {/* ── ② 계량: 피인용·영향력·서재 연결 3열 + 자원 줄 ───────────────────── */}
      {extra && !node.isStub && stage === "full" && (
        <CardSection label="계량">
          <div style={{ display: "flex", gap: 16, alignItems: "baseline", flexWrap: "wrap" }}>
            <div style={metricCol}>
              <div style={metricLabel}>피인용</div>
              <div style={{ fontSize: FS[0] }}>
                {extra.citationCount != null ? extra.citationCount.toLocaleString() : "—"}
              </div>
            </div>
            <div style={metricCol}>
              {/* G-3 용어 브리지: 이 수치가 아래 신호 칩 "Highly Influential"과 같은 S2 개념임을 잇는다 */}
              <div style={metricLabel} title="S2 Highly Influential Citations — 신호 칩의 Highly Influential과 같은 개념">영향력(HI)</div>
              <div style={{ fontSize: FS[0], color: GOLD }}>
                {extra.influentialCitationCount != null && extra.influentialCitationCount > 0 ? extra.influentialCitationCount.toLocaleString() : "—"}
              </div>
            </div>
            <div style={metricCol}>
              <div style={metricLabel}>서재 연결</div>
              <div style={{ fontSize: FS[0] }}>{extra.degree}</div>
            </div>
          </div>

          {/* 자원 줄(07-17e "위성에 의미 있는 정보를") = 지도 위성 점의 범례를 겸한다(모양 1:1 — G-1).
              A안 통일(07-20): 항목당 한 줄 [아이콘][이름 flex·말줄임][값 오른쪽 고정]. 개수·id 길이가
              달라도 세로로 쌓여 정렬 일관 — 긴 링크는 남는 폭에서 말줄임(전체는 title 툴팁). ResourceRow 단일 규칙. */}
          {resourceRows && <div style={{ marginTop: 8 }}>{resourceRows}</div>}
        </CardSection>
      )}
      {/* 시트 half(§3.3): 계량 3열 없이 자원 줄만 — 같은 resourceRows. */}
      {stage === "half" && resourceRows && !node.isStub && (
        <CardSection label="자원">{resourceRows}</CardSection>
      )}

      {/* ── ③ 관계 — Cites(→금)·Cited by(←청록) 통합 한 섹션. 신호 3칩·2줄 클램프·점진 확장. ── (시트 peek엔 없음) */}
      {stage === "peek" ? null : error ? (
        <CardSection label="관계">
          <p style={{ opacity: 0.6, color: "var(--err)", fontSize: FS[0], margin: 0 }}>
            관계를 불러오지 못했습니다.{" "}
            <button onClick={() => setReloadKey((k) => k + 1)} style={actionBtn}>다시 불러오기</button>
          </p>
        </CardSection>
      ) : !lineage ? (
        <CardSection label="관계"><p style={{ opacity: 0.5, fontSize: FS[0], margin: 0 }}>불러오는 중…</p></CardSection>
      ) : (
        <>
          <CardSection
            label="관계"
            aside={stripMode ? (
              <span style={{ display: "inline-flex", gap: 8 }} title="별빛 띠와 같은 방향 — 왼쪽 금색이 이 논문이 인용한 쪽, 오른쪽 청록이 이 논문을 인용한 쪽">
                <span style={{ color: GOLD }}>과거 쪽 {loadAnc.length}편</span>
                <span style={{ color: TEAL }}>미래 쪽 {loadDesc.length}편</span>
              </span>
            ) : (
              <span style={{ display: "inline-flex", gap: 8 }}>
                <span style={{ color: GOLD }}>→ Cites {loadAnc.length}</span>
                <span style={{ color: TEAL }}>← Cited by {loadDesc.length}</span>
              </span>
            )}
          >
            {relations.length === 0 ? (
              <div style={{ color: "var(--muted)", fontSize: FS_BADGE, opacity: 0.6, padding: "4px 0" }}>서재 안에 연결된 논문 없음</div>
            ) : (
              <div>
                {shownRelations.map(({ it, dir }) => (
                  <CardRow
                    key={`${dir}:${it.id}`}
                    dir={`${dir === "cites" ? "→" : "←"} ${shortYear(it.publicationDate)}`}
                    dirColor={dir === "cites" ? GOLD : TEAL}
                    title={it.title}
                    insight={it.insight}
                    active={activeId === it.id}
                    note={noteOf(it)}
                    // 시트(§3.3): 탭 = 그 별 점화(호버의 터치판) · 항목 끝 `→` = 센터 이동(두 번 탭 대신).
                    //   호버 이벤트는 쓰지 않는다(터치 호환 mouseenter 오발 방지).
                    onClick={sheet ? () => onRowTap(it.id) : onSelectItem ? () => onSelectItem(it.id) : undefined}
                    onHover={sheet ? undefined : onHoverItem ? (on) => onHoverItem(on ? it.id : null) : undefined}
                    signals={signalsOf(it)}
                    // W1-A6: 행 본체 클릭(점화)과 별개로 그 논문 허브로 바로 가는 상시 액션.
                    action={
                      <span style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner / 2 }}>
                        <a
                          // W2-1(?from=): 지도 상태(mode·h·venue 쿼리)째로 from에 실어 허브에서 그대로 복귀.
                          //   카드는 클라 상호작용 후에만 렌더 — window 접근 안전(SSR 불일치 없음).
                          href={withFrom(`/papers/${it.id}`, currentPathWithQuery("/graph"))}
                          title="논문 열기"
                          style={{ fontSize: FS_BADGE, color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap" }}
                        >
                          {ACTION.openPaper}
                        </a>
                        {sheet && onCenterItem && (
                          <button
                            type="button"
                            onClick={() => onCenterItem(it.id)}
                            aria-label="지도에서 이 별로 옮기기"
                            title="지도에서 이 별로 옮기기"
                            style={{
                              background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--link)", fontSize: FS[0],
                              minWidth: TOUCH_TARGET, minHeight: TOUCH_TARGET, touchAction: "manipulation",
                            }}
                          >
                            →
                          </button>
                        )}
                      </span>
                    }
                  />
                ))}
                {moreCount > 0 && stage === "full" && (
                  <button
                    onClick={() => setShownCount((n) => n + 5)}
                    style={{ background: "none", border: "none", color: "var(--link)", fontSize: FS_BADGE, cursor: "pointer", padding: "6px 0 0 42px" }}
                  >
                    {moreCount}개 더 ▼
                  </button>
                )}
              </div>
            )}

            {/* ── ④ 명목(nominal) — 계승·의례적 인용. 하중과 분리(기본 접힘, 사용자 07-17). ── */}
            {nominal.length > 0 && stage === "full" && (
              <div style={{ marginTop: 12 }}>
                <button
                  onClick={() => setNominalOpen((v) => !v)}
                  title="명목 인용 — 실질 신호(영향력·방법론·본문 멘션) 없이 계보 표기로 남은 인용(예: 삼각형 빗변)"
                  style={{ background: "none", border: "none", color: "var(--muted)", fontSize: FS_BADGE, cursor: "pointer", padding: 0 }}
                >
                  {nominalOpen ? "▾" : "▸"} 명목 인용 {nominal.length} <span style={{ opacity: 0.6 }}>— 실질 신호 없음</span>
                </button>
                {nominalOpen && (
                  <ul style={{ padding: 0, margin: "4px 0 0", opacity: 0.75 }}>
                    {nominal.map(({ it, dir }) => (
                      <li
                        key={`${dir}:${it.id}`}
                        style={{ listStyle: "none", padding: "4px 0", borderTop: "1px solid rgba(30,37,64,0.45)", fontSize: FS_BADGE, cursor: onSelectItem ? "pointer" : undefined }}
                        onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
                        onMouseEnter={onHoverItem ? () => onHoverItem(it.id) : undefined}
                        onMouseLeave={onHoverItem ? () => onHoverItem(null) : undefined}
                      >
                        <span style={{ color: dir === "cites" ? GOLD : TEAL, marginRight: 6 }}>{dir === "cites" ? "→" : "←"}</span>
                        <span style={{ color: "var(--muted)", ...clamp2 }}>{it.title}</span>
                        <span style={{ color: "var(--muted)", opacity: 0.6, marginLeft: 6 }}>{yearStr(it.publicationDate) ?? ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {lineage.crossCount > 0 && stage === "full" && (
              <div style={{ fontSize: FS[0], marginTop: 10, color: TEAL }} title="내 밑줄이 세상의 피인용 문장과 근접한 수(E-4 §5)">
                ✦ 주목 교차 {lineage.crossCount}
              </div>
            )}
          </CardSection>
        </>
      )}

      {/* ── ⑤ 행동 줄: 허브 열기·위키·(스텁이면)+수집·내리기 ─────────────────── (시트는 full에서만 — peek·half는 위 논문 열기) */}
      {stage === "full" && <CardSection>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {/* 허브 열기: 의도적 하드 네비게이션(<a>) — 그래프를 떠나 논문 허브로. Next <Link> 아님 */}
          <a href={withFrom(`/papers/${node.id}`, currentPathWithQuery("/graph"))} style={{ ...actionBtn, textDecoration: "none", color: "var(--link)" }}>{ACTION.openPaper}</a>
          {/* W1-A3: "위키 →" 제거 — /wiki 라우트 봉인(위키 동결). 08-04 후속으로 계보 응답의 wikiSlug 필드도 제거. */}
          {/* (구 계보만(G)·비교에 추가 버튼은 07-17d 기능 폐지와 함께 제거.) */}
          {node.isStub && onCollect && (
            <button onClick={onCollect} style={{ ...actionBtn, color: GOLD, borderColor: "#6a5a2a" }}>+수집</button>
          )}
          {/* 지도에서 내리기(F-1 §6.6) — active 실물만(부모가 onShelve 주입 여부로 게이트). 렌더만 제외·데이터 무영향. */}
          {!node.isStub && onShelve && (
            <button
              onClick={onShelve}
              title="지도에서 내리기 — 렌더만 제외(서재·허브·렌즈·DB 무영향. 통계는 지도 도넛 앵커 비율에서만 빠진다). 복원은 좌하단 '지도 밖' 도크·서재 행에서."
              style={{ ...actionBtn, color: "var(--muted)" }}
            >
              지도에서 내리기
            </button>
          )}
        </div>
      </CardSection>}
    </CardShell>
  );
}
