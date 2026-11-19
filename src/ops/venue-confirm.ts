/** 출처(venue) 확정 덱 — 운영 상태 탭에서 "카드 하나씩" 애매한 venue를 확정(07-20, 인용 확인 패턴 차용).
 *
 * 배경: 정본 미연결(venueId=null)이나 원문 venue 문자열이 유의미한 논문이 "확정 후보"다(isVenueCandidate).
 *  지금까지는 논문 상세(허브)의 "정본 연결" 버튼으로 하나씩 들어가야 했다 → 인용 확인(reconcile)처럼
 *  운영 탭에서 카드 덱으로 소진한다. 확정 액션은 기존 /api/venues/assign(assignVenueByUser) 재사용.
 *
 * 파편화 없음: 지도(query2)는 papers.venueId를 매 렌더 직독 → 확정 즉시 자동 반영. 이 모듈은 후보를
 *  뽑고 자동 매칭을 제안할 뿐, 파생 사본을 만들지 않는다. 순수부(제안 매칭)는 테스트 가능.
 * 2026-10-04 인박스: 덱 화면(/venues/confirm)과 그 GET API는 인박스 출처 확정 흐름(src/inbox/load-venue.ts — 이 로더를 그대로
 *  쓴다)으로 옮겨 지웠다. 소비처 = 인박스 로더 · 인박스 수(loadVenueGap).
 */
import { cmpStr } from "@/lib/cmp";
import { and, eq, isNull, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, venues, type VenueCheck } from "@/db/schema";
import { venueSlug, type VenueKind } from "@/ingest/venues";
import {
  isYearlessVenueTarget, loadVenueJobOn, venueAwaitingUser, venueLlmTurn, venueRecheckNote, type VenueCheckState, type VenueGapSection,
} from "@/ops/venue-awaiting";

/** venue 수동 확정 후보 여부(§9): 정본 미연결 + 원문 문자열이 유의미(arXiv/저장소류 아님). 순수.
 *  2026-10-04 인박스: status-data에서 이리로 옮겼다 — 술어와 그것을 쓰는 집합(loadVenueGap)이 한 모듈에 있어야
 *  인박스 수(src/inbox/counts.ts)가 status-data를 거치지 않고 덱과 같은 함수를 쓴다(순환 import 없음). */
export function isVenueCandidate(venueId: string | null, venue: string | null): boolean {
  if (venueId != null) return false; // 이미 정본 연결됨
  const v = (venue ?? "").trim().toLowerCase();
  if (v === "") return false; // 미게재(문자열 없음) — 후보 아님
  if (v.startsWith("arxiv") || v.includes("arxiv.org")) return false; // 프리프린트 저장소는 게재처 아님
  return true;
}

/** 확정 카드 1건 — 논문 + 원문 venue 문자열 + 자동 매칭 제안(기존 venue 후보). */
export type VenueConfirmItem = {
  paperId: string;
  title: string | null;
  venueText: string; // 원문 채널이 준 게재처 문자열(미게재 섹션은 빈 문자열 또는 "arXiv")
  pubYear: number | null; // 발표 연도(publicationDate 연) — 게재 연도(venueYear) 입력의 힌트일 뿐, 확정값 아님.
  suggestions: VenueSuggestion[]; // 기존 venue 중 원문과 근접한 후보(신뢰 내림 — 미게재 섹션은 항상 [])
  /** LLM 출처 확인(verify.venue — 인박스 스펙 §7)이 남긴 기록(없으면 null) — 카드의 사유 한 줄·선택 목록의 "LLM 확인" 표시 재료. */
  llm: VenueLlmRecord | null;
  /** 실린 해 없는 논문(yearless — 2026-11-19)이면 이미 이어진 출처와 그 원천·비고(카드가 그 출처를 미리 골라 둔 채 실린 해만 받는다 ·
   *  되돌리기가 그 상태로 돌아간다 — unassign restore). 미연결 후보·출처가 없는 논문은 null. 선택 칸(옛 테스트 고정값 호환). */
  linked?: VenueLinked | null;
};

/** 이어진 출처(yearless 행) — 약칭·정식 이름·slug·종류와 그 출처를 쓴 원천·비고. */
export type VenueLinked = {
  venueId: string; shortName: string; fullName: string; slug: string; kind: VenueKind; source: string | null; note: string | null;
};

