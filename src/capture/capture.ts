/**
 * 대화 포착 본체(2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §4) — MCP 도구 `capture_paper`가 부르는 **결정론** 경로.
 * "다뤘는가"의 판단은 호출 측(Claude)이 끝냈다(§1 "LLM은 회색지대만") — 여기는 식별·중복·생성·이유·원장만 한다.
 * 순서는 **로컬 먼저, S2는 마지막**이다(2026-10-23 2묶음 — 4일 220회 실측: 평균 2.7초·5초 넘는 호출 44회·최대 28초, 대부분 DOI·제목 갈래의
 * S2 조회였다 — 대화를 멈추는 시간만 썼다).
 *
 *   1 파싱   resolveRef(ref) — arXiv ID/URL(parseArxivInput) → DOI(10.…) → 제목, 순서대로 첫 갈래. 빈 ref는 곧 unresolved.
 *   2 로컬   findLocal — 갈래 값으로 서재부터 본다(S2 없음): arXiv = papers.arxiv_id · DOI = papers.doi(대소문자 무시) ·
 *            제목 = 정규화 제목(소문자·구두점·연속 공백 제거) 완전 일치 — ref 끝의 출처 꼬리("(저자, 연도)")는 뗀 것도 본다. 있으면 5로.
 *   3 기억   DOI·제목 갈래가 로컬에 없고, 같은 ref_raw(trim 후 완전 일치)가 최근 UNRESOLVED_MEMORY_DAYS(14일) 안에 미해결(paper_id null·
 *            되돌림 아님)로 원장에 있으면 **S2 없이** 그 ref의 지난 답(refS2Answer)을 쓴다: S2가 알아본 논문이었으면(s2_record — 0079 전의 옛 행)
 *            그 서지로 들이고(6), 몰랐으면 unresolved + knownUnresolved(원장 행은 남긴다 — linkUnresolvedCaptures가 나중에 제목으로 잇는다).
 *            단 S2가 **답하지 못해** 다시 묻기를 기다리는 ref(아래 "다시 묻기")는 못 찾은 것이 아니라 막지 않는다.
 *   4 식별   identify — 제목·DOI는 S2 레코드를 얻어 externalIds.ArXiv가 있으면 arXiv ID로 환원한다(arXiv 갈래는 운영 deps에 S2 조회가
 *            없다 — 테스트 deps만 s2_id 중복 재료를 준다). 그 결과로 findExisting(arxiv_id → s2_id → 정규화 제목)을 한 번 더 본다.
 *            제목 갈래의 S2 응답은 "가장 가까운 것"일 뿐이라 ref 제목과 대조한다(refMatchesTitle) — 못 넘으면 매칭이 없었던 것으로 친다:
 *            arXiv ID·s2_id를 쓰지 않고 제목은 ref로 남아 unresolved가 된다(파일 인입은 같은 매칭을 title_match로 사람에게 묻지만 포착에는
 *            그 확인이 없다 — 2026-11-07 실사례: 커서 논문 ref에 아르헨티나 내과 학회 초록집이 왔다).
 *   5 있음   exists. 단 **같은 대화 중복 창**: 같은 surface(없으면 null끼리)·되돌림 아님·captured_at이 now − CAPTURE_DEDUPE_MS(30분)
 *            이후인 원장 행이 그 논문에 있으면 새 행도 이유도 쓰지 않고 그 행을 돌려준다(duplicateOf — 같은 대화의 반복 호출이
 *            원장·why 문단을 불리지 않게). 되돌린 논문(원장에 undone_at)은 exists + previouslyUndone — 다시 살리지 않는다: 이유도
 *            보태지 않고, 새 원장 행은 **태어날 때부터 되돌려진** 행(undone_at = now) — 수집기(captured_from_chat)가 카드를 다시 띄우지 않게.
 *   6 생성   arXiv ID가 있으면 createExternalPaper(업로드 독의 arXiv 경로와 같은 입구 — 인입 체인·여정·정리 노트가 그대로 돈다).
 *            arXiv ID가 없는데 S2가 그 논문을 알아봤으면(대조를 넘은 레코드) **수집 입구** collectPaper(src/ingest/collect.ts — [+ 수집]과 같은 한 벌,
 *            입장 chat_capture/agent)로 들인다(2026-11-25 — 포착 스펙 §9 "arXiv에 없는 논문도 서재로"): 공개 PDF가 있으면 받아 보고, 없거나 받지 못하면
 *            **서지만 있는 논문**(src/papers/no-pdf.ts — 할 일이 아니다: 카드·대기 수 없음, 지도에 속이 빈 옅은 별). 응답 notOnArxiv(+ 공개 PDF가 아예
 *            없으면 bibliographyOnly — 그 자리에서 서지만 있는 논문). 원장 행에는 S2의 답도 남긴다(s2_checked_at·s2_record — 0078, 답의 기록).
 *            S2가 모르는 ref(답은 했는데 레코드 없음·제목 대조 기각)는 unresolved 카드다(사람이 arXiv ID를 찾을 수 있다). 그 답은 같은 ref(trim)의
 *            미해결 행 전부에 같은 값으로 쓴다(noteS2Answer) — 새 미해결 행은 그 ref의 지난 답을 물려받는다(refS2Answer: 기억 3이 S2를
 *            막았을 때·S2가 이번엔 답하지 못했을 때 — 지난 답이 알아본 논문이면 그 서지로 들인다).
 *   이유     why_note가 비면 채우고, 차 있으면 `\n\n[YYYY-MM-DD 대화] <why>`로 **이어 쓴다**(사용자 소유 칸 — 덮지 않는다).
 *   원장     중복 창(5)만 빼고 status와 무관하게 **항상 한 행**(다른 대화의 재포착 — 관심의 반복이 신호다, §7).
 *   ref 단위 ref가 서재 논문에 닿으면(5·6, 다시 묻기, 인박스 [포착 재시도]) 같은 ref(trim)의 미해결 행도 전부 그 논문에 잇는다(settleRef) —
 *            같은 ref가 풀린 행과 미해결 행으로 갈라져 인박스 카드가 남지 않게(DOI ref는 인입의 제목 잇기가 못 잇는다).
 *
 * S2가 던지면(망·스로틀 — 요청 층 재시도를 다 쓴 뒤) 식별 없이 진행한다 — 로컬은 이미 봤으므로 제목·DOI 갈래는 unresolved다. 대화 한가운데서
 * 도구가 실패하는 것보다 원장에 남는 편이 낫다. 그런데 던짐은 S2가 **답하지 못한** 것이지 "없다"는 답이 아니다(2026-11-08 — 운영 원장에서 429를
 * 맞은 포착 17건이 전부 미해결로 남아 있었다: 3의 기억이 14일 동안 다시 묻지 않았고 뒤에서 다시 묻는 곳도 없었다). 그래서
 *   다시 묻기  그 ref를 단위 실패 기억(job_unit_failures)의 s2 칸 `capture:<ref>`에 남기고(retryLater — 응답 문장이 알린다) s2 회차가 다시
 *            묻는다(recaptureTransient — 같은 S2 429 회로·간격·이력 줄 · 억제·포기는 다른 잡과 같은 cooldown.ts 규칙). 다시 물어 S2가 그 논문을
 *            알아보면 잇거나 들이고(arXiv ID → createExternalPaper · 없으면 collectPaper), 모른다고 답하면 그 답을 원장에 남기고(noteS2Answer) 기억을
 *            지운다. S2가 답하면 어디서 물었든(포착·다시 묻기·백필 src/capture/s2-backfill.ts) 기억을 지운다 — 같은 한 벌(settleS2Answer). 카드는 그대로
 *            선다(사람이 먼저 풀어도 된다).
 */
