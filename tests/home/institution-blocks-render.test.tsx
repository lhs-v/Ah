/**
 * 기관 페이지 블록 정적 렌더(기관 스펙 §8) — page.tsx는 async 서버 컴포넌트라 정적 렌더가 안 되고,
 * 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다(저자 §9와 같은 판단).
 * import 순서 = 구현 순서(Step 14~19). 모듈이 하나씩 생길 때마다 RED 메시지가 다음 모듈로 옮겨간다.
 */
import { describe, it, expect } from "vitest";
import { anchorInks } from "@/graph/light-color";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { InstitutionHeader } from "@/app/institutions/institution-header";
import { InstitutionProfileSection } from "@/app/institutions/institution-profile-section";
import {
  InstitutionPapers, InstitutionAuthors, InstitutionMoves, InstitutionChildren, paperScopeHref, parsePaperScope,
} from "@/app/institutions/institution-tables";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { AliasSections, AliasTable } from "@/app/institutions/alias-table";
import { reassignChoice } from "@/app/institutions/institution-labels";
import { buildMovementGraph, layoutMovementGraph } from "@/app/institutions/movement-layout";
import { backTarget, withFrom } from "@/app/nav-back";
import type { InstitutionDetail } from "@/classify/lens-queries";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const at = new Date("2026-09-10T03:00:00Z");
const INST_ID = "00000000-0000-4000-8000-0000000000d1";
const P17 = "00000000-0000-4000-8000-000000000010";
const P23 = "00000000-0000-4000-8000-000000000011";
const backPath = "/institutions/google-deepmind";

// ── 픽스처 = institutionDetail 반환 형상 그대로(자리표시자 금지 — 단언이 임의 결과에 기대면 RED가 성립하지 않는다).
const detail: InstitutionDetail = {
  institutionId: INST_ID, slug: "google-deepmind", name: "Google DeepMind",
  parent: { slug: "google", name: "Google" },
  mergedInto: null,
  links: null,
  profileCheckedAt: at,
  verifyAttempts: 0,
  profileRefreshRequestedAt: null,
  profileSnapshot: null,
  profileSnapshotAtRefresh: null,
  description: { text: null, source: null },
  sections: {},
  paperCount: 3, authorCount: 2, latestYear: "2023",
  libraryPapers: [
    {
      id: P17, title: "Attention Is All You Need", year: "2017", via: "author_affiliation",
      authors: [{ slug: "alice-a", name: "Alice A", position: 0, isFirst: true }], authorCount: 3,
    },
    { id: P23, title: "Gemini", year: "2023", via: "paper_org", authors: [], authorCount: 2 },
  ],
  family: null, // 산하 없는 기관(잎) — 산하를 둔 기관의 형상은 아래 parentDetail
  authorRows: [
    {
      authorId: "00000000-0000-4000-8000-00000000000a", slug: "alice-a", name: "Alice A", papers: 2,
      currentAffiliation: "Meta AI", currentInstitutionSlug: "meta", currentDiffers: true,
    },
    {
      authorId: "00000000-0000-4000-8000-00000000000b", slug: "bob-b", name: "Bob B", papers: 1,
      currentAffiliation: null, currentInstitutionSlug: null, currentDiffers: false,
    },
  ],
  movesIn: [],
  movesOut: [{
    authorSlug: "alice-a", authorName: "Alice A", otherSlug: "meta", otherName: "Meta", year: "2023", source: "paper",
    from: { date: "2021-06-01", basis: "first_page", version: null }, to: { date: "2023-03-01", basis: "first_page", version: null },
  }],
  trajectory: [{ year: "2017", area: "llm", count: 2 }, { year: "2021", area: "residual", count: 1 }],
  areaMeta: { llm: { name: "LLM", hue: "#7aa2f7", position: 1 } },
  aliases: [
    {
      raw: "Google Brain", institutionId: INST_ID, source: "rule", layer: "author_affiliation", decidedAt: at, verifyAttempts: 0,
      attemptsExhausted: false, latestRevision: null, canRevert: false, unused: false,
    },
    {
      raw: "DeepMind", institutionId: INST_ID, source: "pending", layer: "paper_org", decidedAt: null, verifyAttempts: 3,
      attemptsExhausted: true,
      latestRevision: { id: "00000000-0000-4000-8000-0000000000r1", action: "reassign", actor: "user", reason: "재지정", createdAt: at, revertedById: null },
      canRevert: true, unused: false,
    },
  ],
  runnerActiveSinceRequest: false,
};

