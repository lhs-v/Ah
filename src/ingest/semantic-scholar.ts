import type { AuthorPaperSnap } from "@/db/schema"; // 이 파일의 유일한 schema 의존(타입만)
import { parseArxivInput } from "./arxiv-input";
import { acquireS2Gate, type S2GateLease } from "./s2-gate";

const S2_BASE = "https://api.semanticscholar.org/graph/v1";
const FIELDS =
  "title,abstract,venue,publicationVenue,publicationDate,year,externalIds,authors.authorId,authors.name,authors.affiliations,citationCount,influentialCitationCount,referenceCount,fieldsOfStudy,tldr,openAccessPdf";

/** S2 publicationVenue(§9) — venue 문자열과 달리 약칭(alternate_names)·유형을 준다.
 * 실측(07-18): {id, name:"Neural Information Processing Systems", type:"conference",
 * alternate_names:["Neural Inf Process Syst","NeurIPS","NIPS"], url}. */
export type S2PublicationVenue = {
  id: string | null;
  name: string;
  type: string | null;
  alternateNames: string[];
  url: string | null;
};

export type PaperMeta = {
  /** null = S2가 모르는 논문(메타 해소 사슬 2·3단 — arXiv API·PDF 추정이 만든 메타).
   *  toPaperMeta(S2 응답)는 언제나 문자열이다. 소비처는 null을 견뎌야 한다(steps.ts metadata 중복 검사). */
  s2Id: string | null;
  title: string;
  abstract: string | null;
  venue: string | null;
  publicationDate: string | null;
  /** S2 year — publicationDate가 없는 옛 논문에도 대개 있다(2026-11-24 대화 포착의 서재 밖 논문 서지 — capture.ts captureS2Record만 읽는다).
   *  toPaperMeta는 늘 싣는다(없으면 null) — 선택 칸인 까닭은 S2가 아닌 폴백 메타·테스트 고정값(dblpKey와 같다). */
  year?: number | null;
  arxivId: string | null;
  // §2.1 계량 — null=미수확
  citationCount: number | null;
  influentialCitationCount: number | null;
  referenceCount: number | null;
  fieldsOfStudy: string[];
  tldr: string | null;
  doi: string | null;
  /** S2 externalIds.DBLP — DBLP 레코드 키("conf/iclr/HuSWALWWC22" · "journals/corr/abs-2101-06283"). 실린 해의 재료(venues.ts dblpVenueYear —
   *  applyS2Venue 한 관문만 읽는다). 저장하지 않는다(그 수확 회차의 사실). toPaperMeta는 늘 싣는다(없으면 null) — 선택 칸인 까닭은 S2가 아닌
   *  폴백 메타·테스트 고정값(없음 = 키 모름, 해를 주지 않는다). */
  dblpKey?: string | null;
  openAccessPdfUrl: string | null;
  publicationVenue: S2PublicationVenue | null;
  /** affiliations = S2 소속 전체 목록(문자열·trim·빈 값 제외·중복 제거, 첫 등장 순서 — 기관 후속 ⑤) · affiliation = 그 첫 항목(없으면 null).
   *  S2 **저자 레코드** 값(저자가 프로필에 적은 것 — 날짜 없음)이라 그 논문 당시 소속이 아니다(기관 스펙 §14). paper_authors에는
   *  싣지 않고(그 칸은 첫 쪽 소속 — §15.1), 저자 행 교체(paper-authors.ts replacePaperAuthors)가 authors.s2_affiliations가 빈 저자에게만 채운다. */
  authors: { name: string; affiliation: string | null; affiliations: string[]; authorId: string | null }[];
};

