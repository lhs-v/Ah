/**
 * 저자 페이지 블록 컴포넌트 정적 렌더(저자 스펙 §9 8블록 중 순수 렌더 경계) — entity-lane-chips-render와 같은 기법
 * (renderToStaticMarkup + AppRouterContext 스텁). /authors/[slug]/page.tsx·/authors/page.tsx는 async 서버
 * 컴포넌트라 정적 렌더가 안 돼, 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ProfileAuthorTable } from "@/app/authors/profile-author-table";
import type { AuthorListItem } from "@/classify/lens-queries";
import type { SectionView } from "@/app/anchor-sections";
import { AuthorHeader } from "@/app/authors/author-header";
import { AuthorProfileSection } from "@/app/authors/author-profile-section";
import { AuthorLibraryTimeline } from "@/app/authors/author-library-timeline";
import { AuthorOutsideTables } from "@/app/authors/author-outside-tables";
import { AuthorIdentityBlock } from "@/app/authors/author-identity-block";
import { CONFIRM_IDENTITY_LABEL } from "@/app/authors/author-identity-controls";
import type { AuthorDetail } from "@/classify/lens-queries";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;
function render(el: ReactElement) {
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
}
const at = new Date("2026-09-10T03:00:00Z");
const V: SectionView = { anchor: null, sort: "papers", all: false };

describe("ProfileAuthorTable — /authors '프로필 저자(서재 3편+)' 목록(앵커 분포 레일 행)", () => {
  const row: AuthorListItem = {
    authorId: "00000000-0000-4000-8000-000000000001", slug: "ilya-sutskever", name: "Ilya Sutskever",
    libraryPaperCount: 8, hIndex: 74, identityVerdict: "confirmed", verifyAttempts: 0, lastReviewedAt: at, refreshRequestedAt: null,
    paperIds: [], anchorShare: [], anchored: 0, dominantKey: "residual", lastYear: null,
  };
  it("이름 → /authors/<slug>?from=/authors · 편수·h·배지 '확인됨'·마지막 갱신 시각", () => {
    const html = render(<ProfileAuthorTable anchors={[]} view={V} rows={[row]} />);
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/authors")}"`);
    expect(html).toContain(">8<");
    expect(html).toContain(">74<");
    expect(html).toContain("확인됨");
    expect(html).not.toContain("갱신 요청됨");
  });
  it("미검증(null)은 '미검증' · 요청 중이면 '● 갱신 요청됨' 점 · attempts≥3이면 '3회 실패'", () => {
    const html = render(<ProfileAuthorTable anchors={[]} view={V} rows={[{ ...row, identityVerdict: null, refreshRequestedAt: at, verifyAttempts: 3, lastReviewedAt: null }]} />);
    expect(html).toContain("미검증");
    expect(html).toContain("● 갱신 요청됨");
    expect(html).toContain("3회 실패");
  });
  it("0명이면 안내 한 줄만(표·레일 없음)", () => {
    const html = render(<ProfileAuthorTable anchors={[]} view={V} rows={[]} />);
    expect(html).toContain("아직 서재 3편+ 저자가 없습니다");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("anchor-rail-side");
  });
});

// ── 상세 블록 픽스처 — authorDetail 반환 형상 그대로(테스트가 타입을 강제한다: 필드가 늘면 여기가 tsc에서 깨진다).
const detail: AuthorDetail = {
  authorId: "00000000-0000-4000-8000-000000000001", slug: "ilya-sutskever", name: "Ilya Sutskever", aliases: ["I. Sutskever"],
  variants: [{ name: "I. Sutskever", papers: 0 }],
  s2AuthorId: "1701686", s2IdAliases: ["999"], hIndex: 74, paperCount: 120, citationCount: 300000, authorFetchedAt: at,
  s2Affiliations: ["OpenAI"], s2Homepage: null, currentAffiliation: "SSI", latestPaperAffiliation: "Google Brain",
  links: null, identityVerdict: "confirmed", identityCheckedAt: at, verifyAttempts: 0, profileRefreshRequestedAt: null,
  profileSnapshot: {
    fetchedAt: "2026-09-07T03:00:00.000Z", hIndex: 74, paperCount: 120, citationCount: 300000, truncated: false,
    topCited: [{ s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000 }],
    recent: [{ s2Id: "s2-new", arxivId: null, title: "Brand New", year: 2026, venue: null, citationCount: 3 }],
  },
  profileSnapshotAtRefresh: null,
  description: { text: null, source: null }, sections: {},
  libraryPapers: [
    { id: "00000000-0000-4000-8000-000000000010", title: "Attention Is All You Need", year: "2017", position: 2, authorCount: 3, affiliation: "Google Brain",
      coauthors: [{ authorId: "c", slug: "carol-co", name: "Carol Co" }] },
    { id: "00000000-0000-4000-8000-000000000011", title: "Solo", year: null, position: 0, authorCount: 1, affiliation: null, coauthors: [] },
  ],
  outside: {
    topCited: [{ s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000, inLibraryPaperId: "00000000-0000-4000-8000-000000000010", inTopCited: true, inRecent: true }],
    recent: [{ s2Id: "s2-new", arxivId: null, title: "Brand New", year: 2026, venue: null, citationCount: 3, inLibraryPaperId: null, inTopCited: false, inRecent: true }],
  },
  overlap: { k: 1, n: 2, undecidable: false },
  identityRevisions: [],
  runnerActiveSinceRequest: false,
  affiliationInstitutions: { "Google Brain": { slug: "google-deepmind", name: "Google DeepMind" } },
};
const backPath = "/authors/ilya-sutskever";

describe("AuthorHeader — ①", () => {
  it("이름·별칭·지표 3·S2 앵커·배지·소속 세 출처(LLM·S2 프로필·논문 첫 쪽)·서재 검색 링크", () => {
    const html = render(<AuthorHeader detail={detail} latestReason="첫 검증" />);
    expect(html).toContain("Ilya Sutskever");
    expect(html).toContain("I. Sutskever");
    expect(html).toContain("h 74");
    expect(html).toContain("논문 120");
    expect(html).toContain("인용 300,000");
    expect(html).toContain('href="https://www.semanticscholar.org/author/1701686"');
    expect(html).toContain('title="첫 검증"');
    expect(html).toContain("확인됨");
    expect(html).toContain("LLM: SSI");
    expect(html).toContain("S2 프로필(날짜 없음): OpenAI"); // 날짜 없는 저자 프로필 값임을 라벨이 말한다(기관 스펙 §15.1)
    expect(html).toContain("논문 첫 쪽: <a"); // 최신 서재 논문 첫 쪽 소속 — 접혔으면 기관 링크
    expect(html).toContain('href="/institutions/google-deepmind"'); // 접힌 소속만 링크
    expect(html).toContain(">Google Brain</a>");
    expect(html).not.toContain("S2: "); // 옛 라벨
    expect(html).not.toContain("논문: ");
    expect(html).toContain(`href="/library?q=${encodeURIComponent("Ilya Sutskever")}"`);
    expect(html).not.toContain("재수확 대기");
  });
  // 기관 스펙 §15.6(11-16): S2 프로필 값은 날짜 없는 저자 입력 — 같은 표기가 다른 층에서 기관으로 접혀 있어도 링크가 아니다.
  // 행위 변경: 전엔 "Google Brain"이 첫 쪽에서 접혀 있으면 S2 칸의 같은 표기도 /institutions 링크로 걸렸다.
  it("S2 프로필 값은 평문 — affiliationInstitutions에 같은 표기가 있어도 href 없음(첫 쪽·LLM 칸만 기관 링크)", () => {
    const html = render(<AuthorHeader detail={{ ...detail, s2Affiliations: ["Google Brain", "Stanford University"] }} latestReason={null} />);
    expect(html).toContain("S2 프로필(날짜 없음): Google Brain · Stanford University</span>");
    const s2Span = html.slice(html.indexOf("S2 프로필(날짜 없음)"), html.indexOf("논문 첫 쪽:"));
    expect(s2Span).not.toContain("<a");
    expect(s2Span).not.toContain("href=");
    expect((html.match(/href="\/institutions\/google-deepmind"/g) ?? []).length).toBe(1); // 논문 첫 쪽 칸의 링크 하나뿐
  });
  it("교정 후 미수확(authorFetchedAt null ∧ corrected) → '재수확 대기' · attempts≥3(요청 없음) → 자동 실패 배지", () => {
    const html = render(<AuthorHeader detail={{ ...detail, identityVerdict: "corrected", authorFetchedAt: null, hIndex: null, verifyAttempts: 3 }} latestReason={null} />);
    expect(html).toContain("재수확 대기");
    expect(html).toContain("자동 처리 3회 실패");
  });
});

describe("AuthorProfileSection — ③", () => {
  it("definition 있으면 마크다운 + 출처 배지 '정리됨'", () => {
    const html = render(<AuthorProfileSection detail={{ ...detail, description: { text: "OpenAI **공동창업자**.", source: "curated" } }} />);
    expect(html).toContain("<strong>공동창업자</strong>");
    expect(html).toContain("정리됨");
  });
  it("없으면 verdict별 문구 — ambiguous/corrected/그 외", () => {
    expect(render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "ambiguous" }} />)).toContain("정체성 미확정 — 프로필 생략");
    expect(render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "corrected" }} />)).toContain("교정됨 — 다음 저자 프로필 잡 뒤 자동 작성");
    expect(render(<AuthorProfileSection detail={detail} />)).toContain("아직 프로필이 없습니다");
  });
  it("🔴 corrected라도 profile_snapshot_at_refresh가 섰으면 '자동 작성' 약속을 하지 않는다 — 갱신 회차가 이미 돌았다", () => {
    const html = render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "corrected", profileSnapshotAtRefresh: detail.profileSnapshot }} />);
    expect(html).toContain("아직 프로필이 없습니다");
    expect(html).not.toContain("다음 저자 프로필 잡 뒤 자동 작성");
  });
});

describe("AuthorLibraryTimeline — ⑥", () => {
  it("연도·제목(withFrom 허브 링크)·순번 라벨·소속·공저자 칩(/authors/<slug>?from=)", () => {
    const html = render(<AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} affiliationInstitutions={detail.affiliationInstitutions} />);
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-000000000010?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("말미"); // position 2 of 3
    expect(html).toContain("1저자"); // Solo
    expect(html).toContain("Google Brain");
    expect(html).toContain('href="/institutions/google-deepmind"'); // 논문별 소속도 접혔으면 기관 링크
    expect(html).toContain(`href="/authors/carol-co?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("Carol Co");
  });
  it("0편이면 안내 한 줄", () => {
    expect(render(<AuthorLibraryTimeline papers={[]} backPath={backPath} affiliationInstitutions={{}} />)).toContain("아직 서재에 이 저자의 논문이 없습니다");
  });
});

describe("AuthorOutsideTables — ⑦", () => {
  it("두 표·제목 새 탭(arXiv 우선)·서재 보유 링크(withFrom)·양쪽 마커·캡션 fetchedAt", () => {
    const html = render(<AuthorOutsideTables outside={detail.outside} snapshot={detail.profileSnapshot} backPath={backPath} />);
    expect(html).toContain("인용 상위 10");
    expect(html).toContain("최근 2년");
    expect(html).toContain('href="https://arxiv.org/abs/1706.03762"');
    expect(html).toContain('href="https://www.semanticscholar.org/paper/s2-new"');
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-000000000010?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("상위·최근");
    expect(html).toContain("서재 밖 인용 상위 미보유 0편");
    expect(html).toContain("2026-09-07");
    expect(html).not.toContain("잘려");
  });
  it("truncated면 절단 안내 · 스냅샷 없으면 안내 한 줄만", () => {
    const trunc = render(<AuthorOutsideTables outside={detail.outside} snapshot={{ ...detail.profileSnapshot!, truncated: true }} backPath={backPath} />);
    expect(trunc).toContain("1,000편에서 잘려");
    const none = render(<AuthorOutsideTables outside={null} snapshot={null} backPath={backPath} />);
    expect(none).toContain("서재 밖 논문 스냅샷이 아직 없습니다");
    expect(none).not.toContain("<table");
  });
});

describe("AuthorIdentityBlock — ⑧", () => {
  const rev = (over: Partial<AuthorDetail["identityRevisions"][number]>): AuthorDetail["identityRevisions"][number] => ({
    id: "00000000-0000-4000-8000-0000000000a1", authorId: detail.authorId, action: "verify", verdict: "confirmed",
    before: { s2AuthorId: "1", s2IdAliases: [], name: "I. Sutskever", aliases: [], currentAffiliation: null, links: null },
    after: { s2AuthorId: "1", s2IdAliases: [], name: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: null, links: null },
    reason: "성 일치 정규화", evidence: null, actor: "llm", revertedById: null, createdAt: at, ...over,
  });
  it("S2 id·alias id·겹침 k/N·수동 지정 폼·이력 행(action 라벨·before→after 요약·reason·actor)·[되돌리기]", () => {
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [rev({})] }} />);
    expect(html).toContain("1701686");
    expect(html).toContain("999");
    expect(html).toContain("겹침 1/2");
    expect(html).toContain('placeholder="S2 author id 수동 지정"');
    expect(html).toContain(">검증<");
    expect(html).toContain("이름 I. Sutskever→Ilya Sutskever");
    expect(html).toContain("성 일치 정규화");
    expect(html).toContain(">되돌리기<");
    expect(html).not.toContain("정체성 재검증"); // confirmed·attempts 0 → 재검증 버튼 없음
  });
  it("reverted_by_id ≠ null → '되돌림' 배지 + 버튼 숨김 · user 행·revert 행도 버튼 없음", () => {
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [
      rev({ revertedById: "00000000-0000-4000-8000-0000000000a2" }),
      rev({ id: "00000000-0000-4000-8000-0000000000a2", action: "revert", actor: "user", reason: "사용자 되돌리기 #a1" }),
    ] }} />);
    expect(html).toContain("되돌림");
    expect(html).not.toContain(">되돌리기<");
  });
  it("🔴 되돌릴 수 있는 행이 둘이어도 버튼은 **최신 1개** — 스택 규율(API 409와 같은 말)", () => {
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [
      rev({ id: "00000000-0000-4000-8000-0000000000b2", action: "correct", createdAt: new Date("2026-09-11T03:00:00Z") }), // 최신
      rev({ id: "00000000-0000-4000-8000-0000000000b1" }), // 옛 verify — 여전히 미되돌림
    ] }} />);
    expect((html.match(/>되돌리기</g) ?? [])).toHaveLength(1);
    // 버튼이 붙은 행 = 최신(첫) 행 — 목록 순서상 '교정' 라벨보다 '되돌리기'가 먼저 오는 것으로 확인.
    expect(html.indexOf(">되돌리기<")).toBeLessThan(html.lastIndexOf("성 일치 정규화"));
  });
  it("사람 확인 행(action verify · actor user — 인박스 '맞다')은 '사람 확인'으로 읽히고 [되돌리기]가 없다", () => {
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [
      rev({ actor: "user", reason: "사용자 확인 — 지금 S2 프로필이 이 저자" }),
    ] }} />);
    expect(html).toContain(">사람 확인<");
    expect(html).not.toContain(">검증<");
    expect(html).toContain("사용자 확인 — 지금 S2 프로필이 이 저자");
    expect(html).not.toContain(">되돌리기<");
  });
  it("사람 확정(확인·지정) 뒤의 llm 행에는 [되돌리기]가 없다 — API 409(HUMAN_AFTER)와 같은 규칙", () => {
    for (const human of [{ action: "verify" as const }, { action: "correct" as const }]) {
      const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [
        rev({ id: "00000000-0000-4000-8000-0000000000c2", actor: "user", action: human.action, createdAt: new Date("2026-09-11T03:00:00Z") }),
        rev({ id: "00000000-0000-4000-8000-0000000000c1" }), // 그 앞의 llm verify — 미되돌림
      ] }} />);
      expect(html).not.toContain(">되돌리기<");
    }
    // 사람 되돌리기 행(revert)은 확정이 아니다 — 그 앞의 미되돌림 llm 행에는 버튼이 선다(스택).
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [
      rev({ id: "00000000-0000-4000-8000-0000000000d3", action: "revert", actor: "user", createdAt: new Date("2026-09-11T03:00:00Z") }),
      rev({ id: "00000000-0000-4000-8000-0000000000d2", action: "profile_set", revertedById: "00000000-0000-4000-8000-0000000000d3" }),
      rev({ id: "00000000-0000-4000-8000-0000000000d1" }),
    ] }} />);
    expect((html.match(/>되돌리기</g) ?? [])).toHaveLength(1);
  });
  it("재검증 버튼은 ambiguous·reverted·attempts≥3에서만 · 겹침 판정 불가(절단)", () => {
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "ambiguous" }} />)).toContain("정체성 재검증");
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "reverted" }} />)).toContain("정체성 재검증");
    expect(render(<AuthorIdentityBlock detail={{ ...detail, verifyAttempts: 3 }} />)).toContain("정체성 재검증");
    expect(render(<AuthorIdentityBlock detail={{ ...detail, overlap: { k: 0, n: 2, undecidable: true } }} />)).toContain("판정 불가(절단)");
  });
  it("[맞다 — 이 프로필로 확정]은 ambiguous ∧ S2 id 있음에서만(API confirm 가드와 같은 말 — 인박스 저자 카드와 같은 확정)", () => {
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "ambiguous" }} />)).toContain(CONFIRM_IDENTITY_LABEL);
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "ambiguous", s2AuthorId: null }} />)).not.toContain(CONFIRM_IDENTITY_LABEL);
    expect(render(<AuthorIdentityBlock detail={detail} />)).not.toContain(CONFIRM_IDENTITY_LABEL); // confirmed
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "reverted" }} />)).not.toContain(CONFIRM_IDENTITY_LABEL);
    expect(CONFIRM_IDENTITY_LABEL).toBe("맞다 — 이 프로필로 확정");
  });
});
