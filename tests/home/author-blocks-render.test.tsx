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
import { AuthorHeader, IntroVariantBar, isVerifiedIdentity } from "@/app/authors/author-header";
import { AuthorProfileSection, PROFILE_AMBIGUOUS_TEXT, PROFILE_CORRECTED_TEXT, PROFILE_NONE_TEXT } from "@/app/authors/author-profile-section";
import { AuthorLibraryPapers, AuthorRepresentativePapers } from "@/app/authors/author-blocks";
import { recentYears, representativeRows } from "@/app/authors/author-view";
import { AuthorIdentityBlock } from "@/app/authors/author-identity-block";
import {
  IDENTITY_UNCHECKED, NOW_AFFILIATION_NONE, REPRESENTATIVE_NONE, REPRESENTATIVE_TRUNCATED, recentPapersText, representativeCaption, topCitedText,
} from "@/institutions/position-words";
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
    expect(html).toContain("확인 전");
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

// 지금 소속 재료(position-view authorNow의 모양) — 확인 있음 · 없음
const nowChecked = {
  segs: [
    { text: "지금 소속: ", tone: "text" as const }, { text: "Safe Superintelligence Inc.", href: "/institutions/ssi", tone: "text" as const },
    { text: " (2026년 9월 확인)", tone: "muted" as const },
  ],
  checked: true,
  sources: {
    items: [
      { parts: [{ text: "2026년 9월 확인 — ssi.inc의 문장" }], quote: "Ilya is building SSI.", quoteJoin: " " as const, links: [{ label: "↗", href: "https://ssi.inc/", external: true, aria: "ssi.inc 열기" }] },
      { parts: [{ text: "Semantic Scholar 프로필(날짜 없음)" }], quote: "OpenAI", links: [] },
    ],
    notes: [],
  },
};
const nowNone = { segs: [{ text: NOW_AFFILIATION_NONE, tone: "text" as const }], checked: false, sources: null };

describe("AuthorHeader — 머리(기관 스펙 §17.4 저자 · 2단계)", () => {
  it("지금 소속: X (YYYY년 M월 확인) — 괄호 확인 달이 그 자리에서 출처를 펴는 단추(알약 없음) · 다른 표기 · 밖 링크(Semantic Scholar 프로필 ↗) — 옛 세 출처 줄·지표·배지는 머리에 없다", () => {
    const html = render(<AuthorHeader detail={detail} now={nowChecked} from={backPath} />);
    expect(html).toContain("Ilya Sutskever");
    expect(html).toContain("다른 표기: I. Sutskever");
    expect(html).toContain("지금 소속: ");
    expect(html).toMatch(/href="\/institutions\/ssi\?from=[^"]*"[^>]*>Safe Superintelligence Inc\.<\/a>/);
    expect(html.replace(/<[^>]+>/g, "")).toContain("지금 소속: Safe Superintelligence Inc. (2026년 9월 확인)");
    expect(html).toMatch(/<button id="now-affiliation-tap-now" type="button" class="pl-rest pc-tap" aria-expanded="false" aria-controls="now-affiliation-src-now">.*\(2026년 9월 확인\)/);
    expect(html).not.toContain("출처 ▾");
    expect(html).not.toContain("role=\"region\""); // 펼친 칸은 누른 뒤에만
    expect(html).toContain('href="https://www.semanticscholar.org/author/1701686"');
    expect(html).toContain(">Semantic Scholar 프로필 ↗<");
    // 출처 셋 병기 줄 · 지표 · 배지 · 서재 검색은 읽는 머리에서 걷었다(출처 칸 · 대표 논문 · 관리로)
    for (const gone of ["LLM:", "S2 프로필", "논문 첫 쪽", "h 74", "인용 300,000", "수확", "확인됨", "서재에서 검색", "재수확"]) expect(html).not.toContain(gone);
    expect(html).not.toContain(IDENTITY_UNCHECKED); // confirmed
  });
  it("지금 소속: 확인된 기록 없음 · 신원 판정 전·모호·되돌림이면 이름 옆 `확인 전`(지도 오간 사람 카드와 같은 규칙) · 확인 대신 출처가 없으면 단추 없음", () => {
    for (const verdict of [null, "ambiguous", "reverted"] as const) {
      const html = render(<AuthorHeader detail={{ ...detail, identityVerdict: verdict }} now={nowNone} from={backPath} />);
      expect(html).toContain(NOW_AFFILIATION_NONE);
      expect(html).toContain(`>${IDENTITY_UNCHECKED}<`);
      expect(html).not.toContain("출처 ▾");
      expect(html).not.toContain("pc-tap"); // 출처가 없으면 누르는 곳도 없다
    }
    expect(render(<AuthorHeader detail={{ ...detail, identityVerdict: "corrected" }} now={nowNone} from={backPath} />)).not.toContain(IDENTITY_UNCHECKED);
    expect(isVerifiedIdentity("confirmed") && isVerifiedIdentity("corrected") && !isVerifiedIdentity(null)).toBe(true);
  });
});