/** S2 authors[].affiliations 정리 — 문자열만·trim·빈 값 제외·중복 제거(첫 등장 순서). */
function cleanAffiliations(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const s = v.trim();
    if (s.length > 0 && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * S2 논문의 arXiv ID — externalIds.ArXiv, 없으면 공개 PDF 주소가 arXiv PDF일 때 그 ID(2026-11-25 — EarDynamic(2021)은 externalIds에 ArXiv가 없는데
 * openAccessPdf가 https://arxiv.org/pdf/2108.05432였다: arXiv 논문이다). **한 규칙**: S2 응답에서 arXiv ID를 읽는 매퍼(toPaperMeta·toReferenceItem·
 * toAuthorPaperSnap·toCandidatePaper·toBatchFacts·s2CitationContexts)가 전부 이것을 쓴다 — 포착·수집·추천·참고문헌이 같은 논문을 같은 길(arXiv)로 들인다.
 * 주소 해석은 업로드 독과 같은 parseArxivInput(호스트 arxiv.org·경로 abs|pdf·자릿수를 다 본다 — 판 접미는 뗀다). 필드 값은 그대로 둔다(옛 꼴 id도 지나간다).
 */
export function s2ArxivIdOf(arxivField: unknown, openPdfUrl: unknown): string | null {
  const direct = strOrNull(arxivField);
  if (direct) return direct;
  const url = strOrNull(openPdfUrl);
  return url ? parseArxivInput(url) : null;
}

export function toPaperMeta(raw: any): PaperMeta | null {
  if (!raw?.paperId || !raw?.title) return null;
  return {
    s2Id: raw.paperId,
    title: raw.title,
    abstract: raw.abstract ?? null,
    venue: raw.venue || null,
    publicationDate: raw.publicationDate ?? null,
    year: numOrNull(raw.year),
    arxivId: s2ArxivIdOf(raw.externalIds?.ArXiv, raw.openAccessPdf?.url),
    citationCount: raw.citationCount ?? null,
    influentialCitationCount: raw.influentialCitationCount ?? null,
    referenceCount: raw.referenceCount ?? null,
    fieldsOfStudy: Array.isArray(raw.fieldsOfStudy) ? raw.fieldsOfStudy : [],
    tldr: raw.tldr?.text ?? null,
    doi: raw.externalIds?.DOI ?? null,
    dblpKey: strOrNull(raw.externalIds?.DBLP),
    openAccessPdfUrl: strOrNull(raw.openAccessPdf?.url), // S2는 닫힌 논문에 {url: "", status: "CLOSED"}를 준다 — 빈 문자열은 null(10-21 실측 3,555행)
    publicationVenue: raw.publicationVenue?.name
      ? {
          id: raw.publicationVenue.id ?? null,
          name: raw.publicationVenue.name,
          type: raw.publicationVenue.type ?? null,
          alternateNames: Array.isArray(raw.publicationVenue.alternate_names) ? raw.publicationVenue.alternate_names : [],
          url: raw.publicationVenue.url ?? null,
        }
      : null,
    authors: (raw.authors ?? [])
      .filter((a: any) => a?.name)
      .map((a: any) => {
        const affiliations = cleanAffiliations(a.affiliations);
        return { name: a.name, affiliation: affiliations[0] ?? null, affiliations, authorId: a.authorId ?? null };
      }),
  };
}

/** 전역 레이트 게이트 생성기 — 반환 함수를 await하면 "직전 통과 시각 + minIntervalMs" 이후에만
 * 통과한다. 동시 호출은 프로미스 체인으로 직렬화(순서 보장). 테스트 가능하도록 export. */
export function makeRateGate(minIntervalMs: number): () => Promise<void> {
  let chain: Promise<void> = Promise.resolve();
  let lastAt = 0;
  return () => {
    const p = chain.then(async () => {
      const wait = lastAt + minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastAt = Date.now();
    });
    chain = p.catch(() => {}); // 한 호출의 실패가 체인을 끊지 않게
    return p;
  };
}

// S2 키 계약: "1 request per second, cumulative across all endpoints"(.env.local 주석 · S2 API 공식 문서의 키 한도).
// 호출자별 페이싱(harvest paceMs 등)만으로는 워커 백필·업로드 파이프라인·수확이 겹칠 때 합산 1rps가
// 깨진다(07-14 429 폭주의 공범) — 모든 S2 호출의 단일 관문인 여기서 프로세스 전역으로 강제한다.
/**
 * 호출 **사이** 최소 간격(2026-10-19 잡 실패 조사 B3 — 최근 2주 s2 19·authors 31회차가 429로 partial). "사이" = 앞 호출의 응답이
 * 온(또는 실패한) 뒤부터 다음 호출을 보내기까지다. 옛 관문(makeRateGate 1100 — 시작과 시작 사이)은 앞 요청이 느리게 도착하면 서버가
 * 받는 두 요청의 간격이 1초 아래로 줄 수 있었다(앞 요청 900ms 지연 → 다음 요청과 200ms 차). 모듈 단일 큐가 한 번에 한 요청만
 * 내보내고 마지막 호출이 끝난 시각을 기억해, 모자라면 기다린다 — 재시도도 같은 큐를 탄다.
 */
export const S2_MIN_INTERVAL_MS = 1000;
/** 간격 상한 — 429가 이어질 때 두 배씩 늘리는 끝(nextS2Interval). */
export const S2_MAX_INTERVAL_MS = 16_000;

/**
 * 다음 간격(2026-11-25) — S2는 키 사용자도 부하가 크면 더 조인다(공식 문서 "further throttled during periods of heavy use"). 11-25 실측: 이 키로
 * 3초에 한 번(한도의 1/3)씩 보내도 200·429가 번갈아 났고, 11월 내내 s2·authors 회차가 거의 매번 연속 거절로 회로가 열렸다 — 1초를 고집하면
 * 거절·재시도·회로만 는다. 그래서 간격이 S2를 따라간다: 429면 두 배(상한 S2_MAX_INTERVAL_MS) · 성공·404(S2가 답했다)면 0.8배씩 1초로 돌아간다 ·
 * 그 밖(5xx·망·시간 초과 — status null)은 그대로(속도 신호가 아니다).
 */
export function nextS2Interval(cur: number, status: number | null): number {
  if (status === 429) return Math.min(cur * 2, S2_MAX_INTERVAL_MS);
  if (status != null && (status < 400 || status === 404)) return Math.max(S2_MIN_INTERVAL_MS, Math.round(cur * 0.8));
  return cur;
}

let s2Queue: Promise<void> = Promise.resolve();
let s2LastEndAt = 0;
let s2IntervalMs = S2_MIN_INTERVAL_MS;
let acquireGate: () => Promise<S2GateLease | null> = acquireS2Gate;

/** 지금 간격(ms) — 429를 따라 늘고 성공을 따라 1초로 돌아간다(nextS2Interval). */
export function s2Interval(): number {
  return s2IntervalMs;
}
/** 테스트 주입점 — 프로세스 사이 관문(s2-gate.ts)을 가짜로 바꾼다(null이면 실물). */
export function setS2GateForTest(acquire: (() => Promise<S2GateLease | null>) | null): void {
  acquireGate = acquire ?? acquireS2Gate;
}
/** 테스트용 — 간격·마지막 끝 시각을 처음으로(한 테스트의 429가 다음 테스트의 대기로 새지 않게). */
export function resetS2Interval(): void {
  s2IntervalMs = S2_MIN_INTERVAL_MS;
  s2LastEndAt = 0;
}

/**
 * 모든 S2 요청의 한 관문 — 한 번에 한 요청(프로세스 안 줄 + 프로세스 사이 잠금 s2-gate.ts) · 앞 요청이 끝난 뒤 간격(s2IntervalMs) · 간격은 응답을 따라
 * 움직인다(nextS2Interval). 잠금을 쥐면 응답 뒤 간격만큼 더 쥐었다가 놓는다 — 웹 서버·잡 데몬·스크립트 어느 쪽이 보내든 다음 요청은 그 뒤다.
 * 부른 쪽은 그 간격을 기다리지 않는다(값은 응답이 오자마자 넘긴다 — 간격은 다음 요청이 진다).
 */
function s2Serial<T>(send: () => Promise<T>): Promise<T> {
  let done!: { ok: (v: T) => void; fail: (e: unknown) => void };
  const out = new Promise<T>((ok, fail) => { done = { ok, fail }; });
  s2Queue = s2Queue.then(async () => {
    // 같은 프로세스: 앞 호출이 끝난 뒤 간격이 모자라면 기다린다(잠금을 못 쥔 실행 — 테스트·DB 없음 — 은 이것만으로 간격을 지킨다).
    // 다시 확인하는 이유: Node 타이머는 libuv 루프 시각(그 틱 시작에 캐시)에서 재므로 Date.now 기준으로는 일찍 깰 수 있다(간격은 "최소"다).
    // 자고 나도 시계가 그대로면(가짜 setTimeout만 돌린 테스트) 한 번으로 그친다 — 안 그러면 같은 대기를 끝없이 다시 건다.
    for (let wait = s2LastEndAt + s2IntervalMs - Date.now(); wait > 0; wait = s2LastEndAt + s2IntervalMs - Date.now()) {
      const before = Date.now();
      await new Promise((r) => setTimeout(r, wait));
      if (Date.now() === before) break;
    }
    const lease = await acquireGate(); // 프로세스 사이 — 쥔 동안 다른 프로세스는 S2를 부르지 않는다
    let status: number | null = null;
    try {
      const res = await send();
      if (res instanceof Response) status = res.status;
      done.ok(res);
    } catch (e) {
      done.fail(e);
    } finally {
      s2LastEndAt = Date.now();
      s2IntervalMs = nextS2Interval(s2IntervalMs, status);
    }
    if (lease) {
      await new Promise((r) => setTimeout(r, s2IntervalMs)); // 응답 뒤 간격만큼 잠금을 더 쥔다 — 그동안 다른 프로세스도 기다린다
      await lease.release();
    }
  }).then(() => undefined, () => undefined); // 한 호출의 실패가 큐를 끊지 않게
  return out;
}

/** 429·5xx 백오프 간격 — 0회차 5s에서 배증, 상한 60s(공식 파이썬 클라이언트와 동일 곡선). */
export function retryDelayMs(attempt: number): number {
  return Math.min(5000 * 2 ** attempt, 60_000);
}

// 요청 층 재시도 상한 — 요청 하나가 물러나는 시간은 최악 5 + 10초다(10-04: 8 → 2. 8회일 때는 요청 하나가 약 315초까지 버텨
// 10편 회차가 151~876초로 들쭉날쭉했고, 그동안 데몬의 다른 잡이 전부 섰다 — 데몬은 한 번에 한 회차만 돈다).
// 소진돼 던진 대상은 수확 큐가 다음 회차에 다시 집는다: s2 재수확은 s2_fetched_at 오래된 순(실패하면 시각을 안 찍는다),
// 저자 프로필은 author_fetched_at 오래된 순(같은 구조), 논문 인입은 단계 재시도 3회. 회차 안에서 오래 버티는 것보다
// 다음 회차로 넘기는 편이 데몬을 덜 막는다.
const S2_MAX_RETRIES = 2;
/** 요청 한 건의 시간 상한 — 응답 없는 연결이 회차(= 데몬 전체)를 붙잡지 않게. 넘기면 재시도 대상(5xx와 같은 취급). */
const S2_TIMEOUT_MS = 30_000;

// 재시도 횟수(물러났다 다시 두드린 수) — 프로세스 전역 누계. s2·authors 회차가 시작에 리셋하고 끝에 읽어 counters.retries로 남긴다
// (데몬은 한 번에 한 회차라 회차 사이에 섞이지 않는다. 같은 프로세스의 인입이 겹치면 그 재시도도 같이 세인다 — S2가 얼마나
// 거절하는지 보는 눈금이라 그대로 둔다).
let s2Retries = 0;
export function s2RetryCount(): number {
  return s2Retries;
}
export function resetS2RetryCount(): void {
  s2Retries = 0;
}

/** base = API 묶음 — 기본 Graph API. 추천 API(경로가 다르다 — `/recommendations/v1`)도 같은 관문·재시도·키를 탄다(s2RecommendForPaper). */
async function s2Get(path: string, base: string = S2_BASE): Promise<any | null> {
  return s2Request(path, base, null);
}

/** POST(JSON 본문) — `/paper/batch` 같은 묶음 엔드포인트(2026-10-21 추천 2묶음 D). 관문(모듈 단일 큐)·재시도·키·시간 상한은 s2Get과 한 벌이다. */
async function s2Post(path: string, body: unknown, base: string = S2_BASE): Promise<any | null> {
  return s2Request(path, base, JSON.stringify(body));
}

/** GET(payload null)·POST(JSON 문자열) 공용 — 429·5xx·네트워크는 물러났다 다시, 404는 null, 그 밖은 던진다. */
async function s2Request(path: string, base: string, payload: string | null): Promise<any | null> {
  for (let attempt = 0; ; attempt++) {
    const headers: Record<string, string> = {};
    if (process.env.S2_API_KEY) headers["x-api-key"] = process.env.S2_API_KEY;
    if (payload != null) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await s2Serial(() => fetch(`${base}${path}`, payload == null
        ? { headers, signal: AbortSignal.timeout(S2_TIMEOUT_MS) }
        : { method: "POST", headers, body: payload, signal: AbortSignal.timeout(S2_TIMEOUT_MS) }));
    } catch (e) {
      // 시간 초과·연결 실패 — 재시도 여유가 있으면 물러났다 다시, 없으면 받은 예외 그대로 던진다(수확 러너의 일시 실패 판정이
      // "fetch failed"·"TimeoutError" 어휘를 읽는다 — runners/harvest.ts NETWORK).
      if (attempt < S2_MAX_RETRIES) {
        s2Retries++;
        await new Promise((r) => setTimeout(r, retryDelayMs(attempt)));
        continue;
      }
      throw e;
    }
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    const body = await res.text().catch(() => "");
    // 스로틀(429)·서버 오류(5xx)는 그 자리에서 물러났다 다시 두드린다 — 짧은 거절은 여기서 넘기고,
    // 길게 이어지는 거절은 상한에서 던져 다음 회차로 넘긴다.
    if ((res.status === 429 || res.status >= 500) && attempt < S2_MAX_RETRIES) {
      s2Retries++;
      await new Promise((r) => setTimeout(r, retryDelayMs(attempt)));
      continue;
    }
    throw new Error(`Semantic Scholar ${res.status}: ${body}`);
  }
}

export async function s2ByArxivId(arxivId: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/arXiv:${arxivId}?fields=${FIELDS}`);
  return raw ? toPaperMeta(raw) : null;
}

export async function s2MatchByTitle(title: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/search/match?query=${encodeURIComponent(title)}&fields=${FIELDS}`);
  const first = raw?.data?.[0];
  return first ? toPaperMeta(first) : null;
}