/** 카드에 싣는 LLM 기록(직렬화 가능 — at은 ISO 문자열). attempts = 답 없이 끝난 시도 수.
 *  recheckNote = 출처가 없는 논문의 재확인 한 마디(venue-awaiting venueRecheckNote — 중단 사유 또는 다음 재확인 날짜). 카드가 client라
 *  로더가 문자열로 실어 내린다. 미연결 후보·LLM 지정 카드는 null. yearOnly = LLM이 출처는 그대로 두고 실린 해만 채운 지정(venue_check.yearOnly —
 *  LLM 지정 목록 카드가 "실린 해를 채움"으로 읽는다). 선택 칸(옛 고정값 호환 — 없음 = false). */
export type VenueLlmRecord = {
  verdict: VenueCheck["verdict"] | null; reason: string | null; url: string | null; at: string | null;
  overruled: boolean; attempts: number; recheckNote: string | null; yearOnly?: boolean;
};

function llmRecordOf(r: VenueCheckState, section: VenueGapSection, now: Date): VenueLlmRecord | null {
  const c = r.venueCheck;
  if (c == null && r.venueVerifyAttempts === 0) return null;
  // 실린 해 물음 카드는 그 출처에 대한 답만 싣는다 — 다른 갈래의 옛 답(출처 없음 등)은 이 물음의 기록이 아니다. 되돌림·시도 수는 그대로.
  const a = section !== "yearless" || c?.yearFor === r.venueId ? c : null;
  return {
    verdict: a?.verdict ?? null, reason: a?.reason ?? null, url: a?.url ?? null,
    at: a && r.venueCheckedAt ? r.venueCheckedAt.toISOString() : null,
    overruled: c?.overruled === true, attempts: r.venueVerifyAttempts,
    recheckNote: section === "unpublished" ? venueRecheckNote(r, now) : null,
  };
}
/** 확정 덱 = 성격 다른 두 섹션(07-20 사용자 — reconcile 신원/성격 분리와 동형) + 전체 venue 목록(드롭다운).
 *  unlinked = 게재처 문자열은 있는데 정본 미연결(자동 제안 있음) · unpublished = arXiv-only(제안 없음·수기만).
 *  allVenues = 정본 전량(제안에 없는 기존 출처를 드롭다운에서 고르게 — 중복 생성 방지, 허브 VenueConnect와 동등). */
export type VenueConfirmDeck = {
  unlinked: VenueConfirmItem[];
  unpublished: VenueConfirmItem[];
  allVenues: { venueId: string; shortName: string }[];
};

/** arXiv-only(미게재) 정본 확정 대상 여부: 정본 미연결 + venue 문자열이 없거나 arxiv/저장소류.
 *  isVenueCandidate의 정확한 여집합(정본 미연결 논문 중 유의미 문자열이 아닌 것) — 사용자가 "사실 이건
 *  어디 실렸다"를 수기로 넣도록 확정 덱 하단 섹션에 노출. 순수·isVenueCandidate와 상호배타. */
export function isUnpublishedVenueTarget(venueId: string | null, venue: string | null): boolean {
  if (venueId != null) return false; // 이미 정본 연결됨
  return !isVenueCandidate(venueId, venue); // 미연결인데 유의미 문자열 아님 = arXiv-only/빈 문자열
}
/** 기존 venue 후보 제안(자동 매칭) — 사용자가 원클릭 확정하도록. */
export type VenueSuggestion = {
  venueId: string;
  shortName: string;
  slug: string;
  match: "exact" | "prefix" | "token"; // slug 완전일치 / 접두 / 토큰 포함(신뢰 순)
};

/** 원문 venue 문자열 정규화 토큰 집합 — 자동 매칭용. venueSlug와 같은 정규화(단일 원천)로 만든 뒤
 *  공백/구두점 기준으로도 토큰을 낸다("Proc. of NeurIPS 2020" → {procofneurips2020, proc, neurips, 2020}). */