// 소개 자리 시안(2026-11-27 · ?intro=) — A 이름 바로 아래 · B 소개 칸(지도 카드와 같은 꼴) · C 소개와 서재 논문 요약 · 없으면 지금 그대로.
describe("AuthorHeader — 소개 자리 시안", () => {
  const text = "Ilya Sutskever는 안전한 초지능을 연구한다(홈페이지). 그전에는 OpenAI를 함께 세웠다.";
  const usage = "2017년에는 Attention Is All You Need에 참여했다(서재 논문). 2020년에도 이어졌다.";
  const plain = (html: string) => html.replace(/<[^>]+>/g, "");
  it("none(지금) — 머리에 소개가 없다", () => {
    const html = render(<AuthorHeader detail={detail} now={nowChecked} from={backPath} intro={{ variant: "none", text, usage }} />);
    expect(html).not.toContain("data-lead-text");
    expect(plain(html)).not.toContain("안전한 초지능");
  });
  // 2026-11-27 사용자 "저자 페이지에서도 [더보기]로 보여줄 필요가 있어?" — 카드는 미리보기라 첫 문장 + 더 보기, 페이지는 그 사람을 알려고 온 곳이라 전문.
  it("A — 이름 바로 아래(주어를 뗀 소개 전문 — 더 보기 없음) · 칸·머리 낱말 없이 · 지금 소속보다 앞", () => {
    const html = render(<AuthorHeader detail={detail} now={nowChecked} from={backPath} intro={{ variant: "a", text, usage }} />);
    expect(html).toContain('data-lead-text="bare"');
    expect(plain(html)).toContain("안전한 초지능을 연구한다(홈페이지). 그전에는 OpenAI를 함께 세웠다.");
    expect(plain(html)).not.toContain("더 보기");
    expect(plain(html)).not.toContain("Ilya Sutskever는");
    expect(html.indexOf("안전한 초지능")).toBeLessThan(html.indexOf("지금 소속: "));
  });
  it("B — 머리 끝 소개 칸(지도 카드와 같은 부품 · 머리 낱말 '소개') · 링크 뒤", () => {
    const html = render(<AuthorHeader detail={detail} now={nowChecked} from={backPath} intro={{ variant: "b", text, usage }} />);
    expect(html).toContain('data-lead-text=""');
    expect(plain(html)).toContain("소개Ilya Sutskever는 안전한 초지능을 연구한다(홈페이지). 그전에는 OpenAI를 함께 세웠다.");
    expect(plain(html)).not.toContain("더 보기");
    expect(plain(html)).not.toContain("서재 논문 요약");
    expect(html.indexOf("Semantic Scholar 프로필")).toBeLessThan(html.indexOf("data-lead-text"));
  });
  // 칸 이름은 정본(SECTION_LABEL_BY_KIND.author.usage "서재 논문 요약")을 읽는다 — 시안에서 지어 붙인 "내 서재에서"는 2026-09-20에 걷은 옛 이름이었다(파편화).
  it("C — 소개와 서재 논문 요약 두 칸 · 소개가 없는 저자(신원 모호)는 서재 논문 요약만", () => {
    const html = render(<AuthorHeader detail={detail} now={nowChecked} from={backPath} intro={{ variant: "c", text, usage }} />);
    expect(html).toContain('class="author-leads"');
    expect(plain(html)).toContain("소개Ilya Sutskever는 안전한 초지능을 연구한다(홈페이지). 그전에는 OpenAI를 함께 세웠다.");
    expect(plain(html)).toContain("서재 논문 요약2017년에는 Attention Is All You Need에 참여했다(서재 논문). 2020년에도 이어졌다.");
    expect(plain(html)).not.toContain("더 보기");
    const none = render(<AuthorHeader detail={detail} now={nowNone} from={backPath} intro={{ variant: "c", text: null, usage }} />);
    expect(plain(none)).not.toContain("소개");
    expect(plain(none)).toContain("서재 논문 요약");
  });
  it("시안 고르기 줄 — 넷(지금·A·B·C) · 지금 고른 것은 링크가 아니다 · from을 잇는다", () => {
    const html = render(<IntroVariantBar slug="ilya-sutskever" current="a" from="/graph" />);
    expect(plain(html)).toContain("소개 자리 시안");
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/graph")}"`);
    expect(html).not.toContain('href="/authors/ilya-sutskever?intro=a');
    expect(html).toContain(`href="/authors/ilya-sutskever?intro=b&amp;from=${encodeURIComponent("/graph")}"`);
    expect(html).toContain(`href="/authors/ilya-sutskever?intro=c&amp;from=${encodeURIComponent("/graph")}"`);
    expect(html).toMatch(/aria-current="true"[^>]*>A 이름 바로 아래</);
  });
  it("A·B는 소개가 없으면 아무것도 더하지 않는다", () => {
    for (const variant of ["a", "b"] as const) {
      expect(render(<AuthorHeader detail={detail} now={nowNone} from={backPath} intro={{ variant, text: null, usage }} />)).not.toContain("data-lead-text");
    }
  });
});

describe("AuthorProfileSection — 관리 안 자동으로 쓴 소개 전문", () => {
  it("definition 있으면 마크다운(출처 배지 '정리됨' 없음 — 출처는 절 블록이)", () => {
    const html = render(<AuthorProfileSection detail={{ ...detail, description: { text: "OpenAI **공동창업자**.", source: "curated" } }} />);
    expect(html).toContain("<strong>공동창업자</strong>");
    expect(html).not.toContain("정리됨");
  });
  it("없으면 왜 없는지 쉬운 말 — 모호 · 바로잡은 뒤 다음 자동 처리 · 그 밖(잡·러너 없음)", () => {
    expect(render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "ambiguous" }} />)).toContain(PROFILE_AMBIGUOUS_TEXT);
    expect(render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "corrected" }} />)).toContain(PROFILE_CORRECTED_TEXT);
    expect(render(<AuthorProfileSection detail={detail} />)).toContain(PROFILE_NONE_TEXT);
    for (const t of [PROFILE_AMBIGUOUS_TEXT, PROFILE_CORRECTED_TEXT, PROFILE_NONE_TEXT]) expect(t).not.toMatch(/(^|\s)잡(\s|$)|프로필 잡|러너|LLM|S2/);
  });
  it("🔴 corrected라도 profile_snapshot_at_refresh가 섰으면 '다음 자동 처리' 약속을 하지 않는다 — 갱신 회차가 이미 돌았다", () => {
    const html = render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "corrected", profileSnapshotAtRefresh: detail.profileSnapshot }} />);
    expect(html).toContain(PROFILE_NONE_TEXT);
    expect(html).not.toContain(PROFILE_CORRECTED_TEXT);
  });
});

describe("AuthorLibraryPapers — 서재 논문(행 두 줄 고정 · 칩 벽 없음)", () => {
  const rows = [
    {
      paperId: "00000000-0000-4000-8000-000000000010", year: "2017", title: "Attention Is All You Need", href: "/papers/00000000-0000-4000-8000-000000000010",
      second: [
        { text: "그때 ", tone: "muted" as const }, { text: "Google Brain", href: "/institutions/google-deepmind", tone: "text" as const },
        { text: "\u00a0· ", tone: "muted" as const }, { text: "3번째 저자", tone: "muted" as const, unit: true },
        { text: "\u00a0· ", tone: "muted" as const }, { text: "Carol Co", href: "/authors/carol-co", tone: "text" as const, join: true }, { text: "와", tone: "muted" as const },
      ],
    },
  ];
  it("해 · 제목(서재 논문 링크 ?from=) / `그때 Google Brain · 3번째 저자 · Carol Co와` — 이름은 링크 · 공저자 칩(테두리 알약) 없음", () => {
    const html = render(<AuthorLibraryPapers title="서재 논문 1편" rows={rows} empty="—" from={backPath} />);
    expect(html).toContain(">서재 논문 1편<");
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-000000000010?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("pl-paper-second");
    expect(html).toContain(">그때 <");
    expect(html).toContain(`href="/authors/carol-co?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain(">3번째 저자<");
    expect(html).not.toContain("dashed"); // 옛 칩 테두리
    expect(html).not.toMatch(/말미|공저/);
  });
  it("0편이면 빈 줄 · 20편 넘으면 `N편 모두 보기`", () => {
    expect(render(<AuthorLibraryPapers title="서재 논문 0편" rows={[]} empty="서재에 Ilya Sutskever의 논문이 아직 없습니다." from={backPath} />))
      .toContain("서재에 Ilya Sutskever의 논문이 아직 없습니다.");
    const many = Array.from({ length: 21 }, (_, i) => ({ ...rows[0], paperId: `p${i}` }));
    expect(render(<AuthorLibraryPapers title="서재 논문 21편" rows={many} empty="" from={backPath} />)).toContain("21편 모두 보기");
  });
});