/** DOI 한 개로 S2 레코드(대화 포착 — src/capture/capture.ts의 DOI 갈래). 경로는 `/paper/DOI:<doi>` — DOI의 `/`는 경로에 그대로 둔다
 *  (S2가 그 모양을 받는다). encodeURI는 `/`를 남기고 공백·비ASCII만 이스케이프한다. 없으면 null(404). */
export async function s2ByDoi(doi: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/DOI:${encodeURI(doi)}?fields=${FIELDS}`);
  return raw ? toPaperMeta(raw) : null;
}

export type ReceptionItem = {
  source: "s2_context";
  text: string;
  intent: string | null;
  isInfluential: boolean;
  citingTitle: string | null;
  citingS2Id: string | null;
  citingArxivId: string | null;
  url: string | null;
};

export type ReferenceItem = {
  citedS2Id: string | null;
  citedArxivId: string | null;
  // (구 intent 단수 필드는 W1-E24에서 제거 — intents[0]와 동치, 소비처가 배열을 직독)
  intents: string[];            // 배열 전체 보존 (§2.4 — 구현은 첫 값만 취하던 유실 수리)
  isInfluential: boolean;
  // §2.3 cited 실체 — 코퍼스 밖 스텁(이름·연도·인용수)
  citedTitle: string | null;
  citedYear: number | null;
  citedAuthors: string[];
  citedCitationCount: number | null;
  citedOpenAccessPdfUrl: string | null;
  citedDoi: string | null;
};

/** references 항목 1건 매핑 — s2References가 사용, 테스트는 이 순수 함수를 직접 찌른다. */
export function toReferenceItem(r: any): ReferenceItem | null {
  const cp = r?.citedPaper;
  if (!cp?.paperId && !cp?.externalIds?.ArXiv) return null;
  return {
    citedS2Id: cp.paperId ?? null,
    citedArxivId: s2ArxivIdOf(cp.externalIds?.ArXiv, cp.openAccessPdf?.url),
    intents: Array.isArray(r.intents) ? r.intents : [],
    isInfluential: !!r.isInfluential,
    citedTitle: cp.title ?? null,
    citedYear: typeof cp.year === "number" ? cp.year : null,
    citedAuthors: (cp.authors ?? []).map((a: any) => a?.name).filter(Boolean).slice(0, 3),
    citedCitationCount: cp.citationCount ?? null,
    citedOpenAccessPdfUrl: strOrNull(cp.openAccessPdf?.url), // 빈 문자열은 null — 추천 후보 풀이 이 값을 수집 경로로 읽는다
    citedDoi: cp.externalIds?.DOI ?? null,
  };
}

/** 이 논문이 인용한 참고문헌 목록 (그래프 2.0 §3.1 — citation 엣지의 원천).
 * reception(인용자 샘플)과 달리 유한(~수십 개)하고 코퍼스 선배 논문을 확실히 포함한다. */
export async function s2References(s2Id: string): Promise<ReferenceItem[]> {
  // limit=1000 단일 페이지(페이지네이션 없음) — 그보다 긴 서베이는 꼬리가 잘리지만,
  // 코퍼스 내부 매칭 목적엔 충분하다 (기반 논문 인용은 목록 앞쪽에 몰림).
  const raw = await s2Get(
    `/paper/${s2Id}/references?fields=intents,isInfluential,citedPaper.paperId,citedPaper.externalIds,citedPaper.title,citedPaper.year,citedPaper.authors,citedPaper.citationCount,citedPaper.openAccessPdf&limit=1000`,
  );
  const data: any[] = raw?.data ?? [];
  return data.map(toReferenceItem).filter((r): r is ReferenceItem => r !== null);
}

/** 저자 상세(§2.2 지표) + S2 프로필 소속(저자 스펙 §3.1): affiliations·homepage는 S2가 주는 결정론 값이라 LLM 현 소속
 * (current_affiliation)·논문별 소속(paper_authors.affiliations — 그 논문 첫 쪽에 적힌 값, 기관 스펙 §15.1)과 provenance가
 * 다르다 — 컬럼도 s2_ 접두로 분리 저장한다. 날짜 없는 프로필 값이라 표시만 한다(기관 링크·이동·씨앗에 쓰지 않는다 — §15.1).
 * 트립와이어: fields 목록과 아래 매핑 키가 함께 바뀌어야 한다. */
export type AuthorDetails = {
  hIndex: number | null;
  paperCount: number | null;
  citationCount: number | null;
  affiliations: string[];
  homepage: string | null;
};

/** 저자 프로필 칸 — s2AuthorDetails·s2AuthorsBatch 한 벌(fields와 toAuthorDetails의 키가 함께 바뀐다). */
const AUTHOR_DETAIL_FIELDS = "hIndex,paperCount,citationCount,affiliations,homepage";
/** 저자 논문 칸 — 스냅숏 재료(toAuthorPaperSnap의 키와 함께 바뀐다). */
const AUTHOR_PAPER_FIELDS = "paperId,title,year,venue,citationCount,externalIds";

function toAuthorDetails(raw: any): AuthorDetails {
  return {
    hIndex: raw.hIndex ?? null,
    paperCount: raw.paperCount ?? null,
    citationCount: raw.citationCount ?? null,
    affiliations: Array.isArray(raw.affiliations) ? raw.affiliations.filter((x: unknown): x is string => typeof x === "string") : [],
    homepage: typeof raw.homepage === "string" && raw.homepage ? raw.homepage : null,
  };
}

export async function s2AuthorDetails(authorId: string): Promise<AuthorDetails | null> {
  const raw = await s2Get(`/author/${authorId}?fields=${AUTHOR_DETAIL_FIELDS}`);
  return raw ? toAuthorDetails(raw) : null;
}

/** 저자 논문 1건 매핑 — toAuthorHarvest(묶음·한 명 한 벌)가 사용, 테스트는 이 순수 함수를 직접 찌른다(toReferenceItem 관례).
 * paperId·title 없으면 null(스냅샷 표에 제목 없는 행을 두지 않는다). */
export function toAuthorPaperSnap(raw: unknown): AuthorPaperSnap | null {
  const r = raw as any;
  if (!r?.paperId || !r?.title) return null;
  return {
    s2Id: r.paperId,
    arxivId: s2ArxivIdOf(r.externalIds?.ArXiv, r.openAccessPdf?.url),
    title: r.title,
    year: typeof r.year === "number" ? r.year : null,
    venue: r.venue || null,
    citationCount: typeof r.citationCount === "number" ? r.citationCount : null,
  };
}

/** `/author/batch` 한 번에 보내는 id 상한 — S2 한도(1,000) 안에서 우리가 쓰는 값. */
export const S2_AUTHOR_BATCH_MAX = 100;
/** 한 번에 받는 저자 논문 수의 합 상한 — S2 응답 상한 10MB를 넘지 않게(11-25 실측: 논문 1편 ≈ 320바이트 → 15,000편 ≈ 5MB). */
export const S2_AUTHOR_BATCH_PAPER_BUDGET = 15_000;
/** 논문 수를 아직 모르는 저자(처음 수확)를 묶음에 셀 때의 값. */
const AUTHOR_PAPERS_UNKNOWN = 1000;

/** 저자 한 명의 수확 — 프로필 칸 + 논문 목록. truncated = 받은 목록이 S2가 말한 논문 수보다 짧다(꼬리가 빠졌을 수 있다 — 검증기의 겹침 판정이
 *  "판정 불가"로 읽고 교정 사전 확인 (iii)이 본다). 11-25 실측: 대상 첫 묶음 73명 모두 목록 길이 = 논문 수(옛 규칙 "목록 = 1000"과 같은 판정). */
export type AuthorHarvest = { details: AuthorDetails; items: AuthorPaperSnap[]; truncated: boolean };

/** 프로필 칸 + 논문 목록(가공 전) → AuthorHarvest — 묶음(s2AuthorsBatch)·한 명(s2AuthorHarvest) 한 벌: 같은 매핑·같은 잘림 규칙. */
function toAuthorHarvest(details: AuthorDetails, rawPapers: readonly unknown[]): AuthorHarvest {
  return {
    details,
    items: rawPapers.map(toAuthorPaperSnap).filter((p): p is AuthorPaperSnap => p !== null),
    truncated: details.paperCount != null && rawPapers.length < details.paperCount,
  };
}

/** 저자들을 묶음으로 나눈다 — 묶음마다 id 수 ≤ S2_AUTHOR_BATCH_MAX · 아는 논문 수의 합 ≤ S2_AUTHOR_BATCH_PAPER_BUDGET(혼자 넘는 저자는 혼자). 순서는 그대로. */
export function chunkAuthorsForBatch<T extends { paperCount: number | null }>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let sum = 0;
  for (const it of items) {
    const n = it.paperCount ?? AUTHOR_PAPERS_UNKNOWN;
    if (cur.length > 0 && (cur.length >= S2_AUTHOR_BATCH_MAX || sum + n > S2_AUTHOR_BATCH_PAPER_BUDGET)) {
      out.push(cur);
      cur = [];
      sum = 0;
    }
    cur.push(it);
    sum += n;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * 저자 묶음 수확(2026-11-25 — S2 429: 저자마다 프로필 · 논문 목록 두 번이던 것을 묶음 한 번으로). `POST /author/batch?fields=…,papers.…` {ids} — 프로필 칸과
 * 논문 목록을 함께 준다(11-25 실측: 논문 634편 저자도 634편 그대로 · 75명 한 묶음 1.5MB — 응답 상한 10MB는 chunkAuthorsForBatch가 지킨다). 응답은 요청
 * 순서의 배열이고 답이 없는 id는 null — 지도에서 빠진다. null은 "S2가 모른다"가 아니다: S2는 합쳐진 옛 저자 id를 묶음에서는 null로 주고 한 명
 * 조회에서는 합친 저자로 답한다(11-25 실측 75명 중 2명) — 호출자가 그 id만 s2AuthorHarvest로 다시 묻는다. 배열이 아니면 던진다(전부 "답 없음"으로
 * 읽으면 안 된다 — s2PaperMetaBatch와 같은 이유).
 */
export async function s2AuthorsBatch(ids: readonly string[]): Promise<Map<string, AuthorHarvest>> {
  const out = new Map<string, AuthorHarvest>();
  if (ids.length === 0) return out;
  const fields = `${AUTHOR_DETAIL_FIELDS},${AUTHOR_PAPER_FIELDS.split(",").map((f) => `papers.${f}`).join(",")}`;
  const raw = await s2Post(`/author/batch?fields=${fields}`, { ids });
  if (!Array.isArray(raw)) throw new Error("S2 author batch 응답이 배열이 아니다");
  raw.forEach((a: any, i: number) => {
    if (!a || i >= ids.length) return;
    out.set(ids[i], toAuthorHarvest(toAuthorDetails(a), Array.isArray(a.papers) ? a.papers : []));
  });
  return out;
}

/**
 * 저자 한 명 수확 — 묶음이 답하지 못한 id만(harvestAuthorProfiles). 상세(s2AuthorDetails — 합쳐진 옛 id도 따라간다) → 논문 목록
 * `/author/{id}/papers` limit=1000 단일 페이지(s2References 관례 — `/author/{id}?fields=papers.…`는 500편에서 자른다, 11-25 실측 797 → 500).
 * 상세가 404면 null(목록은 부르지 않는다 — S2가 정말 모른다). 매핑·잘림 규칙은 묶음과 한 벌(toAuthorHarvest).
 */
export async function s2AuthorHarvest(authorId: string): Promise<AuthorHarvest | null> {
  const details = await s2AuthorDetails(authorId);
  if (!details) return null;
  const raw = await s2Get(`/author/${authorId}/papers?fields=${AUTHOR_PAPER_FIELDS}&limit=1000`);
  return toAuthorHarvest(details, raw?.data ?? []);
}

/** s2ByArxivId와 동형 — Task 6 harvest가 /paper/{s2Id}?fields=FIELDS 소비 예정. */
export async function s2ById(s2Id: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/${s2Id}?fields=${FIELDS}`);
  return raw ? toPaperMeta(raw) : null;
}

