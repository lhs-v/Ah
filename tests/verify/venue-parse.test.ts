// 출처 verdict 파서(2026-10-04 인박스 스펙 §7 verify.venue) — 던지지 않고 빈손(null) 착지 · 기존 출처는 프롬프트에 실은 id만 ·
// assigned는 근거 URL 필수 · 새 출처는 약칭·종류 어휘 · 연도 범위 · 비고는 선택.
import { describe, it, expect } from "vitest";
import { parseVenueVerdict } from "@/verify/venue/parse";

const ctx = { venueIds: ["icml", "neurips"], now: new Date("2026-10-04T00:00:00Z") };
const j = (o: unknown) => JSON.stringify(o);
const base = { verdict: "assigned", venueId: "icml", year: 2023, note: "oral", url: "https://icml.cc/virtual/2023/poster/1", reason: "accepted 목록에 있다" };

describe("parseVenueVerdict", () => {
  it("assigned + 기존 출처(목록 id) · 연도 · 비고 · URL · 사유 — 앞뒤 잡음이 있어도 JSON을 찾는다", () => {
    expect(parseVenueVerdict(`결과:\n${j(base)}\n끝`, ctx)).toEqual({
      verdict: "assigned", venue: { kind: "existing", id: "icml" }, year: 2023, note: "oral", url: base.url, reason: "accepted 목록에 있다",
    });
  });
  it("assigned + 새 출처(약칭·정식 이름·종류) — 목록 id가 있으면 그쪽이 이긴다 · 정식 이름이 없으면 약칭", () => {
    const nv = { ...base, venueId: null, newVenue: { shortName: "TMLR", name: "Transactions on Machine Learning Research", kind: "journal" }, year: null, note: null };
    expect(parseVenueVerdict(j(nv), ctx)).toMatchObject({ venue: { kind: "new", shortName: "TMLR", name: "Transactions on Machine Learning Research", venueKind: "journal" }, year: null, note: null });
    expect(parseVenueVerdict(j({ ...nv, newVenue: { shortName: "TMLR", kind: "journal" } }), ctx)).toMatchObject({ venue: { name: "TMLR" } });
    expect(parseVenueVerdict(j({ ...nv, venueId: "neurips" }), ctx)).toMatchObject({ venue: { kind: "existing", id: "neurips" } });
  });
  it("unpublished·unsure — URL은 선택(형식이 틀리면 버리되 답은 산다)", () => {
    expect(parseVenueVerdict(j({ verdict: "unpublished", reason: "프리프린트뿐" }), ctx)).toEqual({ verdict: "unpublished", url: null, reason: "프리프린트뿐" });
    expect(parseVenueVerdict(j({ verdict: "unsure", reason: "두 학회", url: "ftp://x" }), ctx)).toEqual({ verdict: "unsure", url: null, reason: "두 학회" });
    expect(parseVenueVerdict(j({ verdict: "unsure", reason: "r", url: "https://dblp.org/x" }), ctx)).toMatchObject({ url: "https://dblp.org/x" });
  });
  it("빈손(null): JSON 아님 · 배열 · verdict 어휘 밖 · 사유 없음 · assigned에 URL 없음 · 목록 밖 id에 새 출처 없음 · 새 출처 종류 어휘 밖·약칭 없음 · 연도 범위 밖", () => {
    expect(parseVenueVerdict("JSON 아님", ctx)).toBeNull();
    expect(parseVenueVerdict(j(["assigned"]), ctx)).toBeNull(); // 객체가 아니다(extractJson은 배열 안의 첫 객체를 꺼낸다 — 그것은 받는다)
    expect(parseVenueVerdict(j({ ...base, verdict: "maybe" }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, reason: " " }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, url: null }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, url: "icml.cc/x" }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, venueId: "iclr" }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, venueId: null, newVenue: { shortName: "X", kind: "magazine" } }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, venueId: null, newVenue: { shortName: "", kind: "journal" } }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, year: 2028 }), ctx)).toBeNull(); // 올해 + 1(2027) 넘음
    expect(parseVenueVerdict(j({ ...base, year: "2023" }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, year: 1900 }), ctx)).toBeNull();
  });
  it("비고는 선택 — 너무 길거나 'null' 문자열이면 비고만 버린다", () => {
    expect(parseVenueVerdict(j({ ...base, note: "x".repeat(41) }), ctx)).toMatchObject({ note: null });
    expect(parseVenueVerdict(j({ ...base, note: "null" }), ctx)).toMatchObject({ note: null });
  });
});
