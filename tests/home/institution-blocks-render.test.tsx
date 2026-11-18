/**
 * 기관 페이지 블록 정적 렌더(기관 스펙 §17.4 기관 — 방향 A "자리 줄") — page.tsx는 async 서버 컴포넌트라 정적 렌더가 안 되고,
 * 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다(저자 §9와 같은 판단). 사람 표·논문 목록 둘(클라 블록)은
 * tests/home/position-line-render.test.tsx가 맡는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { anchorInks } from "@/graph/light-color";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { InstitutionHeader, externalLinkLabels } from "@/app/institutions/institution-header";
import { InstitutionProfileFull, InstitutionProfileSection } from "@/app/institutions/institution-profile-section";
import { InstitutionChildren, paperScopeHref, parsePaperScope } from "@/app/institutions/institution-tables";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { AliasSections, AliasTable } from "@/app/institutions/alias-table";
import { reassignChoice } from "@/app/institutions/institution-labels";
import { buildMovementGraph, layoutMovementGraph } from "@/app/institutions/movement-layout";
import { backTarget, withFrom } from "@/app/nav-back";
import type { InstitutionDetail } from "@/classify/lens-queries";
import type { InstitutionPositionsView } from "@/institutions/position-view";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const at = new Date("2026-09-10T03:00:00Z");
const INST_ID = "00000000-0000-4000-8000-0000000000d1";
const P17 = "00000000-0000-4000-8000-000000000010";
const P23 = "00000000-0000-4000-8000-000000000011";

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
  authorRows: [],
  movesIn: [],
  movesOut: [],
  trajectory: [{ year: "2017", area: "llm", count: 2 }, { year: "2021", area: "residual", count: 1 }],
  areaMeta: { llm: { name: "Large language models", hue: "#7aa2f7", position: 1 } },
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

// ── 산하를 둔 기관(기관 스펙 §15.6 — family.ts) — 산하 포함 3편 = 그 기관 자체 1편(P30) + 산하 두 곳(DeepMind 2편 · Research 1편)
//    — P17은 두 산하에 함께 걸려 산하 포함 수에서 한 번만 센다(합 4 ≠ 3).
const P30 = "00000000-0000-4000-8000-000000000030";
const parentDetail: InstitutionDetail = {
  ...detail,
  institutionId: "00000000-0000-4000-8000-0000000000g1", slug: "google", name: "Google", parent: null,
  paperCount: 1, authorCount: 1, latestYear: "2024",
  libraryPapers: [{ id: P30, title: "Direct Paper", year: "2024", via: "author_affiliation", authors: [], authorCount: 1 }],
  family: {
    paperCount: 3,
    children: [{ slug: "google-deepmind", name: "Google DeepMind", papers: 2 }, { slug: "google-research", name: "Google Research", papers: 1 }],
    papers: [],
  },
};
/** 머리 수 — 자리 줄 재료(position-view header)를 그대로 받는다(아래 블록과 같은 셈). */
const counts = (over: Partial<InstitutionPositionsView["header"]> = {}): InstitutionPositionsView["header"] =>
  ({ papers: 15, people: 103, years: "2017–2025", allTeamOnly: false, ...over });