// ─── 추천 후보(2026-10-21 추천 스펙 §2) — 서재 밖 논문 한 편의 얇은 서지 ───────────────────────────────
const S2_REC_BASE = "https://api.semanticscholar.org/recommendations/v1";
/** 후보에 필요한 칸만 — 초록(임베딩 재료)·연도·인용 수(속도 재료)·arXiv·공개 PDF(수집 경로 둘)·1저자(다양성). */
const CANDIDATE_FIELDS = "title,abstract,year,citationCount,externalIds,authors,openAccessPdf";
const REC_FIELDS = "paperId,title,year,citationCount,externalIds,authors,openAccessPdf";

export type S2CandidatePaper = {
  s2Id: string;
  title: string | null;
  abstract: string | null;
  year: number | null;
  citationCount: number | null;
  arxivId: string | null;
  firstAuthor: string | null;
  /** S2 openAccessPdf.url — arXiv가 없어도 이것으로 수집한다(collectPaper). 매퍼는 늘 채운다(선택 칸은 가짜 deps 편의 — 없음 = null). */
  openAccessPdfUrl?: string | null;
};

const strOrNull = (x: unknown) => (typeof x === "string" && x.trim() !== "" ? x : null);
const numOrNull = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** S2 논문 객체(paperId 필수) → 후보 서지. 빈 문자열은 null. */
export function toCandidatePaper(raw: any): S2CandidatePaper | null {
  if (!raw || typeof raw.paperId !== "string" || raw.paperId === "") return null;
  const first = Array.isArray(raw.authors) ? raw.authors[0] : null;
  return {
    s2Id: raw.paperId,
    title: strOrNull(raw.title),
    abstract: strOrNull(raw.abstract),
    year: numOrNull(raw.year),
    citationCount: numOrNull(raw.citationCount),
    arxivId: s2ArxivIdOf(raw.externalIds?.ArXiv, raw.openAccessPdf?.url),
    firstAuthor: strOrNull(first?.name),
    openAccessPdfUrl: strOrNull(raw.openAccessPdf?.url),
  };
}