// ── 산하를 둔 기관(기관 스펙 §15.6 — family.ts) — institutionDetail이 family 재료를 싣는 형상. 계열 전체 3편 = 직접 1편(P30) +
//    산하 두 곳(DeepMind 2편 · Research 1편) — P17은 두 산하에 함께 걸려 계열 전체에서 한 번만 센다(합 4 ≠ 3).
const P30 = "00000000-0000-4000-8000-000000000030";
const parentDetail: InstitutionDetail = {
  ...detail,
  institutionId: "00000000-0000-4000-8000-0000000000g1", slug: "google", name: "Google", parent: null,
  paperCount: 1, authorCount: 1, latestYear: "2024",
  libraryPapers: [{ id: P30, title: "Direct Paper", year: "2024", via: "author_affiliation", authors: [], authorCount: 1 }],
  family: {
    paperCount: 3,
    children: [{ slug: "google-deepmind", name: "Google DeepMind", papers: 2 }, { slug: "google-research", name: "Google Research", papers: 1 }],
    papers: [
      { id: P17, title: "Attention Is All You Need", year: "2017", via: "author_affiliation", authors: [{ slug: "alice-a", name: "Alice A", position: 0, isFirst: true }], authorCount: 3 },
      { id: P23, title: "Gemini", year: "2023", via: "paper_org", authors: [], authorCount: 2 },
      { id: P30, title: "Direct Paper", year: "2024", via: "author_affiliation", authors: [], authorCount: 1 },
    ],
  },
};

describe("산하를 둔 기관 — 헤더 두 수 · 산하 기관 표 · 논문 범위 전환(§15.6)", () => {
  const parentPath = "/institutions/google";
  it("헤더: 계열 전체가 첫 수, 직접이 둘째 수 — 잎의 '서재 N편'은 서지 않는다", () => {
    const html = render(<InstitutionHeader detail={parentDetail} />);
    expect(html).toContain("계열 전체 3편");
    expect(html).toContain("직접 1편");
    expect(html).not.toContain("서재 1편");
    expect(html.indexOf("계열 전체 3편")).toBeLessThan(html.indexOf("직접 1편"));
    expect(render(<InstitutionHeader detail={detail} />)).toContain("서재 3편"); // 잎은 그대로
  });
  it("산하 기관 표: 이름 → 그 기관 페이지(복귀 좌표) · 직접 편수 · 합이 계열 전체와 갈리는 까닭을 글로 · 산하 없으면 블록 없음", () => {
    const html = render(<InstitutionChildren family={parentDetail.family!} directCount={parentDetail.paperCount} backPath={parentPath} />);
    expect(html).toContain("산하 기관 2곳");
    expect(html).toContain("<table");
    expect(html).toContain(`href="${withFrom("/institutions/google-deepmind", parentPath)}"`);
    expect(html).toContain(`href="${withFrom("/institutions/google-research", parentPath)}"`);
    expect(html.indexOf("Google DeepMind")).toBeLessThan(html.indexOf("Google Research")); // 편수 내림(로더 순서 그대로)
    expect(html).toContain("계열 전체 3편 = 이 기관 직접 1편과 산하 기관 논문을 합친 수 — 두 곳에 함께 걸린 논문은 한 번 셉니다.");
    expect(html).not.toContain("title="); // 정보가 호버에만 있지 않다
    expect(render(<InstitutionChildren family={{ ...parentDetail.family!, children: [] }} directCount={1} backPath={parentPath} />)).toBe("");
  });
  it("범위 전환: 기본 = 계열 전체(aria-current) · 직접 = ?scope=direct · 두 칩에 수 · 목록 자리(#papers)로 · ?from 유지", () => {
    expect(parsePaperScope(undefined)).toBe("family");
    expect(parsePaperScope("direct")).toBe("direct");
    expect(parsePaperScope(["direct", "family"])).toBe("direct");
    expect(parsePaperScope("Direct")).toBe("family"); // 오타·대소문자는 기본
    expect(paperScopeHref("google", "family")).toBe("/institutions/google#papers");
    expect(paperScopeHref("google", "direct")).toBe("/institutions/google?scope=direct#papers");
    expect(paperScopeHref("google", "direct", "/institutions")).toBe(`/institutions/google?scope=direct&from=${encodeURIComponent("/institutions")}#papers`);
    const scope = (value: "family" | "direct") => ({
      value, familyHref: paperScopeHref("google", "family"), directHref: paperScopeHref("google", "direct"), familyCount: 3, directCount: 1,
    });
    /** 글이 text인 링크의 여는 태그 — 속성 순서(next/link는 href를 끝에 둔다)에 기대지 않는다. */
    const tagOf = (html: string, text: string) => {
      const end = html.indexOf(`>${text}</a>`);
      return end < 0 ? "" : html.slice(html.lastIndexOf("<a", end), end + 1);
    };
    const fam = render(<InstitutionPapers papers={parentDetail.family!.papers} backPath={parentPath} scope={scope("family")} />);
    expect(fam).toContain('id="papers"');
    expect(fam).toContain("연도별 서재 논문 3편");
    expect(tagOf(fam, "계열 전체 3편")).toContain('href="/institutions/google#papers"');
    expect(tagOf(fam, "계열 전체 3편")).toContain('aria-current="page"');
    expect(tagOf(fam, "직접 1편")).toContain('href="/institutions/google?scope=direct#papers"');
    expect(tagOf(fam, "직접 1편")).not.toContain("aria-current");
    expect(fam).toContain(`href="${withFrom("/authors/alice-a", parentPath)}"`); // 계열 전체 목록의 칩(구성원 소속 저자)
    const direct = render(<InstitutionPapers papers={parentDetail.libraryPapers} backPath={parentPath} scope={scope("direct")} />);
    expect(direct).toContain("연도별 서재 논문 1편");
    expect(tagOf(direct, "직접 1편")).toContain('aria-current="page"');
    expect(tagOf(direct, "계열 전체 3편")).not.toContain("aria-current");
    expect(direct).not.toContain("Attention Is All You Need");
    expect(render(<InstitutionPapers papers={detail.libraryPapers} backPath={backPath} />)).not.toContain('aria-label="논문 범위"'); // 잎은 전환 없음
  });
  it("궤적·저자 표는 이 기관 자신의 값 — 산하를 둔 기관에선 머리에 '직접'을 적는다", () => {
    expect(render(<TrajectoryBars trajectory={detail.trajectory} areaMeta={detail.areaMeta} note="직접 1편" />)).toContain("연도별 궤적 · 직접 1편");
    expect(render(<InstitutionAuthors rows={detail.authorRows} backPath={parentPath} note="직접 소속" />)).toContain("서재 저자 2명 · 직접 소속");
    expect(render(<InstitutionAuthors rows={detail.authorRows} backPath={backPath} />)).toContain("서재 저자 2명</h2>");
  });
});