import { and, asc, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures, papers } from "@/db/schema";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { s2ArxivIdOf, s2ByDoi, s2MatchByTitle, type PaperMeta } from "@/ingest/semantic-scholar";
import { createExternalPaper } from "@/corpus/external-paper";
import { collectPaper } from "@/ingest/collect";
import type { NoPdfReason } from "@/papers/no-pdf";
import { normalizeWhyNote } from "@/corpus/why-note";
import { localDayKey } from "@/spotlight/kinds";
import {
  UNIT_FAILURE_GIVE_UP, bumpUnitFailure, failingUnits, isFailingUnit, noteUnitFailure, noteUnitSuccess, unitSkipIds,
} from "@/jobs/runners/cooldown";
import type { CaptureResolvedBy, CaptureS2Record, CaptureSurface } from "./vocab";
import { refKeyOf, sameRef } from "./ledger";
import { paperUrl } from "./urls";

/** 포착 로그 한 줄(웹 서버 로그 — 운영 ProjectHub logs/ah.log). 단위 실패 기억 쓰기·읽기 실패도 여기로 남긴다. */
const warn = (m: string): void => console.warn(`[capture] ${m}`);

export type ParsedRef = { kind: "arxiv" | "doi" | "title"; value: string };

/** arXiv가 발급하는 DOI(10.48550/arXiv.<id>) — DOI 모양이지만 곧 arXiv ID다. */
const ARXIV_DOI_RE = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5})(v\d+)?$/i;
/** DOI 접두(doi:·https://doi.org/·dx.doi.org) 뒤의 `10.<등록자>/<접미>`. 접미에 공백이 없어야 DOI다. */
const DOI_RE = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i;

/**
 * ref 한 줄 → 갈래(스펙 §4-1). 순서: arXiv ID/URL → DOI → 제목. 빈 문자열(공백뿐)은 null.
 * 제목은 공백을 하나로 접은 원문 — 대소문자·구두점은 그대로 둔다(S2 검색어이고, 중복 비교의 정규화는 findExisting이 한다).
 */
export function resolveRef(ref: string): ParsedRef | null {
  const raw = ref.trim();
  if (raw === "") return null;
  const arxiv = parseArxivInput(raw);
  if (arxiv !== null) return { kind: "arxiv", value: arxiv };
  const doi = DOI_RE.exec(raw);
  if (doi) {
    const value = doi[1].replace(/[.,;]+$/, ""); // 문장 끝 구두점이 붙어 온 DOI("… 10.1145/3292500.3330701.")
    const ax = ARXIV_DOI_RE.exec(value);
    return ax ? { kind: "arxiv", value: ax[1] } : { kind: "doi", value };
  }
  return { kind: "title", value: raw.replace(/\s+/g, " ") };
}

/** 중복 비교용 제목 정규화 — NFKC → 소문자 → 구두점을 공백으로 → 연속 공백 하나 → trim. "Self-Attention"과 "self attention"은 같다. */
export function normalizeTitle(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(/\p{P}/gu, " ").replace(/\s+/g, " ").trim();
}

/** 끝의 괄호 한 덩어리 — 괄호 안 괄호 한 겹("21(19)")까지, 뒤따르는 문장 부호 포함. */
const TAIL_PAREN_RE = /\(((?:[^()]|\([^()]*\))*)\)[\s.,;:]*$/;
/** 꼬리의 표지는 연도다 — 없으면 제목의 일부일 수 있다("(NUIT)"·"(Extended Abstract)"). 붙여 쓴 "ICML2019"·접미 "1994a"도 연도로 본다. */
const TAIL_YEAR_RE = /(?<!\d)(?:19|20)\d{2}(?!\d)/;
/** 꼬리 뒤에 붙어 온 URL(원장 실례 — "… (…, Q Labs 2026) https://qlabs.sh/research/dust"). */
const TAIL_URL_RE = /\s+https?:\/\/\S+$/i;

/**
 * ref 끝의 출처 꼬리를 뗀다 — "(Bishop, 1994)"·"(UIST 2016)"·"(Wang et al., J Otolaryngol Head Neck Surg 2021)"·"(Sensors 2021, 21(19), 6528)".
 * 원장의 미해결 제목 ref 61건 중 34건이 이 모양이다(2026-11-07). 가운데 괄호·연도 없는 괄호는 제목이라 남기고, 떼고 나서 남는 것이 없으면 원문이다.
 */
export function stripCitationTail(ref: string): string {
  const s = ref.normalize("NFKC").trim().replace(TAIL_URL_RE, "");
  const m = TAIL_PAREN_RE.exec(s);
  if (!m || !TAIL_YEAR_RE.test(m[1])) return s;
  return s.slice(0, m.index).trim() || s;
}

/** ref의 제목 비교 열쇠 — 꼬리를 뗀 정규화 제목과 원문의 정규화 제목(제목 자체가 연도 괄호로 끝나는 논문도 있다). 꼬리가 없으면 하나. */
export function refTitleKeys(ref: string): string[] {
  const full = normalizeTitle(ref);
  const bare = normalizeTitle(stripCitationTail(ref));
  return bare === full ? [full] : [bare, full];
}