/** 후보 한 편의 상세(초록 포함) — `/paper/{s2Id}`. 404면 null. 관문·재시도는 s2Get 그대로. */
export async function s2PaperForRecommend(s2Id: string): Promise<S2CandidatePaper | null> {
  const raw = await s2Get(`/paper/${s2Id}?fields=${CANDIDATE_FIELDS}`);
  return raw ? toCandidatePaper({ paperId: s2Id, ...raw }) : null;
}

/** S2 추천 API — 한 논문과 비슷한 논문(`/recommendations/v1/papers/forpaper/{s2Id}`, 키 불필요). 관문·재시도·키는 s2Get과 같다(경로만 다르다).
 *  404(S2가 모르는 논문)면 빈 목록. */
export async function s2RecommendForPaper(s2Id: string, limit: number): Promise<S2CandidatePaper[]> {
  const raw = await s2Get(`/papers/forpaper/${s2Id}?limit=${limit}&fields=${REC_FIELDS}`, S2_REC_BASE);
  const list: any[] = Array.isArray(raw?.recommendedPapers) ? raw.recommendedPapers : [];
  return list.map(toCandidatePaper).filter((p): p is S2CandidatePaper => p !== null);
}

/** `/paper/batch` 한 번에 보낼 수 있는 id 상한(S2 Graph API — 500). */
export const S2_BATCH_MAX = 500;

