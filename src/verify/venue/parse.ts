/**
 * 출처 verdict 파서(2026-10-04 인박스 스펙 §7 verify.venue) — **던지지 않고 빈손(null) 착지**(verifier.ts 파서 계약).
 * ctx.venueIds = 프롬프트에 실은 기존 출처 id(slug) 목록 — 팩토리가 클로저로 닫는다(벤치마크 vocabSlugs와 같은 화이트리스트 관례).
 *
 * 읽는 것: { verdict, venueId?, newVenue?, year?, note?, url?, reason }.
 *   · 공통: verdict ∈ {assigned, unpublished, unsure} · reason(비지 않은 문자열 — 앞뒤 공백을 걷고 VENUE_REASON_MAX자로 자른다,
 *     인용·벤치마크 검증기와 같은 상한) — 아니면 null.
 *   · url: 공개 http(s) URL만(src/verify/http-check.ts isPublicHttpUrl — 사설·로컬 주소는 형식 위반과 같다). assigned는 **필수**(근거 없는
 *     지정은 버린다 — null), 나머지는 있으면 싣고 형식이 틀리거나 사설 주소면 URL만 버린다(답은 null 아님).
 *   · assigned: venueId가 목록 안이면 기존 출처(newVenue는 무시) — 대소문자를 가리지 않고 목록의 slug로 맞춘다. 목록 밖 venueId에
 *     newVenue도 없으면 null. newVenue는 약칭(비지 않음 · VENUE_SHORT_MAX자 이하)·종류(VenueKind 어휘 — 밖이면 null)·정식 이름(선택 —
 *     없으면 약칭). 약칭 끝에 연도가 붙어 있으면("NeurIPS 2023"·"AAAI'24" — splitShortNameYear) 떼어 내고, year가 비어 있으면 그 연도를 year로 옮긴다(프롬프트가
 *     "약칭에 연도를 넣지 마라"를 말하지만 어기면 연도별 출처 행이 생긴다).
 *     year는 null/없음 또는 정수(숫자 문자열 "2023"도 받는다) VENUE_YEAR_MIN..(올해 + 1) — 범위 밖·숫자 아닌 값은 지정 전체를 버린다
 *     (연도가 틀린 지정은 믿을 수 없다).
 *     note는 VENUE_NOTE_MAX자 이하 문자열만(아니면 null — 선택 칸이라 지정은 살린다).
 */
import { extractJson } from "@/notes/types";
import { isPublicHttpUrl } from "@/verify/http-check";
import type { VenueKind } from "@/ingest/venues";

export const VENUE_VERDICTS = ["assigned", "unpublished", "unsure"] as const;
export type VenueVerdictKind = (typeof VENUE_VERDICTS)[number];
const VENUE_KINDS: readonly VenueKind[] = ["conference", "journal", "workshop", "other"];

export const VENUE_SHORT_MAX = 40;
export const VENUE_NOTE_MAX = 40;
export const VENUE_YEAR_MIN = 1950;
/** 사유 길이 상한(인용 CITATION_REASON_MAX·벤치마크 reason slice와 같은 값). */
export const VENUE_REASON_MAX = 300;

export type VenuePick =
  | { kind: "existing"; id: string }
  | { kind: "new"; shortName: string; name: string; venueKind: VenueKind };

export type VenueVerdict =
  | { verdict: "assigned"; venue: VenuePick; year: number | null; note: string | null; url: string; reason: string }
  | { verdict: "unpublished" | "unsure"; url: string | null; reason: string };

export type ParseVenueVerdictCtx = { venueIds: readonly string[]; now?: Date };

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** 답의 URL — http(s)이고 공개 주소일 때만(isPublicHttpUrl — 실측 관문과 한 벌). 사설·로컬 주소는 실측해 봐야 열리지 않아(관문이 막는다)
 *  재시도로 호출만 더 쓴다 — 여기서 미리 버린다. 형식이 틀린 URL(호스트 없는 "https://" 등)도 관문이 거른다. */