/**
 * 제목 대조 문턱 — titleSimilarity가 이 값 이상이어야 같은 제목이다. 실측(2026-11-07, 운영 DB 읽기 전용):
 *   다른 논문  서재 288편의 41,328쌍 + 원장의 미해결 제목 ref 61건 × 서재 17,568쌍 — 최고 0.875(Qwen2.5 ↔ Qwen3 Technical Report).
 *   같은 논문  인쇄된 제목 ↔ S2 제목 284쌍(같은 논문임은 arXiv ID가 보증) — 270쌍 1.0 · 줄바꿈 하이픈이 남은 6쌍 0.980~0.987 · 나머지 8쌍은 0.864 이하.
 * 0.875와 0.980 사이의 어느 값이든 이 쌍들의 판정은 같다(같은 논문 276/284 통과 · 다른 논문 0/58,896 통과). 0.9는 그 틈에서 다른 논문 쪽 여유를 두면서
 * 40자 제목의 넉 자 차이까지 받는 값이다. 놓치는 8쌍은 부제·머리말이 한쪽에만 있거나(S2 제목이 "TransPose"뿐인 레코드) S2가 다른 제목으로 적은 경우 —
 * 사람에게 가는 안전한 쪽이라 받아들인다(인박스 카드에서 arXiv ID를 넣는다).
 * 지표: 토큰 Dice는 틈이 없고(다른 논문 0.909 > 표기 잡음 0.824), 문자 3-gram Dice는 좁다(0.909 < 0.945) — 편집 거리만 길이 차("Are … a Mirage?")에 엄하다.
 */
export const TITLE_MATCH_MIN = 0.9;