/** 인용 수 묶음 한 편의 사실 — 인용 수(속도 재료)·영향력 인용 수(지도 빛살 재료 — 인용 수 스냅숏 잡이 쓴다)와 수집 경로 둘(arXiv·공개 PDF).
 *  응답에 없던 칸은 null. */
export type S2BatchFacts = {
  citationCount: number | null; influentialCitationCount: number | null; arxivId: string | null; openAccessPdfUrl: string | null;
};

/** `/paper/batch` 응답(요청 순서의 배열 — 모르는 id는 null) → 요청 id → 사실. 응답이 null인 id·네 칸이 다 비는 편은 빠진다.
 *  요청한 id로 적는다(S2가 정본 id로 바꿔 돌려줘도 후보 행의 키는 요청 id다). */
export function toBatchFacts(list: readonly any[], ids: readonly string[]): Map<string, S2BatchFacts> {
  const out = new Map<string, S2BatchFacts>();
  list.forEach((p, i) => {
    if (i >= ids.length || !p || typeof p !== "object") return;
    const f: S2BatchFacts = {
      citationCount: numOrNull(p.citationCount), influentialCitationCount: numOrNull(p.influentialCitationCount),
      arxivId: s2ArxivIdOf(p.externalIds?.ArXiv, p.openAccessPdf?.url), openAccessPdfUrl: strOrNull(p.openAccessPdf?.url),
    };
    if (f.citationCount != null || f.influentialCitationCount != null || f.arxivId != null || f.openAccessPdfUrl != null) out.set(ids[i], f);
  });
  return out;
}

