/**
 * 화면 공용 표시 헬퍼 — 순수 함수만(DB·fetch 무의존). terms.ts·format-time.ts와 같은 층.
 *
 * S-Task C3(경계 위반 수리): 소비자가 전부 화면(§2 실측 — 화면→ingest 표시 헬퍼 import가
 * 계층 위반 2건 중 하나)이라 ingest에서 **이동**해 왔다(재수출·복제 아님 — 원본 제거):
 *   · venueLabel        ← src/ingest/venues.ts (소비: library·home·papers/[id] — ingest 자체 사용 0)
 *   · parseLeaderboard  ← src/ingest/cwc.ts    (소비: papers/[id] 허브 벤치 블록 — ingest 자체 사용 0)
 * 반대로 BenchEval 타입·toBenchEval은 수확(harvest-cwc·cwcEvalsByPaper)이 자체 사용하므로
 * ingest에 남는다 — papers.benchEvals 컬럼 형상(C의 수출 경계)이고 화면은 type-only import.
 */
import { cmpStr } from "@/lib/cmp";
import { fmtYmd } from "@/app/format-time";
import { CAPTURE_SURFACE_LABEL, type CaptureSurface } from "@/capture/vocab";
import type { EntryVia } from "@/db/schema";

/** 들어온 길(papers.entry_via — 0068)의 쉬운 말 — 메타 줄 `2026년 9월 20일 PDF로 서재에 들임`. 처음 목록(seed)과 모르는 길은 길을 말하지 않는다
 *  (옛 "시드(09-20)" — 내부 말 · 해 없는 날짜, 사용자 11-18). chat_capture는 대화(앱·Code·웹). */
const ENTRY_ROUTE: Record<Exclude<EntryVia, "chat_capture">, string | null> = {
  seed: null,
  dock_pdf: "PDF로",
  dock_arxiv: "arXiv 번호로",
  gap_collect: "인용 빈틈에서",
  recommend: "추천에서", // 2026-10-21 추천 스펙 §4
};

/**
 * 들임 줄(2026-10-19 입장 배지 → 2026-11-18 쉬운 말 — 기관 스펙 §17.1): 논문 페이지 메타 줄의 "이 논문이 언제 어떤 길로 서재에 들어왔나" 한 마디.
 * `2026년 9월 20일 서재에 들임` · `2026년 10월 19일 앱 대화에서 서재에 들임`(출처는 원장 최신 행의 surface, 없으면 "대화에서").
 * 날짜는 전 갈래 `created_at`의 로컬 날짜(서재에 들어온 날 — 포착 재시도로 늦게 들어온 논문은 재시도 날).
 * 순수 — 페이지가 원장 행을 읽어 넘긴다(chat_capture일 때만 읽는다).
 */
export function entryLine(
  paper: { entryVia: EntryVia | null; createdAt: Date },
  latestCapture: { surface: CaptureSurface | null } | null,
  tz?: string,
): string {
  const [y, m, d] = fmtYmd(paper.createdAt, tz).split("-").map(Number);
  const day = `${y}년 ${m}월 ${d}일`;
  if (paper.entryVia === "chat_capture") {
    const surface = latestCapture?.surface ?? null;
    return `${day} ${surface ? `${CAPTURE_SURFACE_LABEL[surface]} ` : ""}대화에서 서재에 들임`;
  }
  const route = paper.entryVia === null ? null : ENTRY_ROUTE[paper.entryVia];
  return route ? `${day} ${route} 서재에 들임` : `${day} 서재에 들임`;
}

/** 표시 라벨(§9) — 정본 우선("NeurIPS 2025 · oral"), 정본 없으면 원문 venue 문자열 폴백(시드 강등).
 * 연도는 venueYear(게재 인스턴스 — conferences 채널만 확정)가 있을 때만 표기.
 * arXiv 연도 폴백은 07-18 리뷰로 제거 — ICLR 논문이 전년 가을 arXiv에 올라 "ICLR 2024"(실존하는
 * 다른 회차)로 오표기되던 경로. 틀릴 수 있는 연도보다 무연도가 안전(출판월은 메타 줄이 이미 표기). */
export function venueLabel(v: {
  shortName?: string | null;
  venueYear?: number | null;
  venueNote?: string | null;
  fallbackVenue?: string | null;
}): string | null {
  if (v.shortName) {
    let s = v.shortName + (v.venueYear ? ` ${v.venueYear}` : "");
    if (v.venueNote) s += ` · ${v.venueNote}`;
    return s;
  }
  return v.fallbackVenue ?? null;
}