describe("InstitutionHeader — ①", () => {
  it("이름·상위 링크·지표 3 · links 카드", () => {
    const html = render(<InstitutionHeader detail={{ ...detail, links: [{ kind: "homepage", url: "https://deepmind.google", reason: "공식" }] }} />);
    expect(html).toContain("Google DeepMind");
    expect(html).toContain('href="/institutions/google"'); // 상위로
    expect(html).toContain("서재 3편");
    expect(html).toContain("저자 2명");
    expect(html).toContain("최근 2023");
    expect(html).toContain("홈페이지 ↗");
    expect(html).not.toContain("프로필 없음");
  });
  it("프로필 미작성 마커(흡수 안내는 없다 — 흡수된 기관 페이지는 흡수처로 redirect)", () => {
    expect(render(<InstitutionHeader detail={{ ...detail, profileCheckedAt: null }} />)).toContain("프로필 없음");
  });
});

describe("InstitutionProfileSection — ②", () => {
  it("definition 있으면 마크다운 + 출처 배지", () => {
    const html = render(<InstitutionProfileSection detail={{ ...detail, description: { text: "Google의 **연구 조직**.", source: "curated" } }} />);
    expect(html).toContain("<strong>연구 조직</strong>");
    expect(html).toContain("정리됨");
  });
  it("없으면 상태별 문구 — 최초 대기 / 그 외", () => {
    expect(render(<InstitutionProfileSection detail={{ ...detail, profileCheckedAt: null }} />)).toContain("서재 3편 이상");
    expect(render(<InstitutionProfileSection detail={detail} />)).toContain("아직 프로필이 없습니다.");
  });
});