describe("머리(§17.4) — 이름 · 상위 · 산하 수 · 서재 논문 · 논문에 적힌 사람 · 해 · 밖 링크(수는 아래 블록과 같은 셈)", () => {
  it("잎·산하 기관 — `Google 산하 · 서재 논문 15편 · 논문에 적힌 사람 103명 · 2017–2025` · 옛 말(계열·직접·저자 N명·최근)은 없다", () => {
    const html = render(<InstitutionHeader detail={{ ...detail, links: [{ kind: "homepage", url: "https://deepmind.google", reason: "공식" }] }} counts={counts()} childCount={0} />);
    expect(html).toContain("<h1");
    expect(html).toContain('href="/institutions/google"'); // 상위로
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("Google 산하 · 서재 논문 15편 · 논문에 적힌 사람 103명 · 2017–2025 · 홈페이지 ↗");
    for (const old of ["계열", "직접", "저자 2명", "최근", "프로필 없음"]) expect({ old, has: text.includes(old) }).toEqual({ old, has: false });
  });
  it("산하를 둔 기관은 `산하 기관 N곳`(범위 주소가 없을 때) · 팀 이름으로만 적힌 논문뿐이면 `N편 모두 팀 이름으로만 적힘`(\"사람 0명\"이 뜻을 거꾸로 전하지 않게)", () => {
    const text = render(<InstitutionHeader detail={parentDetail} counts={counts({ papers: 3, people: 41, years: "2017–2024" })} childCount={2} />).replace(/<[^>]+>/g, "");
    expect(text).toContain("산하 기관 2곳 · 서재 논문 3편 · 논문에 적힌 사람 41명 · 2017–2024");
    const team = render(<InstitutionHeader detail={detail} counts={counts({ papers: 8, people: 0, allTeamOnly: true, years: "2024–2026" })} childCount={0} />).replace(/<[^>]+>/g, "");
    expect(team).toContain("서재 논문 8편 · 8편 모두 팀 이름으로만 적힘");
    expect(team).not.toContain("사람 0명");
  });
  it("밖 링크 이름 — 같은 종류가 둘이면 호스트를 괄호로(머리 줄의 ` · ` 구분과 겹치지 않게)", () => {
    expect(externalLinkLabels([
      { kind: "research", url: "https://qwen.readthedocs.io/en/v3.0/" }, { kind: "research", url: "https://www.alibabagroup.com/qwen" }, { kind: "github", url: "https://github.com/QwenLM" },
    ])).toEqual(["연구(qwen.readthedocs.io)", "연구(alibabagroup.com)", "GitHub"]);
  });
});

describe("범위 고르기(§17.1) · 산하 기관", () => {
  const parentPath = "/institutions/google";
  /** 글이 text인 링크의 여는 태그 — 속성 순서에 기대지 않는다. */
  const tagOf = (html: string, text: string) => {
    const end = html.indexOf(`>${text}</a>`);
    return end < 0 ? "" : html.slice(html.lastIndexOf("<a", end), end + 1);
  };
  it("머리 줄의 작은 전환(코디네이터 11-18) — `Google과 산하 기관 2곳 | Google만` · 고른 칸 aria-current · 링크 전환(?scope=direct)", () => {
    expect(parsePaperScope(undefined)).toBe("family");
    expect(parsePaperScope("direct")).toBe("direct");
    expect(parsePaperScope(["direct", "family"])).toBe("direct");
    expect(parsePaperScope("Direct")).toBe("family"); // 오타·대소문자는 기본
    expect(paperScopeHref("google", "family")).toBe("/institutions/google");
    expect(paperScopeHref("google", "direct")).toBe("/institutions/google?scope=direct");
    expect(paperScopeHref("google", "direct", "/institutions")).toBe(`/institutions/google?scope=direct&from=${encodeURIComponent("/institutions")}`);
    const scope = (value: "family" | "direct") => ({ value, familyHref: paperScopeHref("google", "family"), directHref: paperScopeHref("google", "direct") });
    const fam = render(<InstitutionHeader detail={parentDetail} counts={counts({ papers: 3, people: 41 })} childCount={2} scope={scope("family")} />);
    expect(fam).toContain('aria-label="범위 고르기"');
    expect(tagOf(fam, "Google과 산하 기관 2곳")).toContain('aria-current="page"');
    expect(tagOf(fam, "Google만")).toContain('href="/institutions/google?scope=direct"');
    expect(tagOf(fam, "Google만")).not.toContain("aria-current");
    expect(fam.replace(/<[^>]+>/g, "")).toContain("Google과 산하 기관 2곳Google만 · 서재 논문 3편");
    const direct = render(<InstitutionHeader detail={parentDetail} counts={counts({ papers: 1, people: 9 })} childCount={2} scope={scope("direct")} />);
    expect(tagOf(direct, "Google만")).toContain('aria-current="page"');
    expect(direct.replace(/<[^>]+>/g, "")).not.toContain("산하 기관 2곳 ·"); // 전환이 산하 수 칸을 대신한다
  });

  it("범위를 따르는 이름(page 배선) — 막대 제목 · 논문 고르기 둘 · 팀 이름 덧말(수가 첫째 목록에서 나온다)은 범위 이름 xs, 사람 고르기는 기관 이름 x", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/institutions/[slug]/page.tsx"), "utf8");
    expect(src).toContain('const xs = scopeName(x, fam != null && scope === "family");');
    expect(src).toContain("<TrajectoryBars name={xs}");
    expect(src).toContain("ownLabel={ownPapersText(xs, view.ownPapers.length)}");
    expect(src).toContain("beforeLabel={beforePapersText(xs, view.beforePapers.length)}");
    expect(src).toContain("teamPeopleNote(xs, view.teamOnlyPapers, view.header.allTeamOnly)");
    expect(src).toContain("peopleViewText(v, x, view.counts[v])");
  });
  it("산하 기관 표 — 이름 → 그 기관 페이지(복귀 좌표) · 편수 · 합이 산하 포함 수와 갈리는 까닭을 글로 · 산하 없으면 블록 없음", () => {
    const html = render(<InstitutionChildren name="Google" family={parentDetail.family!} directCount={parentDetail.paperCount} backPath={parentPath} />);
    expect(html).toContain("산하 기관 2곳");
    expect(html).toContain(`href="${withFrom("/institutions/google-deepmind", parentPath)}"`);
    expect(html.indexOf("Google DeepMind")).toBeLessThan(html.indexOf("Google Research")); // 편수 내림(로더 순서 그대로)
    expect(html).toContain("Google과 산하 기관이 소속으로 적힌 논문 3편은 Google 자체 1편과 산하 기관 논문을 합친 수입니다 — 두 곳에 함께 적힌 논문은 한 번 셉니다.");
    expect(html).not.toContain("title="); // 정보가 호버에만 있지 않다
    expect(html).not.toMatch(/계열|직접/);
    expect(render(<InstitutionChildren name="Google" family={{ ...parentDetail.family!, children: [] }} directCount={1} backPath={parentPath} />)).toBe("");
  });
});