function urlOf(v: unknown): string | null {
  const s = str(v);
  if (!/^https?:\/\//i.test(s)) return null;
  return isPublicHttpUrl(s) ? s : null;
}

/** 연도 칸 — 정수 또는 정수 문자열. 없음(null·undefined·빈 문자열) = null, 읽을 수 없는 값 = NaN(호출자가 버린다). */
function yearOf(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isInteger(v) ? v : NaN;
  if (typeof v === "string") {
    const s = v.trim();
    if (s === "" || s.toLowerCase() === "null") return null;
    return /^\d{4}$/.test(s) ? Number(s) : NaN;
  }
  return NaN;
}

/** 두 자리 연도의 세기 경계 — 이 값 이상이면 19YY, 아래면 20YY(VENUE_YEAR_MIN 1950과 맞춘다). */
const TWO_DIGIT_CENTURY_PIVOT = 50;

/**
 * 약칭 끝의 연도를 떼어 낸다. 4자리("NeurIPS 2023"·"ICML-2024"·"ICLR2025")와 **구분자가 앞에 붙은** 2자리("AAAI'24"·"NeurIPS '23"·
 * "ICML-24" — 20YY, TWO_DIGIT_CENTURY_PIVOT 이상이면 19YY). 2자리는 구분자(아포스트로피·공백·하이픈·밑줄)가 있어야 뗀다 — 붙어 쓴
 * 숫자("S4"·"T5"류 이름의 꼬리)를 연도로 오독하지 않게. 떼고 남는 것이 없으면 그대로.
 */
export function splitShortNameYear(shortName: string): { shortName: string; year: number | null } {
  const s = shortName.trim();
  const m4 = /^(.*?)[\s'’_-]*((?:19|20)\d{2})$/.exec(s);
  if (m4 && m4[1].trim() !== "") return { shortName: m4[1].trim(), year: Number(m4[2]) };
  const m2 = /^(.*?)(?:\s*['’]\s*|[\s_-]+)(\d{2})$/.exec(s);
  if (m2 && m2[1].trim() !== "") {
    const yy = Number(m2[2]);
    return { shortName: m2[1].trim(), year: (yy >= TWO_DIGIT_CENTURY_PIVOT ? 1900 : 2000) + yy };
  }
  return { shortName: s, year: null };
}

/** 출처가 아닌 곳의 머리 낱말(첫 낱말이 이것이면 출처가 아니다):
 *  · 프리프린트 저장소 — "CoRR abs/…"(DBLP가 arXiv 전용 논문에 붙이는 표기)·"SSRN Electronic Journal"·"HAL"·"OSF Preprints"·"Preprints.org"·
 *    "Zenodo"·"OpenReview.net"
 *  · 코드 저장소·논문 색인·SNS — "GitHub"·"Hugging Face"(Papers 포함)·"DBLP"·"ResearchGate"·"YouTube"·"Twitter". */
const NON_VENUE_HEAD_WORDS = new Set([
  "corr", "openreview", "ssrn", "hal", "zenodo", "osf", "preprints", "researchsquare",
  "github", "huggingface", "dblp", "researchgate", "youtube", "twitter",
]);
/** 낱말을 붙인 꼴의 접두(slug "researchsquare"·"openreviewnet"·"paperswithcode"·"googlescholar" 등 — 두 낱말 이름도 여기서 잡는다). */
const NON_VENUE_PREFIXES = [
  "arxiv", "openreview", "ssrn", "researchsquare", "zenodo", "preprintsorg", "osfio", "osfpreprints",
  "huggingface", "hfco", "paperswithcode", "semanticscholar", "googlescholar", "scholargoogle", "academiaedu", "mediumcom", "xcom",
];
/** 낱말 전체가 이것일 때만(일반 낱말이라 접두로 보면 오독한다 — "X-Ray Spectrometry"·"Medium Ævum"). */
const NON_VENUE_EXACT = new Set(["x", "medium"]);

/**
 * 출처(게재처)가 아닌 곳인가(인박스 스펙 §7 verify.venue — 거기에만 있으면 게재처가 없다). 이름·약칭·slug 무엇이든 받고 대소문자·구두점을
 * 무시한다(낱말 = 영숫자 덩어리). 출처가 아닌 곳 =
 *   · 프리프린트 저장소 — …rxiv로 끝나는 낱말(arXiv·bioRxiv·medRxiv·ChemRxiv·TechRxiv·PsyArXiv…) · CoRR·OpenReview·SSRN·HAL·Zenodo·OSF·
 *     Preprints·ResearchSquare
 *   · 코드 저장소·논문 색인·SNS·블로그 — GitHub·Hugging Face(Papers)·Papers with Code·Semantic Scholar·ResearchGate·Google Scholar·DBLP·
 *     Academia.edu·YouTube·Twitter/X·Medium · "blog"가 든 낱말(OpenAI Blog·blogspot …)
 * 첫 낱말(NON_VENUE_HEAD_WORDS)·붙여 쓴 꼴의 접두(NON_VENUE_PREFIXES)·전체 일치(NON_VENUE_EXACT)로 본다. 첫 낱말만 보는 이유: "corr"·"hal"로
 * **시작하는** 다른 이름(Corrosion Science·Halifax …)을 오독하지 않게.
 */
export function isNonVenueSource(nameOrSlug: string): boolean {
  const words = nameOrSlug.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== "");
  if (words.length === 0) return false;
  if (words.some((w) => w.endsWith("rxiv") || w.includes("blog"))) return true;
  if (NON_VENUE_HEAD_WORDS.has(words[0])) return true;
  const compact = words.join("");
  if (NON_VENUE_EXACT.has(compact)) return true;
  return NON_VENUE_PREFIXES.some((p) => compact.startsWith(p));
}

export function parseVenueVerdict(raw: string, ctx: ParseVenueVerdictCtx): VenueVerdict | null {
  let j: unknown;
  try {
    j = extractJson(raw);
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  const verdict = o.verdict;
  const reason = str(o.reason).slice(0, VENUE_REASON_MAX);
  if (typeof verdict !== "string" || !(VENUE_VERDICTS as readonly string[]).includes(verdict) || reason === "") return null;
  const url = urlOf(o.url);
  if (verdict !== "assigned") return { verdict: verdict as "unpublished" | "unsure", url, reason };

  if (url == null) return null; // 근거 없는 지정
  let year = yearOf(o.year);
  if (Number.isNaN(year)) return null;
  let venue: VenuePick | null = null;
  const idRaw = str(o.venueId).toLowerCase();
  const id = idRaw === "" ? undefined : ctx.venueIds.find((v) => v.toLowerCase() === idRaw);
  if (id !== undefined) {
    venue = { kind: "existing", id };
  } else if (o.newVenue != null && typeof o.newVenue === "object" && !Array.isArray(o.newVenue)) {
    const nv = o.newVenue as Record<string, unknown>;
    const split = splitShortNameYear(str(nv.shortName));
    const venueKind = nv.kind;
    if (split.shortName === "" || split.shortName.length > VENUE_SHORT_MAX) return null;
    if (typeof venueKind !== "string" || !(VENUE_KINDS as readonly string[]).includes(venueKind)) return null;
    if (year == null && split.year != null) year = split.year; // 약칭에 붙은 연도를 게재 연도로
    venue = { kind: "new", shortName: split.shortName, name: str(nv.name) || split.shortName, venueKind: venueKind as VenueKind };
  }
  if (venue == null) return null;

  if (year != null) {
    const maxYear = (ctx.now ?? new Date()).getFullYear() + 1;
    if (year < VENUE_YEAR_MIN || year > maxYear) return null;
  }
  const noteRaw = str(o.note);
  const note = noteRaw !== "" && noteRaw.length <= VENUE_NOTE_MAX && noteRaw.toLowerCase() !== "null" ? noteRaw : null;
  return { verdict: "assigned", venue, year, note, url, reason };
}