describe("InstitutionPapers / InstitutionAuthors / InstitutionMoves — ⑥⑦⑧", () => {
  it("논문은 연도·제목 링크·이 기관 저자 칩·순번 라벨·paper_org 꼬리표", () => {
    const html = render(<InstitutionPapers papers={detail.libraryPapers} backPath={backPath} />);
    expect(html).toContain("2017");
    expect(html).toContain(`href="${withFrom(`/papers/${P17}`, backPath)}"`);
    expect(html).toContain(`href="${withFrom("/authors/alice-a", backPath)}"`);
    expect(html).toContain("1저자");
    expect(html).toContain("논문 단위 기관"); // via paper_org
    expect(render(<InstitutionPapers papers={[]} backPath={backPath} />)).toContain("아직 이 기관의 서재 논문이 없습니다");
  });
  it("근거 배지(기관 스펙 §15.2) — 저자 칩이 없는 두 근거만: 첫 쪽 바이라인·논문 단위 기관(논문 허브와 같은 말) · 저자 소속 행엔 배지가 없다", () => {
    const byline = { id: "00000000-0000-4000-8000-000000000012", title: "Qwen3 Technical Report", year: "2025", via: "paper_byline" as const, authors: [], authorCount: 0 };
    const html = render(<InstitutionPapers papers={[...detail.libraryPapers, byline]} backPath={backPath} />);
    expect(html).toContain("첫 쪽 바이라인");
    expect(html.match(/논문 단위 기관/g)).toHaveLength(1);
    const authorOnly = render(<InstitutionPapers papers={[detail.libraryPapers[0]]} backPath={backPath} />);
    expect(authorOnly).not.toContain("첫 쪽 바이라인");
    expect(authorOnly).not.toContain("논문 단위 기관");
    expect(authorOnly).not.toContain("저자 소속"); // author_affiliation은 옆 저자 칩이 근거다
  });
  it("저자 표는 편수와 '→ 현재'(다를 때만·접혔으면 기관 링크)", () => {
    const html = render(<InstitutionAuthors rows={detail.authorRows} backPath={backPath} />);
    expect(html).toContain("Alice A");
    expect(html).toContain("Bob B");
    expect((html.match(/→ 현재/g) ?? []).length).toBe(1); // currentDiffers 행만
    expect(html).toContain("Meta AI");
    expect(html).toContain('href="/institutions/meta"'); // 접힌 현재 소속 → 기관 페이지
  });
  it("유입·유출 표는 저자·옮긴 때(두 근거 사이)·상대 기관·근거, 0건이면 문구 · 머리에 지도의 오간 사람 렌즈 링크", () => {
    const html = render(<InstitutionMoves movesIn={detail.movesIn} movesOut={detail.movesOut} backPath={backPath} slug="google" />);
    expect(html).toContain("유입 없음");
    expect(html).toContain("Alice A");
    expect(html).toContain("Meta");
    expect(html).toContain("2021년 6월과 2023년 3월 사이"); // 옮긴 날은 모른다 — 두 근거의 사이(사용자 11-16)
    expect(html).toContain("2023년 3월 첫 쪽"); // 도착 근거 — 날짜와 무엇의 날짜인가
    expect(html).not.toContain("현재 소속");
    expect(html).toContain("지도에서 보기 →");
    expect(html).toContain("lens=moves");
    expect(render(<InstitutionMoves movesIn={[]} movesOut={[]} backPath={backPath} slug="google" />)).not.toContain("지도에서 보기");
  });
});

describe("TrajectoryBars — ⑤", () => {
  it("연도 오름 · 영역 hue · 잔여는 회색·'잔여' 라벨 · 0건이면 블록 생략", () => {
    const html = render(<TrajectoryBars trajectory={detail.trajectory} areaMeta={detail.areaMeta} />);
    expect(html.indexOf("2017")).toBeLessThan(html.indexOf("2021"));
    expect(html).toContain(`background:${anchorInks("#7aa2f7").mid}`); // 궤적 막대 = 번짐 없는 중간 색(여러 앵커가 이어 붙는다)
    expect(html).toContain("var(--muted)"); // 잔여(areaMeta 밖)
    expect(html).toContain("잔여 1편"); // 조각 title = RESIDUAL_ANCHOR.name
    expect(render(<TrajectoryBars trajectory={[]} areaMeta={{}} />)).toBe("");
  });
});