export function venueMatchTokens(raw: string): { norm: string; tokens: Set<string> } {
  const norm = venueSlug(raw); // 소문자·영숫자만(연결). "NeurIPS" → "neurips"
  const tokens = new Set<string>();
  for (const t of raw.toLowerCase().split(/[^a-z0-9]+/)) {
    const tk = t.trim();
    if (tk.length >= 3 && !/^(the|of|on|in|and|for|proc|proceedings|conference|conf|journal|annual|international|intl)$/.test(tk)) {
      tokens.add(tk);
    }
  }
  return { norm, tokens };
}

/** 원문 문자열 → 기존 venue 후보 제안(신뢰 순, 최대 maxN). 순수·결정적.
 *  exact: 정규화 slug 완전 일치. prefix: 한쪽이 다른 쪽 접두(NeurIPS ↔ NeurIPSWorkshop류).
 *  token: 유의미 토큰 공유(원문 약칭↔slug, 또는 원문 정식명↔기존 fullName 토큰 과반 공유 — 정식명 게재처 대응). */
export function suggestVenues(
  raw: string,
  existing: { venueId: string; shortName: string; slug: string; fullName?: string | null }[],
  maxN = 4,
): VenueSuggestion[] {
  const { norm, tokens } = venueMatchTokens(raw);
  if (!norm) return [];
  const out: VenueSuggestion[] = [];
  for (const v of existing) {
    const s = v.slug;
    if (!s) continue;
    let match: VenueSuggestion["match"] | null = null;
    if (s === norm) match = "exact";
    else if (s.length >= 3 && norm.length >= 3 && (s.startsWith(norm) || norm.startsWith(s))) match = "prefix";
    else if (tokens.has(s) || [...tokens].some((t) => t.length >= 4 && s.includes(t))) match = "token";
    else {
      // 정식명 대응(예: 원문 "Advances in Neural Information Processing Systems 35" ↔ 기존 fullName
      //   "Neural Information Processing Systems"): 기존 fullName 유의미 토큰이 원문 토큰에 과반+(≥2) 들면 token.
      const fnToks = v.fullName ? [...venueMatchTokens(v.fullName).tokens] : [];
      if (fnToks.length >= 2) {
        const hit = fnToks.filter((t) => tokens.has(t)).length;
        if (hit >= 2 && hit / fnToks.length >= 0.5) match = "token";
      }
    }
    if (match) out.push({ venueId: v.venueId, shortName: v.shortName, slug: s, match });
  }
  // 신뢰 순(exact>prefix>token), 동률은 slug 사전순(결정적).
  const rank = { exact: 0, prefix: 1, token: 2 } as const;
  out.sort((a, b) => rank[a.match] - rank[b.match] || cmpStr(a.slug, b.slug));
  return out.slice(0, maxN);
}

export type VenueGapRow = VenueCheckState & {
  id: string; title: string | null; venue: string | null; publicationDate: string | null; createdAt: Date;
  /** 이어진 출처 — yearless 행만(나머지 null). */
  linked: VenueLinked | null;
};

export type VenueGap = {
  /** 출처 미연결 후보 전부(게재처 문자열 유의미 — isVenueCandidate). */
  unlinked: VenueGapRow[];
  /** 출처가 없는 논문(arXiv-only/빈 문자열 — isUnpublishedVenueTarget). 선택 목록(H6). */
  unpublished: VenueGapRow[];
  /** 출처는 있는데 실린 해가 없는 논문(isYearlessVenueTarget — 2026-11-19). */
  yearless: VenueGapRow[];
  /** verify.venue 잡이 켜져 있는가(loadVenueJobOn). */
  jobOn: boolean;
  /** 사람 차례 = (unlinked ∧ venueAwaitingUser(잡 켜짐)) + (yearless ∧ venueAwaitingUser(잡 켜짐, "yearless")) — 인박스 출처 흐름의 대기
   *  수·카드. yearless 행은 linked가 있다(카드가 갈래를 그것으로 안다). */
  awaitingUser: VenueGapRow[];
  /** 기계 차례 = venueLlmTurn — ① unlinked ② unpublished 첫 확인(안 본 논문) ③ yearless ④ unpublished 재확인(잡 켜짐과 무관 — 검증기 선별
   *  재료, 결정론 순서). 새로 든 논문(①·②)이 밀린 실린 해 물음 뒤에 서지 않고, 실린 해 물음이 90일 재확인보다 먼저다. */
  llmTurn: { section: VenueGapSection; row: VenueGapRow }[];
};

