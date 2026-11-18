/**
 * 저자 화면 순수 라벨(author-labels.ts) — 정체성 배지·URL 조립·원장 before→after 요약 · 저자 자리 말(position-words authorSlotText — 2단계).
 * 렌더 테스트가 문자열을 단언하기 전에 재료의 결정론을 여기서 못박는다.
 */
import { describe, it, expect } from "vitest";
import {
  IDENTITY_VERDICT_LABEL, identityBadge, s2AuthorUrl, snapPaperUrl,
  summarizeIdentityChange, AUTO_FAILED_BADGE, IDENTITY_ACTION_LABEL, reverifyMessage,
} from "@/app/authors/author-labels";
import { PROVIDER_PAUSED_WARNING } from "@/app/api/authors/[id]/author-identity";
import { authorSlotText, coauthorTail } from "@/institutions/position-words";

describe("identityBadge", () => {
  it("null은 '미검증', 4 verdict은 표의 라벨 — 표는 enum 전수(4종)", () => {
    expect(identityBadge(null)).toBe("확인 전");
    expect(identityBadge("confirmed")).toBe("확인됨");
    expect(identityBadge("corrected")).toBe("교정됨");
    expect(identityBadge("ambiguous")).toBe("모호");
    expect(identityBadge("reverted")).toBe("되돌림");
    expect(Object.keys(IDENTITY_VERDICT_LABEL).sort()).toEqual(["ambiguous", "confirmed", "corrected", "reverted"]);
    expect(Object.keys(IDENTITY_ACTION_LABEL).sort()).toEqual(["correct", "profile_set", "revert", "verify"]);
    expect(AUTO_FAILED_BADGE).toContain("3회 실패");
  });
});

describe("reverifyMessage — 재검증 성공 문구(§5.3)", () => {
  it("🔴 응답 warning(공급자 정지)이 있으면 그 문구가 먼저 — 없을 때만 스냅샷 유무로 갈린다", () => {
    expect(reverifyMessage(PROVIDER_PAUSED_WARNING, true)).toBe(`재검증을 요청했습니다 — ${PROVIDER_PAUSED_WARNING}`);
    expect(reverifyMessage(PROVIDER_PAUSED_WARNING, false)).toContain("재개되면 실행됩니다");
    expect(reverifyMessage(undefined, true)).toBe("재검증을 요청했습니다 — 다음 러너 회차에 처리됩니다");
    expect(reverifyMessage(undefined, false)).toContain("재수확 대기");
  });
});

describe("authorSlotText — 서재 논문 행의 저자 자리(0-base · 저자 수 — 2단계, 옛 \"말미\"·\"공저\"는 걷었다)", () => {
  it("0 → 1저자 · 그 밖 → N번째 저자(2저자 동등 기여도 마지막이라 말미로 읽히지 않게) · 혼자 → 단독 저자 · 함께 쓴 사람 뒷말", () => {
    expect(authorSlotText(0, 5)).toBe("1저자");
    expect(authorSlotText(4, 5)).toBe("5번째 저자");
    expect(authorSlotText(1, 2)).toBe("2번째 저자");
    expect(authorSlotText(0, 1)).toBe("단독 저자");
    expect(coauthorTail("Jimmy Ba", 0)).toBe("와");
    expect(coauthorTail("Ashish Vaswani", 6)).toBe(" 외 6명과");
    expect(coauthorTail("Łukasz Kaiser", 0)).toBe("와");
  });
});

describe("URL 조립 — 결정론(스펙 §3.1: S2 프로필 링크는 저장하지 않고 id에서 조립)", () => {
  it("s2AuthorUrl / snapPaperUrl(arXiv 우선, 없으면 S2)", () => {
    expect(s2AuthorUrl("39589154")).toBe("https://www.semanticscholar.org/author/39589154");
    expect(snapPaperUrl({ s2Id: "abc", arxivId: "1706.03762" })).toBe("https://arxiv.org/abs/1706.03762");
    expect(snapPaperUrl({ s2Id: "abc", arxivId: null })).toBe("https://www.semanticscholar.org/paper/abc");
  });
});

describe("summarizeIdentityChange — 원장 before→after 한 줄", () => {
  const base = { s2AuthorId: "1", s2IdAliases: [], name: "I. Sutskever", aliases: [], currentAffiliation: null, links: null };
  it("바뀐 필드만 '필드 전→후'로 잇고, 변화 없으면 '변경 없음'", () => {
    expect(summarizeIdentityChange(base, { ...base, s2AuthorId: "2", name: "Ilya Sutskever" }))
      .toBe("S2 1→2 · 이름 I. Sutskever→Ilya Sutskever");
    expect(summarizeIdentityChange(base, { ...base, currentAffiliation: "SSI", links: [{ kind: "homepage", url: "https://x", reason: "r" }] }))
      .toBe("소속 —→SSI · 링크 0→1");
    expect(summarizeIdentityChange(base, base)).toBe("변경 없음");
    expect(summarizeIdentityChange(null, base)).toBe("(이전 없음)");
  });
});