/** 편집 거리(Levenshtein) — 두 줄 DP. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 정규화된 두 제목의 유사도 — 1 − 편집 거리 / 긴 쪽 길이(0~1). 어느 쪽이든 비면 0. */
export function titleSimilarity(a: string, b: string): number {
  if (a === "" || b === "") return 0;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

const digitRuns = (normalized: string): string => (normalized.match(/\d+/g) ?? []).join(" ");

/**
 * ref와 S2 제목이 같은 제목인가 — 열쇠(refTitleKeys) 중 하나가 문턱을 넘고 **숫자까지 같아야** 한다. 숫자를 따로 보는 까닭: 버전만 다른 제목은 한두 글자 차이라
 * 문턱으로 못 가른다(DeepSeek-V2 ↔ V3 Technical Report 0.964 — 새 판을 S2가 아직 모르면 옛 판이 온다). 같은 논문 276쌍 중 숫자 때문에 떨어지는 쌍은 없다.
 */
export function refMatchesTitle(ref: string, title: string): boolean {
  const want = normalizeTitle(title);
  return refTitleKeys(ref).some((key) => digitRuns(key) === digitRuns(want) && titleSimilarity(key, want) >= TITLE_MATCH_MIN);
}

export type CaptureDeps = {
  /** arXiv 갈래의 S2 조회(s2_id 중복 재료) — 없으면 건너뛴다(ID만으로 충분히 생성된다). */
  s2ByArxivId?: (arxivId: string) => Promise<PaperMeta | null>;
  s2MatchByTitle: (title: string) => Promise<PaperMeta | null>;
  s2ByDoi: (doi: string) => Promise<PaperMeta | null>;
};

/** 운영 deps — 실 S2 호출(모듈 단일 레이트 게이트를 탄다). arXiv 갈래는 **S2를 부르지 않는다**(2026-10-19 실측: 앱에서 온 포착 10건이
 *  건당 15~28초 — S2 1초 게이트·429 재시도가 전부 이 조회였고, 결과는 생성에 쓰이지 않는다. 중복은 arxiv_id로 충분하고 제목·s2_id는
 *  인입 메타 단계가 채운다). 제목·DOI 갈래만 S2로 arXiv ID에 닿는다. */
export const DEFAULT_CAPTURE_DEPS: CaptureDeps = { s2MatchByTitle, s2ByDoi };

export type Identity = {
  arxivId: string | null; s2Id: string | null; title: string | null; resolvedBy: CaptureResolvedBy;
  /** S2가 답하지 못했다(던짐 — 429·5xx·망·회로 열림) — 그 사유. null이면 S2가 답했다(레코드든 "없음"이든). "없다"와 "모른다"를 가르는 칸(머리 주석 다시 묻기). */
  s2Error: string | null;
  /** S2가 이 ref로 알아본 논문(제목 갈래는 대조를 넘은 것만) — 없으면 null. arXiv ID가 없을 때 수집 입구로 들이는 서지이자 원장에 남는 S2의 답(머리 주석 6). */
  s2Record: CaptureS2Record | null;
};

/** S2 레코드 → 원장의 S2 서지(순수 — paper_captures.s2_record 꼴). 연도는 S2 year, 없으면 publicationDate 앞 넷. */
export function captureS2Record(meta: PaperMeta): CaptureS2Record {
  const fromDate = meta.publicationDate ? Number(meta.publicationDate.slice(0, 4)) : NaN;
  return {
    s2Id: meta.s2Id ?? "", title: meta.title, year: meta.year ?? (Number.isInteger(fromDate) ? fromDate : null),
    venue: meta.venue, doi: meta.doi, openPdfUrl: meta.openAccessPdfUrl,
  };
}

/**
 * 식별(스펙 §4-1) — 갈래별 S2 레코드로 arXiv ID·s2_id·제목을 모은다. S2가 던지면 그 갈래가 이미 아는 것만 남기고 사유를 s2Error에 싣는다(머리 주석).
 * resolvedBy는 **무엇으로 arXiv ID에 닿았나**다: arxiv(ref 자체) · doi · title. arXiv ID가 없으면 none(unresolved 후보 —
 * 로컬 중복으로 exists가 될 수는 있다). 제목 갈래는 S2 응답을 ref와 대조해 못 넘으면 버린다(머리 주석 4) — DOI·arXiv는 식별자라 대조하지 않는다.
 * 기각은 S2가 **답한** 것이라 s2Error가 아니다(못 찾은 ref다).
 */
export async function identify(parsed: ParsedRef, deps: CaptureDeps): Promise<Identity> {
  let s2Error: string | null = null;
  const safe = async (f: () => Promise<PaperMeta | null>): Promise<PaperMeta | null> => {
    try {
      return await f();
    } catch (e) {
      s2Error = e instanceof Error ? e.message : String(e);
      warn(`S2 조회 실패 — 식별 없이 진행: ${s2Error}`);
      return null;
    }
  };
  if (parsed.kind === "arxiv") {
    const lookup = deps.s2ByArxivId;
    const meta = lookup ? await safe(() => lookup(parsed.value)) : null;
    return {
      arxivId: parsed.value, s2Id: meta?.s2Id ?? null, title: meta?.title ?? null, resolvedBy: "arxiv", s2Error,
      s2Record: meta ? captureS2Record(meta) : null,
    };
  }
  // 제목 갈래는 출처 꼬리를 뗀 제목으로 묻는다(2026-11-24 — "(Amershi et al., CHI 2019)" 같은 꼬리를 붙인 채 물으면 S2 제목 맞추기가 못 찾아,
  // S2가 아는 논문 수십 편이 "S2도 모름" 카드로 남았다). 대조(refMatchesTitle)는 전처럼 꼬리를 뗀 열쇠와 원문 열쇠 둘 다 본다.
  let meta = parsed.kind === "doi"
    ? await safe(() => deps.s2ByDoi(parsed.value))
    : await safe(() => deps.s2MatchByTitle(stripCitationTail(parsed.value)));
  if (parsed.kind === "title" && meta && !refMatchesTitle(parsed.value, meta.title)) {
    console.warn(`[capture] S2 제목 매칭 기각 — ref "${parsed.value}" ↔ S2 "${meta.title}"`);
    meta = null;
  }
  return identityFromMeta(parsed, meta, s2Error);
}

/** S2 레코드(또는 없음) → 식별 결과(순수) — identify와 백필의 묶음 답(s2-backfill.ts)이 같은 한 벌을 쓴다. */
export function identityFromMeta(parsed: ParsedRef, meta: PaperMeta | null, s2Error: string | null = null): Identity {
  const arxivId = meta?.arxivId ? parseArxivInput(meta.arxivId) : null; // S2의 ArXiv 값도 같은 규칙으로 접는다(판본 접미 등)
  return {
    arxivId,
    s2Id: meta?.s2Id ?? null,
    // 제목 갈래는 S2가 못 찾아도(대조에서 기각해도) ref가 곧 제목이다(로컬 중복 재료 · 응답 title)
    title: meta?.title ?? (parsed.kind === "title" ? parsed.value : null),
    resolvedBy: arxivId === null ? "none" : parsed.kind,
    s2Error,
    s2Record: meta ? captureS2Record(meta) : null,
  };
}

/** 원장에 남은 S2 서지(지난 답 — s2_record) → 식별 결과(순수). S2를 다시 부르지 않고 그 답으로 들인다(머리 주석 3·다시 묻기). arXiv ID는 S2 매퍼와 같은
 *  규칙(s2ArxivIdOf — 공개 PDF가 arXiv 주소면 arXiv 논문)으로 서지에서 다시 읽는다(레코드에는 externalIds가 없다 — 남은 것은 공개 PDF 주소뿐). */
export function identityFromRecord(parsed: ParsedRef, record: CaptureS2Record): Identity {
  const arxivId = s2ArxivIdOf(null, record.openPdfUrl);
  return {
    arxivId, s2Id: record.s2Id || null, title: record.title, resolvedBy: arxivId === null ? "none" : parsed.kind, s2Error: null, s2Record: record,
  };
}

export type ExistingPaper = { id: string; title: string | null };

/**
 * 서재에 이미 있나(스펙 §4-2) — arxiv_id → s2_id → 정규화 제목 완전 일치, 앞 단계에서 찾으면 멈춘다. 같은 단계에 여럿이면
 * 먼저 들어온 논문(created_at, id 순 — 결정론). 제목 단계는 제목 있는 논문 전량을 읽어 JS로 정규화한다(서재 규모 수백~수천 편 —
 * SQL 정규식과 JS 정규화가 갈리는 위험보다 싸다).
 */
export async function findExisting(
  db: Db, key: { arxivId?: string | null; s2Id?: string | null; title?: string | null },
): Promise<ExistingPaper | null> {
  const cols = { id: papers.id, title: papers.title };
  const order = [asc(papers.createdAt), asc(papers.id)];
  if (key.arxivId) {
    const [hit] = await db.select(cols).from(papers).where(eq(papers.arxivId, key.arxivId)).orderBy(...order).limit(1);
    if (hit) return hit;
  }
  if (key.s2Id) {
    const [hit] = await db.select(cols).from(papers).where(eq(papers.s2Id, key.s2Id)).orderBy(...order).limit(1);
    if (hit) return hit;
  }
  const want = key.title ? normalizeTitle(key.title) : "";
  if (want !== "") {
    const rows = await db.select(cols).from(papers).where(isNotNull(papers.title)).orderBy(...order);
    const hit = rows.find((r) => r.title != null && normalizeTitle(r.title) === want);
    if (hit) return hit;
  }
  return null;
}

/** DOI로 서재를 본다(머리 주석 2) — papers.doi와 대소문자 무시 완전 일치(서재 DOI는 대소문자가 섞여 있다 — "10.48550/arXiv.…"). */
export async function findByDoi(db: Db, doi: string): Promise<ExistingPaper | null> {
  const want = doi.trim().toLowerCase();
  if (want === "") return null;
  const [hit] = await db.select({ id: papers.id, title: papers.title }).from(papers)
    .where(sql`lower(${papers.doi}) = ${want}`).orderBy(asc(papers.createdAt), asc(papers.id)).limit(1);
  return hit ?? null;
}

/** 로컬 먼저(머리 주석 2) — 갈래 값만으로 서재를 본다. S2를 부르지 않는다. */
export async function findLocal(db: Db, parsed: ParsedRef): Promise<ExistingPaper | null> {
  if (parsed.kind === "arxiv") return findExisting(db, { arxivId: parsed.value });
  if (parsed.kind === "doi") return findByDoi(db, parsed.value);
  const exact = await findExisting(db, { title: parsed.value });
  if (exact) return exact;
  const bare = stripCitationTail(parsed.value);
  return bare === parsed.value ? null : findExisting(db, { title: bare });
}

/** 같은 대화 중복 창(머리 주석 5) — 같은 대화에서 같은 논문을 다시 부르면 새 행을 쓰지 않는다. */
export const CAPTURE_DEDUPE_MS = 30 * 60_000;
/** 못 찾은 ref 기억(머리 주석 3) — 이 날 수 안에 같은 ref_raw가 미해결이었으면 S2에 다시 묻지 않는다. */
export const UNRESOLVED_MEMORY_DAYS = 14;

/** 다시 묻기(머리 주석)의 자리 — 단위 실패 기억 표의 s2 칸. 다시 묻는 일은 s2 회차(S2 계량)가 한다: 같은 S2 429 회로·간격·이력 줄을 쓰려고
 *  새 잡을 두지 않았다. 열쇠는 ref 단위(인박스 카드·sameRef와 같은 trim). */
export const RECAPTURE_JOB = "s2" as const;
export const RECAPTURE_PREFIX = "capture:";
export const recaptureUnitId = (ref: string): string => `${RECAPTURE_PREFIX}${refKeyOf(ref)}`;
/** s2 회차 하나가 S2에 다시 묻는 ref 수 상한 — 폴백 채움과 같은 몫(10). 운영 원장(11-08): 3주 동안 429를 맞고 남은 포착이 17건이라 하루 몫으로 넉넉하다.
 *  S2를 부르지 않는 정리(행이 이미 풀렸다)·로컬 잇기는 상한에 들지 않는다. */
export const RECAPTURE_PER_ROUND = 10;

/** 같은 대화의 앞 포착 행 — 같은 논문·같은 surface(null끼리)·되돌림 아님·now − CAPTURE_DEDUPE_MS 이후. 여럿이면 가장 최근 행. */
export async function recentCapture(db: Db, paperId: string, surface: CaptureSurface | null, now: Date): Promise<string | null> {
  const [hit] = await db.select({ id: paperCaptures.id }).from(paperCaptures)
    .where(and(
      eq(paperCaptures.paperId, paperId),
      surface === null ? isNull(paperCaptures.surface) : eq(paperCaptures.surface, surface),
      isNull(paperCaptures.undoneAt),
      gte(paperCaptures.capturedAt, new Date(now.getTime() - CAPTURE_DEDUPE_MS)),
    ))
    .orderBy(desc(paperCaptures.capturedAt), desc(paperCaptures.id)).limit(1);
  return hit?.id ?? null;
}

/** 이 ref를 최근에 못 찾았나 — 같은 ref_raw(trim 후 완전 일치)·paper_id null·되돌림 아님·최근 UNRESOLVED_MEMORY_DAYS 안.
 *  S2가 답하지 못해 다시 묻기를 기다리는 ref는 못 찾은 것이 아니다 — 다시 언급되면 S2에 다시 묻는다(머리 주석 3·다시 묻기). */
export async function knownUnresolved(db: Db, ref: string, now: Date): Promise<boolean> {
  if (await isFailingUnit(db, RECAPTURE_JOB, recaptureUnitId(ref), warn)) return false;
  const [hit] = await db.select({ id: paperCaptures.id }).from(paperCaptures)
    .where(and(
      eq(paperCaptures.refRaw, ref.trim()),
      isNull(paperCaptures.paperId),
      isNull(paperCaptures.undoneAt),
      gte(paperCaptures.capturedAt, new Date(now.getTime() - UNRESOLVED_MEMORY_DAYS * 86_400_000)),
    )).limit(1);
  return hit != null;
}

/** S2가 ref에 답한 것(머리 주석 6) — 답한 시각 + 알아본 논문의 서지(모르면 null). 원장 칸 s2_checked_at·s2_record 한 쌍. */
export type S2Answer = { checkedAt: Date; record: CaptureS2Record | null };

/** 이 ref의 지난 S2 답 — 같은 ref(trim)의 미해결 행 중 답이 있는 가장 최근 것. 없으면 null(아직 묻지 않았거나 S2가 답하지 못했다). */
export async function refS2Answer(db: Db, ref: string): Promise<S2Answer | null> {
  const [row] = await db.select({ checkedAt: paperCaptures.s2CheckedAt, record: paperCaptures.s2Record }).from(paperCaptures)
    .where(and(sameRef(ref), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt), isNotNull(paperCaptures.s2CheckedAt)))
    .orderBy(desc(paperCaptures.s2CheckedAt), desc(paperCaptures.capturedAt)).limit(1);
  return row?.checkedAt ? { checkedAt: row.checkedAt, record: row.record ?? null } : null;
}