describe("MovementGraph — ③", () => {
  it("노드 원·반경·방향 화살 marker·title 툴팁 저자 이름 · 토글 버튼", () => {
    const nodes = [
      { id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4 },
      { id: "m", slug: "meta", name: "Meta", papers: 2 },
    ];
    const raw = layoutMovementGraph(buildMovementGraph(nodes, [{ fromId: "d", toId: "m", authorId: "a", authorName: "Alice A" }]));
    const html = render(<MovementGraph raw={raw} collapsed={raw} />);
    expect(html).toContain("<svg");
    expect(html).toContain("marker-end");
    expect(html).toContain("<title>Alice A</title>");
    expect(html).toContain("상위로 접기");
    expect(html).toContain('href="/institutions/meta"');
  });
  it("노드 0개면 블록째 생략", () => {
    const empty = layoutMovementGraph({ nodes: [], edges: [] });
    expect(render(<MovementGraph raw={empty} collapsed={empty} />)).toBe("");
  });
});

describe("AliasTable — ⑨", () => {
  it("raw·층·출처·시각 · 재지정 select(기존 + 새 기관…) · 되돌리기는 canRevert일 때만 · pending 배지", () => {
    const html = render(<AliasTable rows={detail.aliases} institutions={[{ institutionId: "g", name: "Google" }]} />);
    expect(html).toContain("Google Brain");
    expect(html).toContain("논문 소속"); // layer 라벨
    expect(html).toContain("규칙"); // source 라벨
    expect(html).toContain("새 기관…");
    expect(html).toContain("3회 실패 — 재시도");
    // 귀속된 행(institutionId 있음)은 pending일 때만 재시도 — 여기선 DeepMind 배지 1 + 그 행 버튼 1뿐이다.
    expect((html.match(/재시도/g) ?? []).length).toBe(2);
    expect((html.match(/되돌리기/g) ?? []).length).toBe(1); // canRevert 행만
  });
  it("0행이면 표 없이 안내 한 줄", () => {
    const html = render(<AliasTable rows={[]} institutions={[]} />);
    expect(html).toContain("이 기관으로 접힌 표기가 없습니다");
    expect(html).not.toContain("<table");
  });
});

