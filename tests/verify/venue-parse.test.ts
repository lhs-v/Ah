// 출처 verdict 파서(2026-10-04 인박스 스펙 §7 verify.venue) — 던지지 않고 빈손(null) 착지 · 기존 출처는 프롬프트에 실은 id만 ·
// assigned는 근거 URL 필수 · 새 출처는 약칭·종류 어휘 · 연도 범위 · 비고는 선택.
import { describe, it, expect } from "vitest";
import { VENUE_REASON_MAX, isNonVenueSource, parseVenueVerdict, splitShortNameYear } from "@/verify/venue/parse";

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
  it("사설·로컬 URL은 미리 버린다(실측 관문 isPublicHttpUrl과 한 벌 — 재시도로 호출을 더 쓰지 않게): assigned는 답째 빈손 · 나머지는 URL만", () => {
    for (const url of ["http://localhost:3000/x", "http://169.254.169.254/latest", "http://10.0.0.5/p", "http://nas/p", "http://pi.lan/p"]) {
      expect(parseVenueVerdict(j({ ...base, url }), ctx), url).toBeNull();
      expect(parseVenueVerdict(j({ verdict: "unsure", reason: "r", url }), ctx), url).toEqual({ verdict: "unsure", url: null, reason: "r" });
    }
    expect(parseVenueVerdict(j({ ...base, url: "https://openreview.net:8443/forum?id=x" }), ctx)).toMatchObject({ url: "https://openreview.net:8443/forum?id=x" });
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
    expect(parseVenueVerdict(j({ ...base, year: "twenty" }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, year: 2023.5 }), ctx)).toBeNull();
    expect(parseVenueVerdict(j({ ...base, year: 1900 }), ctx)).toBeNull();
  });
  it("관용(S4): venueId는 대소문자를 가리지 않고 목록의 slug로 맞춘다 · year는 숫자 문자열도 받는다", () => {
    expect(parseVenueVerdict(j({ ...base, venueId: "ICML", year: "2023" }), ctx)).toMatchObject({ venue: { kind: "existing", id: "icml" }, year: 2023 });
    expect(parseVenueVerdict(j({ ...base, year: "" }), ctx)).toMatchObject({ year: null });
  });
  it("새 약칭 끝의 연도(S3 ii): 떼어 내고 year가 비어 있으면 그리로 옮긴다 — year가 있으면 year가 이긴다", () => {
    const nv = (shortName: string, year: unknown) => j({ ...base, venueId: null, year, newVenue: { shortName, name: "Neural IPS", kind: "conference" } });
    expect(parseVenueVerdict(nv("NeurIPS 2023", null), ctx)).toMatchObject({ venue: { kind: "new", shortName: "NeurIPS" }, year: 2023 });
    expect(parseVenueVerdict(nv("ICLR-2024", 2025), ctx)).toMatchObject({ venue: { shortName: "ICLR" }, year: 2025 });
    expect(parseVenueVerdict(nv("COLM2024", null), ctx)).toMatchObject({ venue: { shortName: "COLM" }, year: 2024 });
    expect(parseVenueVerdict(nv("2023", null), ctx)).toMatchObject({ venue: { shortName: "2023" }, year: null }); // 떼면 빈 약칭 — 그대로
    expect(splitShortNameYear("3DV")).toEqual({ shortName: "3DV", year: null });
  });
  it("약칭 끝의 두 자리 연도 — 구분자가 앞에 있을 때만 떼어 20YY(50 이상이면 19YY)로 · 붙여 쓴 숫자는 이름의 일부", () => {
    expect(splitShortNameYear("AAAI'24")).toEqual({ shortName: "AAAI", year: 2024 });
    expect(splitShortNameYear("NeurIPS '23")).toEqual({ shortName: "NeurIPS", year: 2023 });
    expect(splitShortNameYear("ICML-24")).toEqual({ shortName: "ICML", year: 2024 });
    expect(splitShortNameYear("SIGIR’99")).toEqual({ shortName: "SIGIR", year: 1999 });
    expect(splitShortNameYear("S4")).toEqual({ shortName: "S4", year: null });
    expect(splitShortNameYear("ICLR24")).toEqual({ shortName: "ICLR24", year: null });
    expect(splitShortNameYear("'24")).toEqual({ shortName: "'24", year: null }); // 떼면 빈 약칭 — 그대로
    // 파서 경로: 비어 있는 year로 옮긴다(year가 있으면 그쪽이 이긴다)
    const nv = (shortName: string, year: number | null) =>
      j({ ...base, venueId: null, newVenue: { shortName, name: shortName, kind: "conference" }, year });
    expect(parseVenueVerdict(nv("AAAI'24", null), ctx)).toMatchObject({ venue: { shortName: "AAAI" }, year: 2024 });
    expect(parseVenueVerdict(nv("ICML-24", 2023), ctx)).toMatchObject({ venue: { shortName: "ICML" }, year: 2023 });
  });
  it("isNonVenueSource — 프리프린트 저장소(대소문자·구두점 무시 · 이름·약칭·slug 무엇이든) · 비슷하게 시작하는 다른 이름은 아니다", () => {
    for (const s of [
      "arXiv", "arxiv.org", "CoRR", "CoRR abs/2301.00001", "corr", "OpenReview.net", "openreviewnet", "SSRN Electronic Journal", "bioRxiv",
      "medRxiv", "ChemRxiv", "TechRxiv", "PsyArXiv", "Research Square", "researchsquare", "Preprints.org", "HAL", "hal-01234567",
      "Zenodo", "OSF Preprints", "osf.io",
    ]) expect(isNonVenueSource(s), s).toBe(true);
    for (const s of ["ICML", "NeurIPS", "Corrosion Science", "Halifax Workshop", "TMLR", "한국어만", "", "Transactions on ML Research"]) {
      expect(isNonVenueSource(s), s).toBe(false);
    }
  });
  it("isNonVenueSource — 코드 저장소·논문 색인·SNS·블로그도 출처가 아니다 · 일반 낱말과 겹치는 이름(X·Medium)은 전체가 그것일 때만", () => {
    for (const s of [
      "GitHub", "github.com", "github.io", "Hugging Face", "Hugging Face Papers", "huggingface.co", "hf.co", "Papers with Code", "paperswithcode",
      "Semantic Scholar", "ResearchGate", "Google Scholar", "scholar.google.com", "DBLP", "dblp.org", "Academia.edu", "YouTube", "Twitter",
      "X", "x.com", "Medium", "medium.com", "OpenAI Blog", "BAIR Blog", "someone.blogspot.com", "Google AI Blog",
    ]) expect(isNonVenueSource(s), s).toBe(true);
    for (const s of ["X-Ray Spectrometry", "Medium Aevum", "XAI Workshop", "Scholarly Communication", "Academia Sinica Workshop", "ICLR Blogpost Track"]) {
      expect(isNonVenueSource(s), s).toBe(s === "ICLR Blogpost Track"); // "blog"가 든 낱말은 보수적으로 출처 아님(ICLR 블로그 트랙도 — 사람이 정한다)
    }
  });
  it("사유는 앞뒤 공백을 걷고 300자로 자른다(S1)", () => {
    const r = parseVenueVerdict(j({ verdict: "unsure", reason: `  ${"가".repeat(400)}  ` }), ctx);
    expect(r?.reason).toHaveLength(VENUE_REASON_MAX);
    expect(VENUE_REASON_MAX).toBe(300);
  });
  it("비고는 선택 — 너무 길거나 'null' 문자열이면 비고만 버린다", () => {
    expect(parseVenueVerdict(j({ ...base, note: "x".repeat(41) }), ctx)).toMatchObject({ note: null });
    expect(parseVenueVerdict(j({ ...base, note: "null" }), ctx)).toMatchObject({ note: null });
  });
});