/**
 * S2의 답을 ref에 남긴다(머리 주석 6) — 같은 ref(trim)의 미해결 행 전부에 같은 s2_checked_at·s2_record(한 ref가 카드와 회색 목록으로
 * 갈라지지 않게 — settleRef가 논문에 잇는 것과 같은 ref 단위). S2가 답했으므로 다시 묻기 기억도 지운다(포착·다시 묻기·백필 같은 규칙).
 * 쓴 행 수를 돌려준다.
 */
export async function noteS2Answer(db: Db, ref: string, answer: S2Answer, log: (m: string) => void = warn): Promise<number> {
  const rows = await db.update(paperCaptures).set({ s2CheckedAt: answer.checkedAt, s2Record: answer.record })
    .where(and(sameRef(ref), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)))
    .returning({ id: paperCaptures.id });
  await noteUnitSuccess(db, RECAPTURE_JOB, recaptureUnitId(ref), log);
  return rows.length;
}

/**
 * 이유 쓰기(스펙 §4-4) — why_note가 비었으면(null·공백뿐) 채우고, 차 있으면 빈 줄 + `[YYYY-MM-DD 대화] ` + 이유를 덧붙인다.
 * 이유는 normalizeWhyNote(앞뒤 trim·WHY_NOTE_MAX자)로 접는다 — 빈 이유면 아무것도 안 한다. 같은 이유가 이미 들어 있으면(같은 대화의 재호출)
 * 다시 붙이지 않는다. 날짜는 서버 로컬 달력 하루(localDayKey — 스포트라이트 "하루"와 같은 규칙).
 */
export async function appendWhyNote(db: Db, paperId: string, why: string, now: Date): Promise<void> {
  const note = normalizeWhyNote(why);
  if (note === null) return;
  const [row] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, paperId));
  if (!row) return;
  const current = row.whyNote ?? "";
  if (current.trim() === "") {
    await db.update(papers).set({ whyNote: note }).where(eq(papers.id, paperId));
    return;
  }
  if (current.includes(note)) return;
  await db.update(papers).set({ whyNote: `${current}\n\n[${localDayKey(now)} 대화] ${note}` }).where(eq(papers.id, paperId));
}

/** 이 논문을 되돌린 적이 있나 — 같은 paper_id의 원장 행 중 undone_at이 선 것이 하나라도. */
export async function wasUndone(db: Db, paperId: string): Promise<boolean> {
  const [hit] = await db.select({ id: paperCaptures.id }).from(paperCaptures)
    .where(and(eq(paperCaptures.paperId, paperId), isNotNull(paperCaptures.undoneAt))).limit(1);
  return hit != null;
}