/** 기계 차례 순서 — 안 본 것 먼저 → 오래전에 본 것 → 수집 순(created_at) → id. 결정론(검증기 select 계약). */
function llmOrder(a: VenueGapRow, b: VenueGapRow): number {
  const at = (r: VenueGapRow) => (r.venueCheckedAt == null ? -1 : r.venueCheckedAt.getTime());
  return at(a) - at(b) || a.createdAt.getTime() - b.createdAt.getTime() || cmpStr(a.id, b.id);
}

/** 출처 확인 세 갈래의 **한 벌 정의** — 덱(loadVenueConfirmDeck)과 인박스 venue 흐름 수(loadInboxCounts =
 *  awaitingUser 길이)·검증기 선별(llmTurn)·/status "출처 검증 대기"가 이 함수 하나를 쓴다(2026-10-04 인박스 스펙 §2·§7 — 전엔 상태
 *  탭 수만 mapStatus 필터가 없어 덱과 갈렸다).
 *  unlinked = 정본 미연결 ∧ 게재처 문자열 유의미(isVenueCandidate) · unpublished = 정본 미연결 ∧ arXiv-only/빈 문자열(isUnpublishedVenueTarget) ·
 *  yearless = 출처는 있는데 실린 해가 없는 논문(isYearlessVenueTarget — 2026-11-19). 셋은 상호배타. 지도에 실제 뜨는 논문만(mapStatus=active —
 *  지도 venuePos와 동일 필터). 누구 차례인지는 src/ops/venue-awaiting.ts 술어 한 벌. unlinked·unpublished·yearless·awaitingUser는 정렬 없음(덱이 정렬한다).
 *  한 방(정본 미연결 ∨ 실린 해 없음 · active — 출처 행 왼쪽 조인)에 + 켜짐 job_policy 1행. */
export async function loadVenueGap(db: Db, now: Date = new Date()): Promise<VenueGap> {
  const [raw, jobOn] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        venue: papers.venue,
        publicationDate: papers.publicationDate,
        createdAt: papers.createdAt,
        venueCheckedAt: papers.venueCheckedAt,
        venueCheck: papers.venueCheck,
        venueVerifyAttempts: papers.venueVerifyAttempts,
        venueId: papers.venueId,
        venueYear: papers.venueYear,
        venueSource: papers.venueSource,
        venueNote: papers.venueNote,
        vShort: venues.shortName,
        vFull: venues.fullName,
        vSlug: venues.slug,
        vKind: venues.kind,
      })
      .from(papers)
      .leftJoin(venues, eq(venues.id, papers.venueId))
      .where(and(eq(papers.mapStatus, "active"), or(isNull(papers.venueId), isNull(papers.venueYear)))),
    loadVenueJobOn(db),
  ]);
  const rows: (VenueGapRow & { venueYear: number | null; venueSource: string | null })[] = raw.map((r) => ({
    id: r.id, title: r.title, venue: r.venue, publicationDate: r.publicationDate, createdAt: r.createdAt,
    venueCheckedAt: r.venueCheckedAt, venueCheck: r.venueCheck, venueVerifyAttempts: r.venueVerifyAttempts,
    venueId: r.venueId, venueYear: r.venueYear, venueSource: r.venueSource,
    linked: r.venueId != null && r.vSlug != null
      ? { venueId: r.venueId, shortName: r.vShort ?? r.vSlug, fullName: r.vFull ?? r.vSlug, slug: r.vSlug, kind: (r.vKind ?? "other") as VenueKind, source: r.venueSource, note: r.venueNote }
      : null,
  }));
  const unlinked = rows.filter((r) => r.venueId == null && isVenueCandidate(null, r.venue));
  const unpublished = rows.filter((r) => r.venueId == null && isUnpublishedVenueTarget(null, r.venue));
  const yearless = rows.filter((r) => r.linked != null && isYearlessVenueTarget(r.venueId ?? null, r.venueYear, r.venueSource));
  const turn = (section: VenueGapSection, list: VenueGapRow[]) =>
    list.filter((r) => venueLlmTurn(section, r, now)).sort(llmOrder).map((row) => ({ section, row }));
  const unpublishedTurn = turn("unpublished", unpublished);
  return {
    unlinked,
    unpublished,
    yearless,
    jobOn,
    awaitingUser: [
      ...unlinked.filter((r) => venueAwaitingUser(r, jobOn)),
      ...yearless.filter((r) => venueAwaitingUser(r, jobOn, "yearless")),
    ],
    llmTurn: [
      ...turn("unlinked", unlinked),
      ...unpublishedTurn.filter((t) => t.row.venueCheckedAt == null), // 첫 확인 — 새로 든 논문
      ...turn("yearless", yearless),
      ...unpublishedTurn.filter((t) => t.row.venueCheckedAt != null), // 90일 재확인
    ],
  };
}