/**
 * 인용 수 묶음 갱신(2026-10-21 추천 2묶음 D) — `POST /paper/batch?fields=citationCount,influentialCitationCount,externalIds,openAccessPdf` {ids}.
 * 같은 호출로 arXiv·공개 PDF도 받는다(0071 — 상세를 이미 받은 후보도 매주 수집 경로가 갱신된다). 영향력 인용 수는 인용 수 스냅숏 잡
 * (citations.snapshot — src/ingest/citation-history.ts snapshotCitationCounts)이 쓴다(2026-10-23 혜성 3묶음). 응답 해석은 toBatchFacts.
 * ids가 S2_BATCH_MAX를 넘으면 던진다(나누는 것은 호출자 — 호출 수를 예산에 세려고).
 */
export async function s2CitationCountsBatch(ids: readonly string[]): Promise<Map<string, S2BatchFacts>> {
  if (ids.length > S2_BATCH_MAX) throw new Error(`S2 batch는 ${S2_BATCH_MAX}개까지(${ids.length})`);
  if (ids.length === 0) return new Map();
  const raw = await s2Post("/paper/batch?fields=citationCount,influentialCitationCount,externalIds,openAccessPdf", { ids });
  return toBatchFacts(Array.isArray(raw) ? raw : [], ids);
}