// 쓰이지 않는 옛 표기(§15.6 — occurrences.ts가 등장 0으로 판정한 원장 행)는 지우지 않고 접는다 — 접힌 쪽도 같은 표라 버튼이 선다.
describe("AliasSections — 쓰이지 않는 옛 표기 접힘", () => {
  const unusedRow: InstitutionDetail["aliases"][number] = {
    raw: "Stanford University", institutionId: INST_ID, source: "llm", layer: "author_affiliation", decidedAt: at, verifyAttempts: 0,
    attemptsExhausted: false, latestRevision: null, canRevert: false, unused: true,
  };
  it("쓰이는 표기는 표, 옛 표기는 <details> 접힘(수·까닭) — 표 둘", () => {
    const html = render(<AliasSections rows={[...detail.aliases, unusedRow]} institutions={[{ institutionId: "g", name: "Google" }]} />);
    const fold = html.indexOf("<details");
    expect(fold).toBeGreaterThan(html.indexOf("Google Brain")); // 쓰이는 표가 먼저
    expect(html.indexOf("Stanford University")).toBeGreaterThan(fold); // 옛 표기는 접힌 쪽에만
    expect(html).toContain("쓰이지 않는 옛 표기 1개");
    expect(html).toContain("판정 이력이 남아 있어 지우지 않고 접어 둡니다");
    expect((html.match(/<table/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/<details[^>]* open/); // 기본은 접힘
  });
  it("전부 옛 표기면 안내 한 줄 + 접힘 · 옛 표기가 없으면 접힘이 없다(전과 같은 표 하나)", () => {
    const only = render(<AliasSections rows={[unusedRow]} institutions={[]} />);
    expect(only).toContain("지금 쓰이는 표기가 없습니다.");
    expect(only).not.toContain("이 기관으로 접힌 표기가 없습니다");
    expect((only.match(/<table/g) ?? []).length).toBe(1);
    const none = render(<AliasSections rows={detail.aliases} institutions={[]} />);
    expect(none).not.toContain("<details");
    expect(none).toBe(render(<AliasTable rows={detail.aliases} institutions={[]} />));
  });
});

// 재지정 폼(alias-reassign-form — 표와 인박스 alias 카드가 같이 쓴다)의 선택 → PATCH 본문 조립(institution-labels reassignChoice).
describe("reassignChoice — 재지정 폼 본문", () => {
  const options = [{ value: "g", label: "Google" }, { value: "__new__", label: "새 기관…" }];
  it("고른 것이 없으면 null(제출 없음) · 기존 기관은 institutionId + 이름", () => {
    expect(reassignChoice("", "", "", options)).toBeNull();
    expect(reassignChoice("g", "", "", options)).toEqual({ ok: true, body: { institutionId: "g" }, label: "Google" });
  });
  it("새 기관 — 이름 trim · 빈 상위는 null(최상위) · 이름이 비면 오류 문구", () => {
    expect(reassignChoice("__new__", "  Fresh Lab ", " ", options))
      .toEqual({ ok: true, body: { newInstitution: { name: "Fresh Lab", parentSlug: null } }, label: "Fresh Lab" });
    expect(reassignChoice("__new__", "X", "alphabet", options))
      .toEqual({ ok: true, body: { newInstitution: { name: "X", parentSlug: "alphabet" } }, label: "X" });
    expect(reassignChoice("__new__", "  ", "", options)).toEqual({ ok: false, error: "새 기관 이름을 입력하세요" });
  });
});

// ── 미귀속 표기 절(/institutions 하단 — §8 보강). 페이지가 async 서버 컴포넌트라 절 자체는 렌더 테스트가
//    못 잡고, 여기서 닫는 것은 **재사용 경계**다: 같은 AliasTable이 기관 문맥 없이도 세 버튼을 바르게 그리는가.
describe("미귀속 표기 — AliasTable 재사용", () => {
  const orphans: InstitutionDetail["aliases"] = [
    {
      raw: "Fresh Lab", institutionId: null, source: "pending", layer: "author_affiliation", decidedAt: null, verifyAttempts: 0,
      attemptsExhausted: false, latestRevision: null, canRevert: false, unused: false,
    },
    {
      raw: "Independent Researcher", institutionId: null, source: "llm", layer: "author_affiliation", decidedAt: at, verifyAttempts: 0,
      attemptsExhausted: false,
      latestRevision: { id: "00000000-0000-4000-8000-0000000000r2", action: "skip", actor: "llm", reason: "기관 아님", createdAt: at, revertedById: null },
      canRevert: true, unused: false,
    },
  ];
  // 재시도 버튼은 pending뿐 아니라 **미귀속 전량**에 선다: "기관 아님"(llm·institution_id null) 판정도
  // 다시 물을 진입점이 있어야 절 설명문("다음 승격 회차로 되돌릴 수 있습니다")이 사실이 된다.
  it("미귀속 행은 둘 다 재시도, 원장 행 있는 skip은 되돌리기 — 재지정 select는 둘 다", () => {
    const html = render(<AliasTable rows={orphans} institutions={[{ institutionId: "g", name: "Google" }]} />);
    expect(html).toContain("Fresh Lab");
    expect(html).toContain("Independent Researcher");
    expect((html.match(/재시도/g) ?? []).length).toBe(2); // pending + "기관 아님" 둘 다
    expect((html.match(/되돌리기/g) ?? []).length).toBe(1); // canRevert 행만
    expect((html.match(/재지정…/g) ?? []).length).toBe(2); // 두 행 다 재지정 가능
    expect(html).toContain("자동 처리 대기");
  });
  it("0행이면 표가 없다 — 페이지는 이 빈 문구 대신 **절째** 생략한다(문구가 기관 문맥의 말이라서)", () => {
    const html = render(<AliasTable rows={[]} institutions={[]} />);
    expect(html).not.toContain("<table");
    expect(html).toContain("이 기관으로 접힌 표기가 없습니다");
  });
});

// /institutions 백링크(리뷰 라운드 1 ②) — 페이지가 async라 직접 렌더는 못 하고, 그 페이지가 의지하는
// 왕복(발신 /authors → withFrom → 수신 backTarget)을 여기서 못박는다. D12로 "/institutions"가 아직
// 허용 목록에 없어도 **발신처가 /authors라서** 이 왕복은 지금도 산다.
describe("/institutions 백링크 왕복", () => {
  it("저자 페이지가 실어 보낸 ?from=/authors를 backTarget이 되돌려 준다", () => {
    const href = withFrom("/institutions", "/authors");
    expect(href).toBe(`/institutions?from=${encodeURIComponent("/authors")}`);
    expect(backTarget("/authors", "/authors")).toBe("/authors");
    expect(backTarget(undefined, "/authors")).toBe("/authors"); // ?from 부재면 폴백
  });
});