export type CaptureInput = { ref: string; why: string; surface?: CaptureSurface | null; topic?: string | null };
export type CaptureStatus = "created" | "exists" | "unresolved";
export type CaptureResult = {
  status: CaptureStatus;
  /** 이번에 남긴 원장 행. */
  captureId: string;
  paperId?: string;
  title?: string | null;
  url?: string;
  /** exists인데 그 논문을 되돌린 적이 있다 — 살리지 않았다(응답 문장이 그렇게 알린다). */
  previouslyUndone?: true;
  /** 같은 대화 중복 창(머리 주석 5) — 새 행을 쓰지 않았고, 이것이 그 앞 행 id다(captureId와 같다). */
  duplicateOf?: string;
  /** unresolved인데 최근 14일 안에 같은 ref를 이미 못 찾았다 — S2에 다시 묻지 않았다(머리 주석 3). */
  knownUnresolved?: true;
  /** unresolved인데 S2가 답하지 못했다(429·5xx·망) — s2 회차가 다시 묻는다(머리 주석 다시 묻기 · 응답 문장이 알린다). */
  retryLater?: true;
  /** created인데 arXiv에 없는 논문이다 — S2가 알아본 서지로 수집 입구(collectPaper)가 들였다(머리 주석 6 · 응답 문장이 알린다). */
  notOnArxiv?: true;
  /** notOnArxiv인데 공개 PDF도 없어 처음부터 서지만 있는 논문이다(본문·정리 노트 없음 — PDF를 올리면 생긴다, src/papers/no-pdf.ts). 공개 PDF가 있으면
   *  없다 — 받아 보기 전에는 모른다(응답 문장이 "받아 본다"고 알린다). */
  bibliographyOnly?: true;
};

/** 원장 한 행 — 모든 갈래가 여기로 끝난다(스펙 §4-5). s2 = 이 ref의 S2 답(머리 주석 6 — 미해결 행과 S2 서지로 들인 행). */
async function record(
  db: Db, input: CaptureInput, paperId: string | null, resolvedBy: CaptureResolvedBy, now: Date, undone: boolean, s2: S2Answer | null = null,
): Promise<string> {
  const [row] = await db.insert(paperCaptures).values({
    paperId, refRaw: input.ref.trim(), resolvedBy, why: input.why.trim(),
    surface: input.surface ?? null, topic: input.topic?.trim() || null,
    capturedAt: now, undoneAt: undone ? now : null,
    s2CheckedAt: s2?.checkedAt ?? null, s2Record: s2?.record ?? null,
  }).returning({ id: paperCaptures.id });
  return row.id;
}

/** 미해결로 끝난 포착의 응답(머리 주석 6 — S2가 모르는 ref · S2가 답하지 못한 ref). */
function unresolvedResult(captureId: string, title: string | null, flags: Partial<CaptureResult> = {}): CaptureResult {
  return { status: "unresolved", captureId, title, ...flags };
}

/**
 * ref 하나가 서재 논문에 닿았다(머리 주석 ref 단위) — 그 ref(trim 같음)의 미해결 행 전부를 그 논문에 잇고 이유를 why_note에 이어 쓴 뒤 다시 묻기
 * 기억을 지운다. 되돌린 논문이면(undone) 잇되 그 행들도 되돌린 채로 둔다 — 살리지 않고 이유도 안 쓴다(5의 "되돌린 논문은 다시 와도 살리지 않는다").
 * 포착(이번 행을 쓴 뒤 — 이번 행은 이미 paper_id가 있어 걸리지 않는다)·s2 회차의 다시 묻기·인박스 [포착 재시도]가 같은 한 벌이다. 이은 행 수를 돌려준다.
 */
export async function settleRef(
  db: Db, ref: string, paperId: string, resolvedBy: CaptureResolvedBy, now: Date, undone = false,
): Promise<number> {
  const linked = await db.update(paperCaptures)
    .set({ paperId, resolvedBy, ...(undone ? { undoneAt: now } : {}) })
    .where(and(sameRef(ref), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)))
    .returning({ why: paperCaptures.why });
  if (!undone) for (const r of linked) await appendWhyNote(db, paperId, r.why, now);
  await noteUnitSuccess(db, RECAPTURE_JOB, recaptureUnitId(ref), warn);
  return linked.length;
}

/** 이미 있는 논문(머리 주석 5) — 중복 창 → 되돌림 → 이유 이어 쓰기 + 원장 한 행 + 같은 ref의 앞 미해결 행 잇기(settleRef). */
async function captureExisting(
  db: Db, input: CaptureInput, existing: ExistingPaper, by: CaptureResolvedBy, title: string | null, now: Date,
): Promise<CaptureResult> {
  const base = { status: "exists" as const, paperId: existing.id, title: existing.title ?? title, url: paperUrl(existing.id) };
  const dup = await recentCapture(db, existing.id, input.surface ?? null, now);
  if (dup !== null) return { ...base, captureId: dup, duplicateOf: dup };
  const undone = await wasUndone(db, existing.id);
  if (!undone) await appendWhyNote(db, existing.id, input.why, now);
  const captureId = await record(db, input, existing.id, by, now, undone);
  await settleRef(db, input.ref, existing.id, by, now, undone);
  return { ...base, captureId, ...(undone ? { previouslyUndone: true as const } : {}) };
}