describe("AuthorRepresentativePapers — 대표 논문(Semantic Scholar 기준 · 서재에 있음)", () => {
  const top = representativeRows(detail.outside!.topCited);
  const recent = representativeRows(detail.outside!.recent);
  it("서재에 있는 논문은 서재 논문 페이지 + `서재에 있음` · 없는 논문은 원문 ↗ · 머리 곁말 · 세로 고르기 둘", () => {
    expect(top[0]).toMatchObject({ href: "/papers/00000000-0000-4000-8000-000000000010", external: false });
    expect(recent[0]).toMatchObject({ href: "https://www.semanticscholar.org/paper/s2-new", external: true });
    const caption = representativeCaption({ fetchedAt: "2026-09-07", paperCount: 120, citationCount: 300000, hIndex: 74 });
    expect(caption).toBe("Semantic Scholar 기준 · 2026년 9월 7일에 받음 · 논문 120편 · 인용 300,000회 · h-index 74");
    const html = render(
      <AuthorRepresentativePapers title="대표 논문" caption={caption} notes={[]} topLabel={topCitedText(1)} top={top}
        recentLabel={recentPapersText(2025, 2026, 1)} recent={recent} empty={null} from={backPath} />,
    );
    expect(html).toContain("Semantic Scholar에서 인용이 많은 논문 1편");
    expect(html).toContain("2025–2026년에 나온 논문 1편");
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-000000000010?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain(">서재에 있음<");
    expect(html).toContain("인용 100,000회");
    expect(html).not.toMatch(/서재 밖|보유|상위·최근|S2 스냅샷/);
    expect(recentYears({ fetchedAt: "2026-09-07T03:00:00.000Z" })).toEqual({ from: 2025, to: 2026 });
  });
  it("스냅샷이 없으면 한 줄(잡·러너 말 없음) · 1,000편에서 잘렸으면 덧말", () => {
    const none = render(<AuthorRepresentativePapers title="대표 논문" caption="" notes={[]} topLabel="" top={[]} recentLabel={null} recent={[]} empty={REPRESENTATIVE_NONE} from={backPath} />);
    expect(none).toContain(REPRESENTATIVE_NONE);
    expect(none).not.toMatch(/잡|러너|지금 실행/);
    const trunc = render(<AuthorRepresentativePapers title="대표 논문" caption="c" notes={[REPRESENTATIVE_TRUNCATED]} topLabel="t" top={top} recentLabel={null} recent={[]} empty={null} from={backPath} />);
    expect(trunc).toContain(REPRESENTATIVE_TRUNCATED);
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
