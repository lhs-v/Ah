import { describe, it, expect } from "vitest";
import { suggestVenues, venueMatchTokens, isUnpublishedVenueTarget } from "@/ops/venue-confirm";
import { isVenueCandidate } from "@/ops/status-data";

const V = (shortName: string, slug: string, venueId = shortName) => ({ venueId, shortName, slug });

describe("isUnpublishedVenueTarget — isVenueCandidate의 여집합(정본 미연결 내)", () => {
  it("정본 연결됨 = 둘 다 false", () => {
    expect(isUnpublishedVenueTarget("vid", "NeurIPS")).toBe(false);
    expect(isVenueCandidate("vid", "NeurIPS")).toBe(false);
  });
  it("게재처 문자열 유의미 = candidate만 true(unpublished false)", () => {
    expect(isVenueCandidate(null, "NeurIPS")).toBe(true);
    expect(isUnpublishedVenueTarget(null, "NeurIPS")).toBe(false);
  });
  it("arXiv/빈 문자열 = unpublished만 true(candidate false)", () => {
    for (const v of ["", "  ", "arXiv", "arXiv.org", null]) {
      expect(isVenueCandidate(null, v)).toBe(false);
      expect(isUnpublishedVenueTarget(null, v)).toBe(true);
    }
  });
  it("정본 미연결이면 두 술어가 정확히 상호배타·전수 커버(합집합=전체)", () => {
    for (const v of ["NeurIPS", "arXiv", "", "Some Journal", "arxiv.org/abs/1234", null]) {
      const a = isVenueCandidate(null, v), b = isUnpublishedVenueTarget(null, v);
      expect(a && b).toBe(false); // 상호배타
      expect(a || b).toBe(true); // 전수(정본 미연결은 둘 중 하나)
    }
  });
});

describe("venueMatchTokens", () => {
  it("정규화 slug + 유의미 토큰(불용어·짧은 토큰 제외)", () => {
    const { norm, tokens } = venueMatchTokens("Proc. of NeurIPS 2020");
    expect(norm).toBe("procofneurips2020"); // venueSlug와 동일 정규화(연결)
    expect(tokens.has("neurips")).toBe(true);
    expect(tokens.has("2020")).toBe(true);
    expect(tokens.has("proc")).toBe(false); // 불용어
    expect(tokens.has("of")).toBe(false); // 짧음+불용어
  });
});

describe("suggestVenues", () => {
  const existing = [
    V("NeurIPS", "neurips"),
    V("ICML", "icml"),
    V("CVPR", "cvpr"),
  ];

  it("정규화 완전 일치 = exact", () => {
    const s = suggestVenues("NeurIPS", existing);
    expect(s[0]).toMatchObject({ slug: "neurips", match: "exact" });
  });

  it("접두 관계 = prefix (NeurIPS Workshop ↔ neurips)", () => {
    const s = suggestVenues("NeurIPS Workshop", existing);
    // norm = "neuripsworkshop", 기존 "neurips"가 접두 → prefix.
    const hit = s.find((x) => x.slug === "neurips");
    expect(hit?.match).toBe("prefix");
  });

  it("토큰 공유 = token (Conference on Computer Vision → cvpr 아님, 토큰 매칭만)", () => {
    // "Advances in ICML-style workshop" — icml 토큰 포함.
    const s = suggestVenues("ICML style workshop", existing);
    const hit = s.find((x) => x.slug === "icml");
    expect(hit).toBeTruthy();
  });

  it("정식명 원문이 기존 fullName 토큰 과반 공유 → token 제안(약칭 게재처 대응)", () => {
    // 원문이 정식명("Advances in NIPS 35")이라 slug는 안 맞지만 fullName 토큰이 겹치면 제안.
    const ex = [{ venueId: "n", shortName: "NeurIPS", slug: "neurips", fullName: "Neural Information Processing Systems" }];
    const s = suggestVenues("Advances in Neural Information Processing Systems 35", ex);
    expect(s.find((x) => x.slug === "neurips")?.match).toBe("token");
  });

  it("무관 문자열은 빈 제안", () => {
    expect(suggestVenues("Some Random Journal XYZ", existing)).toHaveLength(0);
  });

  it("빈/공백 원문은 빈 제안", () => {
    expect(suggestVenues("", existing)).toHaveLength(0);
    expect(suggestVenues("   ", existing)).toHaveLength(0);
  });

  it("신뢰 순 정렬(exact>prefix>token)·결정적", () => {
    const ex = [V("NeurIPS", "neurips"), V("NeurIPS Datasets", "neuripsdatasets")];
    const s = suggestVenues("NeurIPS", ex);
    expect(s[0].match).toBe("exact"); // neurips 완전일치가 먼저
    expect(s[0].slug).toBe("neurips");
  });

  it("maxN 상한", () => {
    const many = Array.from({ length: 10 }, (_, i) => V(`X${i}`, `neurips${i}`));
    // 전부 "neurips" 접두 → prefix. maxN=4로 자름.
    const s = suggestVenues("neurips", many, 4);
    expect(s.length).toBeLessThanOrEqual(4);
  });
});