/** 포착 한 건(머리 주석 1~6). now는 인자(테스트 결정성 — 원장 시각·이어 쓰기 날짜·중복 창·기억 창). */
export async function capturePaper(
  db: Db, input: CaptureInput, deps: CaptureDeps = DEFAULT_CAPTURE_DEPS, now: Date = new Date(),
): Promise<CaptureResult> {
  const parsed = resolveRef(input.ref);
  if (parsed === null) {
    return { status: "unresolved", captureId: await record(db, input, null, "none", now, false) };
  }
  // 2 로컬 — 찾았으면 무엇으로 찾았는지가 resolved_by다(갈래 그대로).
  const local = await findLocal(db, parsed);
  if (local) return captureExisting(db, input, local, parsed.kind, null, now);
  let ident: Identity;
  let answer: S2Answer | null;
  if (parsed.kind !== "arxiv" && await knownUnresolved(db, input.ref, now)) {
    // 3 기억 — 최근에 못 찾은 ref면 S2에 다시 묻지 않는다(arXiv 갈래는 S2 없이도 생성되므로 해당 없음). 그 ref의 지난 답을 쓴다: 알아본 논문이면
    //   그 서지로 들이고(옛 행 — 0079 전에는 서재 밖 논문으로 남았다), 몰랐으면 새 행이 그 답을 물려받는 unresolved.
    answer = await refS2Answer(db, input.ref);
    if (!answer?.record) {
      const captureId = await record(db, input, null, "none", now, false, answer);
      return unresolvedResult(captureId, parsed.kind === "title" ? parsed.value : null, { knownUnresolved: true });
    }
    ident = identityFromRecord(parsed, answer.record);
  } else {
    // 4 식별 — S2 레코드로 arXiv ID·s2_id·제목을 얻어 한 번 더 본다.
    ident = await identify(parsed, deps);
    answer = ident.s2Error === null ? { checkedAt: now, record: ident.s2Record } : await refS2Answer(db, input.ref);
    // S2가 답하지 못했어도 그 ref의 지난 답이 알아본 논문이면 그 서지로 들인다(다시 물을 것이 없다 — settleRef가 다시 묻기 기억을 지운다).
    if (ident.s2Error !== null && answer?.record) ident = identityFromRecord(parsed, answer.record);
  }
  const existing = (await findExisting(db, ident)) ?? (ident.s2Record?.doi ? await findByDoi(db, ident.s2Record.doi) : null);
  // S2 없이 로컬 제목으로 찾았으면(arXiv ID 없이) resolved_by는 갈래 그대로(title·doi).
  const by: CaptureResolvedBy = ident.resolvedBy === "none" ? parsed.kind : ident.resolvedBy;
  if (existing) return captureExisting(db, input, existing, by, ident.title, now);
  if (ident.arxivId === null && ident.s2Record === null) {
    if (ident.s2Error === null) {
      // S2가 답했는데 모르는 논문(레코드 없음·제목 대조 기각) — 그 답을 이 ref의 미해결 행 전부에(새 행 포함) 남긴다. 카드다(사람이 arXiv ID를 넣는다).
      const captureId = await record(db, input, null, "none", now, false);
      await noteS2Answer(db, input.ref, { checkedAt: now, record: null });
      return unresolvedResult(captureId, ident.title);
    }
    // S2가 답하지 못했다 — "없다"와 다르다. s2 회차가 다시 묻도록 단위 실패 기억에 남긴다(머리 주석 다시 묻기). 새 행은 이 ref의 지난 답을 물려받는다.
    const captureId = await record(db, input, null, "none", now, false, answer);
    await bumpUnitFailure(db, RECAPTURE_JOB, recaptureUnitId(input.ref), ident.s2Error, now, warn);
    return unresolvedResult(captureId, ident.title, { retryLater: true });
  }
  // 6 생성 — arXiv ID면 arXiv 입구, 아니면 S2 서지로 수집 입구(enterLibrary — 다시 묻기·백필과 한 벌).
  const entered = await enterLibrary(db, ident, now);
  if (entered.existing) return captureExisting(db, input, { id: entered.paperId, title: entered.title }, by, ident.title, now);
  await appendWhyNote(db, entered.paperId, input.why, now);
  const captureId = await record(db, input, entered.paperId, by, now, false, answer?.record ? answer : null);
  await settleRef(db, input.ref, entered.paperId, by, now);
  return {
    status: "created", captureId, paperId: entered.paperId, title: entered.title ?? ident.title, url: paperUrl(entered.paperId),
    ...(entered.notOnArxiv ? { notOnArxiv: true as const } : {}),
    ...(entered.noPdf ? { bibliographyOnly: true as const } : {}),
  };
}

/** 서재에 들인 결과 — existing = 같은 논문이 이미 있었다(동시 호출·DOI로만 같은 논문) · notOnArxiv = 수집 입구로 들였다 · noPdf = 처음부터 서지만 있는 논문. */
type Entered = { paperId: string; title: string | null; existing: boolean; notOnArxiv: boolean; noPdf: NoPdfReason | null };

/**
 * S2가 알아본 ref를 서재에 들인다(머리 주석 6) — 포착·다시 묻기·백필의 한 벌. arXiv ID가 있으면 createExternalPaper(arXiv 입구), 없으면 S2 서지로
 * collectPaper(수집 입구 — [+ 수집]과 같은 한 벌: S2 id·DOI 중복 · 공개 PDF가 없으면 서지만 있는 논문). 입장 경로는 둘 다 chat_capture/agent.
 * 호출부는 findExisting을 이미 봤다 — 그 사이 같은 논문이 들어왔으면(동시 호출 · 같은 DOI 다른 S2 id) existing.
 */
async function enterLibrary(db: Db, ident: Identity, now: Date): Promise<Entered> {
  if (ident.arxivId !== null) {
    // S2가 알아본 신원(S2 id·DOI)도 함께 적는다 — 서지 단계가 첫 쪽 제목 검색 대신 그 신원으로 묻는다(external-paper.ts).
    const created = await createExternalPaper(db, {
      arxivId: ident.arxivId, s2Id: ident.s2Id, doi: ident.s2Record?.doi ?? null, entry: { via: "chat_capture", by: "agent" },
    });
    return { paperId: created.id, title: created.row.title, existing: created.existing, notOnArxiv: false, noPdf: null };
  }
  const r = ident.s2Record!;
  const c = await collectPaper(db, {
    s2Id: r.s2Id || null, doi: r.doi, title: r.title, openAccessPdfUrl: r.openPdfUrl, entry: { via: "chat_capture", by: "agent" },
  }, now);
  if (!c.paperId) throw new Error(`수집 입구가 S2 서지를 받지 않았다 — ${r.s2Id}`); // 신원(S2 id)이 있으니 not_collectable일 수 없다
  return { paperId: c.paperId, title: r.title, existing: c.result === "exists", notOnArxiv: true, noPdf: c.noPdf ?? null };
}

/** S2가 답한 ref의 갈래(settleS2Answer · answerKind) — linked 서재에 있던 논문에 이음 · arxiv arXiv 논문으로 새로 들임 · library arXiv에 없는 논문을
 *  수집 입구로 새로 들임(공개 PDF가 없으면 서지만 있는 논문) · unknown S2가 모르는 논문(레코드 없음·제목 대조 기각 — 카드로 남는다). */
export type S2AnswerKind = "linked" | "arxiv" | "library" | "unknown";

/** 읽기만으로 정하는 갈래(백필 셈 — settleS2Answer와 같은 순서: 서재에 있음 → arXiv ID → 알아봄). */
export async function answerKind(db: Db, ident: Identity): Promise<S2AnswerKind> {
  if ((await findExisting(db, ident)) != null || (ident.s2Record?.doi && (await findByDoi(db, ident.s2Record.doi)) != null)) return "linked";
  if (ident.arxivId !== null) return "arxiv";
  return ident.s2Record ? "library" : "unknown";
}