/**
 * 메타 해소 경로 배지(2026-09-20 폴백 사슬) — S2 **밖** 경로로 붙은 서지만 한 줄로 밝힌다.
 *
 * 사용자 결정: S2가 모르는 논문도 사람 개입 없이 ready로 들어온다(확인 카드·버튼 없음). 대신
 * "이 서지가 어디서 왔나"를 화면이 조용히 말한다 — arxiv_api는 계량·venue가 없는 이유의 설명이고,
 * pdf_only는 제목조차 첫 페이지 추정이라는 경고다. S2 경로 3종(arxiv_id·title_match·manual)과
 * null은 평시라 배지가 없다(군더더기를 늘리지 않는다).
 *
 * 문구·톤의 단일 원천: 논문 페이지 헤더(app/papers/[id]/page.tsx)와 서재 행(app/library/page.tsx)이
 * 둘 다 이 함수를 부른다. tone은 journey/card-style chip()의 어휘와 같다(muted=정보·gold=주의).
 */
export function metaSourceBadge(
  metaSource: string | null,
): { label: string; tone: "muted" | "gold" } | null {
  // 2026-11-18(기관 스펙 §17.1 규칙 3) — 출처 이름은 줄여 쓰지 않는다(옛 "S2 미색인").
  if (metaSource === "arxiv_api") return { label: "서지는 arXiv에서(Semantic Scholar에 없음)", tone: "muted" };
  if (metaSource === "pdf_only") return { label: "서지 미확인(Semantic Scholar·arXiv에 없음)", tone: "gold" };
  return null;
}

/**
 * 주 태스크 근거 배지(2026-09-20 자동 분류) — "이 배치를 누가 정했나"를 칩 옆 한 마디로 밝힌다.
 *
 * 사용자 결정: 주 태스크는 사람에게 묻지 않고 자동으로 정한다(CWC 첫 태스크 → 노트 연결 제안의
 * 첫 태스크). 묻지 않는 대신 **근거를 감추지 않는다** — 자동으로 정해진 배치라는 사실이 보여야
 * 사람이 그 자리에서 바꿀지 말지 판단한다(바꾸기·빼기는 primary-task-control).
 *
 * manual이 null인 이유: 사람이 직접 고른 배치는 설명이 필요 없다(metaSourceBadge가 S2 경로 3종에
 * 배지를 안 다는 것과 같은 규율 — 평시에 군더더기를 늘리지 않는다).
 *
 * 받는 어휘는 **paper_tasks.source 3종**(cwc·manual·note_auto)이다 — 개념·벤치마크 링크의 "note"는
 * 이 배지의 소비처(태스크 칩)에 오지 않으므로 가지를 두지 않는다(리뷰 1 #9: 못 닿는 분기는
 * "언젠가 쓸지도"가 아니라 거짓 계약이다). 어휘가 늘면 그때 문구를 정한다.
 */
export function primarySourceBadge(source: string | null): { label: string } | null {
  // 2026-11-18 — 칩 옆이 아니라 `태스크 고치기` 접힘 안에서 쉬운 말로(기관 스펙 §17.1 규칙 3: 옛 "CWC" · "자동 · 노트 근거").
  if (source === "cwc") return { label: "Papers with Code에서 가져옴" };
  if (source === "note_auto") return { label: "정리 노트를 보고 자동으로 고름" };
  return null;
}

// (cwc.ts num과 동형의 사소한 강제 변환 — 표시 파싱 전용 로컬.)
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** leaderboard_ranks 원문 jsonb → 표시용 행(07-17). 실측 구조: {best_rank, best_metric, dataset_name}.
 * rank 없는 항목은 생략, rank 오름차순 정렬. 허브 벤치 블록이 "어떤 데이터셋에서 몇 위"를 전량 표시. */
export type LeaderboardRow = { dataset: string | null; rank: number; metric: string | null };
export function parseLeaderboard(raw: unknown): LeaderboardRow[] {
  if (!Array.isArray(raw)) return [];
  const out: LeaderboardRow[] = [];
  for (const r of raw as unknown[]) {
    const o = r as Record<string, unknown> | null;
    const rank = num(o?.best_rank);
    if (rank == null) continue;
    out.push({ dataset: typeof o?.dataset_name === "string" ? o.dataset_name : null, rank, metric: typeof o?.best_metric === "string" ? o.best_metric : null });
  }
  out.sort((a, b) => a.rank - b.rank || cmpStr(a.dataset ?? "", b.dataset ?? ""));
  return out;
}

/** 서재 밖 논문의 외부 링크 — arXiv(원문) 우선, 없으면 S2, 둘 다 없으면 null. 빈틈 표 제목 링크(감사 B5 A107 — 옛 /gaps, 지금 /recommend 원천별 보기).
 *  우선순위는 cited-by-tab·author-labels snapPaperUrl과 같다. */
export function externalPaperUrl(ids: { arxivId: string | null; s2Id: string | null }): string | null {
  if (ids.arxivId) return `https://arxiv.org/abs/${ids.arxivId}`;
  if (ids.s2Id) return `https://www.semanticscholar.org/paper/${ids.s2Id}`;
  return null;
}
