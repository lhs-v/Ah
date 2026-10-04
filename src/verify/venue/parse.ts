/**
 * 출처 verdict 파서(2026-10-04 인박스 스펙 §7 verify.venue) — **던지지 않고 빈손(null) 착지**(verifier.ts 파서 계약).
 * ctx.venueIds = 프롬프트에 실은 기존 출처 id(slug) 목록 — 팩토리가 클로저로 닫는다(벤치마크 vocabSlugs와 같은 화이트리스트 관례).
 *
 * 읽는 것: { verdict, venueId?, newVenue?, year?, note?, url?, reason }.
 *   · 공통: verdict ∈ {assigned, unpublished, unsure} · reason(비지 않은 문자열) — 아니면 null.
 *   · url: http(s) URL만. assigned는 **필수**(근거 없는 지정은 버린다 — null), 나머지는 있으면 싣고 형식이 틀리면 버린다(null 아님).
 *   · assigned: venueId가 목록 안이면 기존 출처(newVenue는 무시) — 목록 밖 venueId에 newVenue도 없으면 null. newVenue는 약칭(비지 않음 ·
 *     VENUE_SHORT_MAX자 이하)·종류(VenueKind 어휘 — 밖이면 null)·정식 이름(선택 — 없으면 약칭).
 *     year는 null/없음 또는 정수 VENUE_YEAR_MIN..(올해 + 1) — 범위 밖의 값은 지정 전체를 버린다(연도가 틀린 지정은 믿을 수 없다).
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
  const reason = str(o.reason);
  if (typeof verdict !== "string" || !(VENUE_VERDICTS as readonly string[]).includes(verdict) || reason === "") return null;
  const url = urlOf(o.url);
  if (verdict !== "assigned") return { verdict: verdict as "unpublished" | "unsure", url, reason };

  if (url == null) return null; // 근거 없는 지정
  let venue: VenuePick | null = null;
  const id = str(o.venueId);
  if (id !== "" && ctx.venueIds.includes(id)) {
    venue = { kind: "existing", id };
  } else if (o.newVenue != null && typeof o.newVenue === "object" && !Array.isArray(o.newVenue)) {
    const nv = o.newVenue as Record<string, unknown>;
    const shortName = str(nv.shortName);
    const venueKind = nv.kind;
    if (shortName === "" || shortName.length > VENUE_SHORT_MAX) return null;
    if (typeof venueKind !== "string" || !(VENUE_KINDS as readonly string[]).includes(venueKind)) return null;
    venue = { kind: "new", shortName, name: str(nv.name) || shortName, venueKind: venueKind as VenueKind };
  }
  if (venue == null) return null;

  let year: number | null = null;
  if (o.year != null) {
    const maxYear = (ctx.now ?? new Date()).getFullYear() + 1;
    if (typeof o.year !== "number" || !Number.isInteger(o.year) || o.year < VENUE_YEAR_MIN || o.year > maxYear) return null;
    year = o.year;
  }
  const noteRaw = str(o.note);
  const note = noteRaw !== "" && noteRaw.length <= VENUE_NOTE_MAX && noteRaw.toLowerCase() !== "null" ? noteRaw : null;
  return { verdict: "assigned", venue, year, note, url, reason };
}