/**
 * S2가 답한 ref를 원장에 맞춘다 — 다시 묻기(recaptureTransient)·백필(s2-backfill.ts)이 같은 한 벌을 쓴다(포착 본체는 새 행과 함께 같은 갈래를 탄다).
 * 서재에 있으면 잇고(settleRef — 되돌린 논문이면 되돌린 채로) · 알아본 논문이면 들이고(enterLibrary — arXiv 입구 또는 수집 입구, 입장 chat_capture/agent)
 * · 모르는 논문이면 그 답을 남긴다(noteS2Answer). 어느 쪽이든 다시 묻기 기억은 지워진다. ident.s2Error가 있으면 부르지 않는다(답이 아니다).
 */
export async function settleS2Answer(
  db: Db, ref: string, parsed: ParsedRef, ident: Identity, now: Date, log: (m: string) => void = warn,
): Promise<S2AnswerKind> {
  const by: CaptureResolvedBy = ident.resolvedBy === "none" ? parsed.kind : ident.resolvedBy;
  const existing = (await findExisting(db, ident)) ?? (ident.s2Record?.doi ? await findByDoi(db, ident.s2Record.doi) : null);
  if (existing) {
    await settleRef(db, ref, existing.id, by, now, await wasUndone(db, existing.id));
    return "linked";
  }
  if (ident.arxivId !== null || ident.s2Record !== null) {
    const entered = await enterLibrary(db, ident, now);
    await settleRef(db, ref, entered.paperId, by, now, entered.existing && (await wasUndone(db, entered.paperId)));
    return entered.existing ? "linked" : entered.notOnArxiv ? "library" : "arxiv";
  }
  await noteS2Answer(db, ref, { checkedAt: now, record: null }, log);
  return "unknown";
}

export type RecaptureReport = {
  /** S2에 다시 물은 ref 수(상한 RECAPTURE_PER_ROUND). */
  tried: number;
  /** 서재 논문에 이은 ref 수 — 있던 논문에 이음 · 새로 들임(arXiv 입구·수집 입구) · S2 없이 로컬에서 찾은 것(그 사이 서재에 생겼다)도 센다. */
  resolved: number;
  /** S2가 모르는 논문이라고 답한 ref 수 — 답을 원장에 남기고 기억을 지웠다(그때부터 3의 14일 기억이 막는다 · 카드는 그대로). */
  notFound: number;
  /** 그 ref의 미해결 행이 남지 않아(인박스 [무시]·사람이 풀었다·인입이 제목으로 이었다) 기억만 지운 수 — S2 없음. */
  cleared: number;
  /** 억제(대기 곡선) 중이거나 포기(연속 UNIT_FAILURE_GIVE_UP회)라 이번엔 건너뛴 수. */
  skipped: number;
  /** 또 답하지 못한 사유(기억 +1) — 러너가 일시 실패로 센다(partial 사유). */
  failed: string[];
};

/**
 * 다시 묻기(머리 주석) — s2 회차가 부른다. 대상 = 단위 실패 기억 s2 칸의 `capture:` 열쇠, 오래 기다린 순. 열쇠마다:
 *   그 ref의 미해결 행이 없으면 기억만 지운다(S2 없음 — 포기한 열쇠도) → 억제·포기면 건너뛴다(unitSkipIds — 다른 잡과 같은 규칙, 수동 회차는 무시)
 *   → 서재에 생겼으면(findLocal) S2 없이 잇는다 → 상한 안이면 S2에 묻는다: 또 답하지 못하면 기억 +1(noteUnitFailure — 대기 곡선·포기가 이어진다),
 *   답이 오면 settleS2Answer(백필과 같은 한 벌 — 알아본 논문이면 잇거나 들이고(arXiv 입구·수집 입구), 모르는 논문이면 답을 원장에 남긴다 · 기억을 지운다).
 * shouldStop(러너의 S2 429 회로·종료 신호)은 열쇠 사이마다 묻는다. 기억 쓰기·읽기 실패는 로그만 남기고 이어 간다(cooldown.ts 관례).
 */
export async function recaptureTransient(
  db: Db, deps: CaptureDeps,
  opts: { limit: number; manual?: boolean; shouldStop?: () => boolean; now?: Date; log?: (m: string) => void },
): Promise<RecaptureReport> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? warn;
  const report: RecaptureReport = { tried: 0, resolved: 0, notFound: 0, cleared: 0, skipped: 0, failed: [] };
  const units = await failingUnits(db, RECAPTURE_JOB, RECAPTURE_PREFIX, log);
  if (units.length === 0) return report;
  const skip = new Set(await unitSkipIds(db, RECAPTURE_JOB, now, { manual: opts.manual, log }));
  for (const u of units) {
    if (opts.shouldStop?.()) break;
    const ref = u.unitId.slice(RECAPTURE_PREFIX.length);
    const [open] = await db.select({ id: paperCaptures.id }).from(paperCaptures)
      .where(and(sameRef(ref), isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt))).limit(1);
    const parsed = open ? resolveRef(ref) : null;
    // 풀린 ref(또는 다시 물을 갈래가 아닌 열쇠 — arXiv 갈래는 S2 없이 만들어져 기억이 생기지 않는다)는 기억만 지운다.
    if (parsed === null || parsed.kind === "arxiv") {
      await noteUnitSuccess(db, RECAPTURE_JOB, u.unitId, log);
      report.cleared++;
      continue;
    }
    if (skip.has(u.unitId)) { report.skipped++; continue; }
    const local = await findLocal(db, parsed);
    if (local) {
      await settleRef(db, ref, local.id, parsed.kind, now, await wasUndone(db, local.id));
      report.resolved++;
      continue;
    }
    if (report.tried >= opts.limit) continue; // 남은 ref는 다음 회차 — 정리·로컬 잇기는 끝까지 본다
    report.tried++;
    const ident = await identify(parsed, deps);
    if (ident.s2Error !== null) {
      report.failed.push(ident.s2Error);
      await noteUnitFailure(db, RECAPTURE_JOB, u.unitId, ident.s2Error, now, log);
      continue;
    }
    // S2가 답했다 — 잇거나 들이거나(arXiv 입구·수집 입구), 모르는 논문이면 그 답을 원장에 남긴다. 기억은 지워진다.
    if ((await settleS2Answer(db, ref, parsed, ident, now, log)) === "unknown") report.notFound++;
    else report.resolved++;
  }
  return report;
}

/** s2 회차의 할 일에 더하는 다시 묻기 대기 — 포기(UNIT_FAILURE_GIVE_UP) 전의 열쇠 수. 억제 중인 것도 센다(하루 한 회차라 다음 회차엔 풀린다). */
export async function countRecaptureBacklog(db: Db): Promise<number> {
  return (await failingUnits(db, RECAPTURE_JOB, RECAPTURE_PREFIX, warn)).filter((u) => u.failures < UNIT_FAILURE_GIVE_UP).length;
}