/**
 * 논문 묶음 조회(2026-11-19 실린 해 백필) — `POST /paper/batch?fields=FIELDS` {ids}. 한 편씩 부르는 s2ById·s2ByArxivId와 **같은 칸(FIELDS)·같은
 * 해석(toPaperMeta)**이라 같은 사실을 준다 — 나르는 방법만 다르다(편마다 1초 간격을 두고 429를 겹겹이 받는 대신 한 번). ids = S2 id 또는
 * "arXiv:…". 응답은 요청 순서의 배열(모르는 id는 null) → 요청 id → PaperMeta(null = S2가 모름). 배열이 아니면 던진다(호출자가 한 편씩으로
 * 돌아가게 — 전부 "모름"으로 읽으면 안 된다). ids가 S2_BATCH_MAX를 넘으면 던진다(나누는 것은 호출자).
 */
export async function s2PaperMetaBatch(ids: readonly string[]): Promise<Map<string, PaperMeta | null>> {
  if (ids.length > S2_BATCH_MAX) throw new Error(`S2 batch는 ${S2_BATCH_MAX}개까지(${ids.length})`);
  const out = new Map<string, PaperMeta | null>();
  if (ids.length === 0) return out;
  const raw = await s2Post(`/paper/batch?fields=${FIELDS}`, { ids });
  if (!Array.isArray(raw)) throw new Error("S2 batch 응답이 배열이 아니다");
  ids.forEach((id, i) => out.set(id, raw[i] ? toPaperMeta(raw[i]) : null));
  return out;
}

/** 검색 원천 한 번에 받는 수(2026-10-21 추천 스펙 §5b "상위 20편"). */
export const S2_SEARCH_LIMIT = 20;
/** 검색 원천의 칸 — 초록이 응답에 와서 상세 호출 없이 바로 임베딩한다(1저자는 받지 않는다 — 브리프 2묶음 A 그대로). */
const SEARCH_FIELDS = "paperId,title,year,citationCount,externalIds,abstract,openAccessPdf";

/**
 * 탐색 원천 "검색"(2026-10-21 추천 스펙 §5b · 2묶음 A) — 과제 중심의 이름(label)으로 최근 2년(yearFrom~yearFrom+1) 논문을 찾는다
 * (`/paper/search` — 관련도 순, 상위 S2_SEARCH_LIMIT). 관문·재시도·키는 s2Get 그대로. 404·data 없음이면 빈 목록.
 */
export async function s2SearchRecent(label: string, yearFrom: number): Promise<S2CandidatePaper[]> {
  const raw = await s2Get(
    `/paper/search?query=${encodeURIComponent(label)}&year=${yearFrom}-${yearFrom + 1}&fields=${SEARCH_FIELDS}&limit=${S2_SEARCH_LIMIT}`,
  );
  const list: any[] = Array.isArray(raw?.data) ? raw.data : [];
  return list.map(toCandidatePaper).filter((p): p is S2CandidatePaper => p !== null);
}

/** 인용 목록 첫 쪽의 크기 — S2 `/paper/{id}/citations`는 **최신순**(인용한 논문의 날짜 내림차순 — 2026-11-25 실측)이라 이 쪽은 "최근에 나온 인용 논문
 *  N편"이다. 출력 문장 수(limit — harvest.ts RECEPTION_LIMIT)와 별개. 피인용 탭 머리말이 이 값으로 표본을 말한다(page.tsx → cited-by-tab). */
export const S2_CITATIONS_PAGE = 100;

/** 인용 논문들이 본문에서 이 논문을 언급한 문장(컨텍스트)을 수집한다 — 첫 쪽(S2_CITATIONS_PAGE편, 최신순) 안에서 영향력 있는 인용 먼저.
 *  피인용이 아주 많은 논문은 첫 쪽이 막 나온 논문뿐이라 S2가 문장을 아직 못 뽑아 비어 올 수 있다(11-25 실측: Attention 0/100). */
export async function s2CitationContexts(s2Id: string, limit: number): Promise<ReceptionItem[]> {
  const raw = await s2Get(
    `/paper/${s2Id}/citations?fields=contexts,intents,isInfluential,citingPaper.paperId,citingPaper.title,citingPaper.externalIds&limit=${S2_CITATIONS_PAGE}`,
  );
  const data: any[] = raw?.data ?? [];
  data.sort((a, b) => Number(b.isInfluential) - Number(a.isInfluential));
  const items: ReceptionItem[] = [];
  for (const c of data) {
    for (const ctx of c.contexts ?? []) {
      if (!ctx?.trim()) continue;
      const arxiv = s2ArxivIdOf(c.citingPaper?.externalIds?.ArXiv, null);
      items.push({
        source: "s2_context",
        text: ctx,
        intent: c.intents?.[0] ?? null,
        isInfluential: !!c.isInfluential,
        citingTitle: c.citingPaper?.title ?? null,
        citingS2Id: c.citingPaper?.paperId ?? null,
        citingArxivId: arxiv ?? null,
        url: arxiv ? `https://arxiv.org/abs/${arxiv}` : null,
      });
      if (items.length >= limit) return items;
    }
  }
  return items;
}
