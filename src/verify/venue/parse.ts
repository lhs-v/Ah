/**
 * 출처 verdict 파서(2026-10-04 인박스 스펙 §7 verify.venue) — **던지지 않고 빈손(null) 착지**(verifier.ts 파서 계약).
 * ctx.venueIds = 프롬프트에 실은 기존 출처 id(slug) 목록 — 팩토리가 클로저로 닫는다(벤치마크 vocabSlugs와 같은 화이트리스트 관례).
 *
 * 읽는 것: { verdict, venueId?, newVenue?, year?, note?, url?, reason }.
 *   · 공통: verdict ∈ {assigned, unpublished, unsure} · reason(비지 않은 문자열 — 앞뒤 공백을 걷고 VENUE_REASON_MAX자로 자른다,
 *     인용·벤치마크 검증기와 같은 상한) — 아니면 null.
 *   · url: http(s) URL만. assigned는 **필수**(근거 없는 지정은 버린다 — null), 나머지는 있으면 싣고 형식이 틀리면 버린다(null 아님).
 *   · assigned: venueId가 목록 안이면 기존 출처(newVenue는 무시) — 대소문자를 가리지 않고 목록의 slug로 맞춘다. 목록 밖 venueId에
 *     newVenue도 없으면 null. newVenue는 약칭(비지 않음 · VENUE_SHORT_MAX자 이하)·종류(VenueKind 어휘 — 밖이면 null)·정식 이름(선택 —
 *     없으면 약칭). 약칭 끝에 4자리 연도가 붙어 있으면("NeurIPS 2023") 떼어 내고, year가 비어 있으면 그 연도를 year로 옮긴다(프롬프트가
 *     "약칭에 연도를 넣지 마라"를 말하지만 어기면 연도별 출처 행이 생긴다).
 *     year는 null/없음 또는 정수(숫자 문자열 "2023"도 받는다) VENUE_YEAR_MIN..(올해 + 1) — 범위 밖·숫자 아닌 값은 지정 전체를 버린다
 *     (연도가 틀린 지정은 믿을 수 없다).
 *     note는 VENUE_NOTE_MAX자 이하 문자열만(아니면 null — 선택 칸이라 지정은 살린다).
 */
import { extractJson } from "@/notes/types";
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

function urlOf(v: unknown): string | null {
  const s = str(v);
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    new URL(s); // 형식 확인만(호스트 없는 "https://" 등은 던진다)
    return s;
  } catch {
    return null;
  }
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

/** 약칭 끝의 4자리 연도("NeurIPS 2023"·"ICML-2024"·"ICLR2025")를 떼어 낸다. 떼고 남는 것이 없으면 그대로. */
export function splitShortNameYear(shortName: string): { shortName: string; year: number | null } {
  const m = /^(.*?)[\s'’_-]*((?:19|20)\d{2})$/.exec(shortName.trim());
  if (!m || m[1].trim() === "") return { shortName: shortName.trim(), year: null };
  return { shortName: m[1].trim(), year: Number(m[2]) };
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