describe("소개 두 줄 + 더 보기 · 관리 안 전문", () => {
  it("소개는 두 줄 높이로 잘라 두고 `더 보기`(누르는 높이 44) — 출처 배지(정리됨)는 여기 없다 · 전문은 관리 안", () => {
    const d = { ...detail, description: { text: "Google의 **연구 조직**.", source: "curated" as const } };
    const html = render(<InstitutionProfileSection detail={d} />);
    expect(html).toContain("<strong>연구 조직</strong>");
    expect(html).toContain("더 보기");
    expect(html).toContain("max-height:");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("정리됨");
    expect(render(<InstitutionProfileFull detail={d} />)).toContain("<strong>연구 조직</strong>");
    expect(render(<InstitutionProfileFull detail={detail} />)).toBe("");
  });
  it("없으면 까닭 한 줄 — 서재 논문이 문턱 미만이면 자동 소개가 오지 않는다", () => {
    expect(render(<InstitutionProfileSection detail={detail} />)).toContain("아직 소개가 없습니다 — 서재 논문이 3편 이상이면 자동으로 씁니다.");
  });
});

describe("해마다 막대(§17.4) — 범례 글(호버 전용 없음) · 줄마다 그 해의 수와 영역별 수를 글로", () => {
  it("해 오름 · 영역 hue · 범례 `이름 N편` · 어느 영역에도 들지 않은 조각은 `그 밖의 영역` · title 없음 · 0건이면 블록 생략", () => {
    const html = render(<TrajectoryBars name="Google DeepMind" trajectory={detail.trajectory} areaMeta={detail.areaMeta} />);
    expect(html).toContain("해마다 Google DeepMind가 소속으로 적힌 논문");
    expect(html.indexOf("2017")).toBeLessThan(html.indexOf("2021"));
    expect(html).toContain(`background:${anchorInks("#7aa2f7").mid}`);
    expect(html).toContain('aria-label="2017년 2편 — Large language models 2편"');
    expect(html).toContain('aria-label="2021년 1편 — 그 밖의 영역 1편"');
    const legend = html.slice(html.indexOf("<ul"));
    expect(legend).toContain("Large language models");
    expect(legend).toContain("그 밖의 영역");
    expect(html).not.toContain("title=");
    expect(html).not.toContain("궤적");
    expect(render(<TrajectoryBars name="X" trajectory={[]} areaMeta={{}} />)).toBe("");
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
    expect(html).not.toMatch(/첫 쪽|바이라인|S2/); // 화면 말(§17.1 규칙 3)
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