/** venue 확정 덱 로드(§9 운영탭, 07-20) — 정본 미연결 논문을 두 섹션으로(집합은 loadVenueGap 한 벌).
 *  unlinked → 사람 차례(gap.awaitingUser — LLM 출처 확인이 켜져 있으면 LLM이 끝내지 못한 것만)에 자동 매칭 제안 첨부.
 *  unpublished → 제안 없이 수기 확정("사실 이건 어디 실렸다"). 두 섹션 모두 LLM 기록(llm)을 싣는다.
 *  파생 사본 0 — 매 호출 직독. 정렬: 제목 사전순(결정적·안정 커서). */
export async function loadVenueConfirmDeck(db: Db, now: Date = new Date()): Promise<VenueConfirmDeck> {
  const gap = await loadVenueGap(db, now);
  const allVenuesRaw = await db.select({ venueId: venues.id, shortName: venues.shortName, slug: venues.slug, fullName: venues.fullName }).from(venues);
  const allVenues = allVenuesRaw
    .map((v) => ({ venueId: v.venueId, shortName: v.shortName }))
    .sort((a, b) => cmpStr(a.shortName, b.shortName)); // 드롭다운용 사전순
  if (gap.awaitingUser.length === 0 && gap.unpublished.length === 0) return { unlinked: [], unpublished: [], allVenues };
  const existing = allVenuesRaw.map((v) => ({ venueId: v.venueId, shortName: v.shortName, slug: v.slug, fullName: v.fullName }));
  // 발표 연도 힌트: publicationDate의 연(게재 연도 입력 프리필 아님 — 힌트/플레이스홀더). venueYear는 여기선 안 씀
  //   (정본 미연결이라 venueYear도 대개 null이고, 게재 연도는 사용자가 확정 시 직접 입력).
  const pubYearOf = (pubDate: string | null): number | null => {
    const m = (pubDate ?? "").match(/\b(19|20)\d{2}\b/);
    return m ? Number(m[0]) : null;
  };
  const byTitle = (a: { title: string | null }, b: { title: string | null }) => cmpStr(a.title ?? "", b.title ?? "");
  // 대기 섹션 = 사람 차례만(venue-awaiting venueAwaitingUser — 잡이 켜져 있으면 LLM이 끝내지 못한 것, 꺼져 있으면 미연결 후보 전부) +
  //   실린 해 없는 논문 중 LLM이 못 정한 것(linked — 카드가 그 출처를 미리 골라 둔 채 실린 해만 받는다 · 제안 없음: 원문 일치가 아니라 이어진 출처다).
  const unlinked = [...gap.awaitingUser].sort(byTitle).map((r): VenueConfirmItem => ({
    paperId: r.id,
    title: r.title,
    venueText: (r.venue ?? "").trim(),
    pubYear: pubYearOf(r.publicationDate),
    suggestions: r.linked ? [] : suggestVenues(r.venue ?? "", existing),
    llm: llmRecordOf(r, r.linked ? "yearless" : "unlinked", now),
    linked: r.linked,
  }));
  const unpublished = [...gap.unpublished].sort(byTitle).map((r): VenueConfirmItem => ({
    paperId: r.id,
    title: r.title,
    venueText: (r.venue ?? "").trim(), // 빈 문자열 또는 "arXiv"류
    pubYear: pubYearOf(r.publicationDate),
    suggestions: [] as VenueSuggestion[], // 원문이 게재처가 아니라 자동 매칭 불가 — 수기만
    llm: llmRecordOf(r, "unpublished", now),
    linked: null,
  }));
  return { unlinked, unpublished, allVenues };
}
