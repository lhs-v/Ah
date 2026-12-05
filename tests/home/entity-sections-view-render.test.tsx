/**
 * EntitySectionsView 정적 렌더 — 이 리포 최초의 컴포넌트 렌더 테스트.
 *
 * "컴포넌트 테스트 인프라가 없다"는 그동안의 전제는 절반만 참이었다 — jsdom·testing-library 없이도
 * `renderToStaticMarkup` + 라우터 컨텍스트 스텁이면 서버 컴포넌트 트리를 문자열로 뽑을 수 있다
 * (F-Task 4 리뷰가 12줄 스크래치로 실증). 여기서 잡는 계약은 **JSX 조건 가드**다 — 순수 함수
 * (splitBannerTitles) 테스트는 빈 배열에도 {shown:[], rest:0}을 돌려주므로, 가드가 죽어 빈 배너가
 * 서도 초록이었다(리뷰 무력화 실측: 가드 제거 후 1433건 전부 통과). 렌더까지 봐야 닫힌다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { fmtDayKo } from "@/app/format-time";
import { EntitySectionsView } from "@/app/entity-sections-view";
import type { EntityHistoryView } from "@/classify/entity-history";
import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";

// useRouter()를 쓰는 클라 자식(SectionEditor)이 트리에 있어 컨텍스트만 스텁한다 — 메서드는 호출 안 됨.
const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const at = new Date("2026-08-07T00:00:00Z");

function render(view: EntityHistoryView, locked: boolean) {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <EntitySectionsView
        kind="method"
        id="00000000-0000-4000-8000-000000000001"
        slug="probe"
        descriptionSource="curated"
        cwcDescription={null}
        sections={{ definition: { text: "정의 본문", actor: "user", lockedAt: locked ? at : null, updatedAt: at } }}
        view={view}
      />
    </AppRouterContext.Provider>,
  );
}

const candidates = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ paperId: `00000000-0000-4000-8000-00000000010${i}`, title: `논문${i}` }));

describe("EntitySectionsView 배너 가드", () => {
  it("잠긴 절에 후보가 있으면 배너가 선다 — 3편 호명 + 외 N편", () => {
    const html = render(
      { provenance: {}, updateCandidates: { definition: candidates(5) }, history: [] },
      true,
    );
    expect(html).toContain("이 절과 관련된 새 논문 5편");
    expect(html).toContain("논문0");
    expect(html).toContain("논문2");
    expect(html).not.toContain("논문3"); // 상한 3편 — 나머지는 숫자로
    expect(html).toContain("외 2편");
    // method 갈래 backPath 핀(Task 6 리뷰 minor 3) — 배너 논문 링크의 ?from이 개념 페이지로 복귀.
    expect(html).toContain(`from=${encodeURIComponent("/concepts/probe")}`);
  });

  it("잠긴 무후보 절(빈 배열 키)에는 배너가 없다 — 키 존재로 판정하면 여기서 빈 배너가 선다", () => {
    const html = render(
      { provenance: {}, updateCandidates: { definition: [] }, history: [] },
      true,
    );
    expect(html).not.toContain("새 논문");
  });
});

// ── kind=benchmark 디스패치(벤치마크 플랜 Task 6) — backPath·Markdown 두 분기 핀 ─────────────
describe("EntitySectionsView kind=benchmark", () => {
  const emptyView = { provenance: {}, updateCandidates: {}, history: [] };

  // 반대 갈래 핀(Task 6 리뷰 minor 3 — 6681a8b 분기 핀 규율 동형): benchmark 갈래만 핀하면
  // 삼항을 상수로 접는 회귀(전부 ConceptMarkdown·전부 /benchmarks)가 초록으로 남는다.
  it("kind=task — TaskMarkdown(CWC 내부 링크 재작성)과 /tasks backPath를 받는다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="task"
          id="00000000-0000-4000-8000-000000000003"
          slug="probe"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "user", lockedAt: at, updatedAt: at },
            usage: { text: "관련: [정책](/task/policy-gradient)", actor: "llm", lockedAt: null, updatedAt: at },
          }}
          view={{ ...emptyView, updateCandidates: { definition: candidates(1) } }}
        />
      </AppRouterContext.Provider>,
    );
    // TaskMarkdown 핀 — rewriteTaskLinks가 CWC 내부 링크를 /tasks/<slug>로 재작성한다.
    // ConceptMarkdown으로 접히면 재작성이 없어 /task/policy-gradient 원문이 남는다.
    expect(html).toContain('href="/tasks/policy-gradient"');
    expect(html).not.toContain('href="/task/policy-gradient"');
    // backPath 핀 — 배너 논문 링크의 ?from이 분야 페이지로 복귀(벤치마크로 접히면 여기서 빨강).
    expect(html).toContain(`from=${encodeURIComponent("/tasks/probe")}`);
    expect(html).not.toContain(`from=${encodeURIComponent("/benchmarks/probe")}`);
  });

  it("backPath가 /benchmarks/<slug>다 — 배너 논문 링크의 ?from이 벤치마크 페이지로 복귀한다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="benchmark"
          id="00000000-0000-4000-8000-000000000002"
          slug="aime-2024"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{ definition: { text: "정의 본문", actor: "user", lockedAt: at, updatedAt: at } }}
          view={{ ...emptyView, updateCandidates: { definition: candidates(1) } }}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain(`from=${encodeURIComponent("/benchmarks/aime-2024")}`);
    expect(html).not.toContain(`from=${encodeURIComponent("/tasks/aime-2024")}`);
  });

  it("벤치마크 절은 ConceptMarkdown(KaTeX)로 렌더된다 — 수식·지표가 오는 절이라 분야식 링크 재작성이 아니다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="benchmark"
          id="00000000-0000-4000-8000-000000000002"
          slug="aime-2024"
          descriptionSource={null}
          cwcDescription={null}
          sections={{ usage: { text: "정확도 $\\frac{k}{n}$ 지표.", actor: "llm", lockedAt: null, updatedAt: at } }}
          view={emptyView}
        />
      </AppRouterContext.Provider>,
    );
    // KaTeX 산출물 마커 — TaskMarkdown(수식 미지원)이면 $ 원문이 그대로 남고 katex 클래스가 없다.
    expect(html).toContain("katex");
  });
});

// ── kind=author(저자 사이클 §9 ④) — 절 라벨이 kind로 갈린다. historyRow의 kind 인자를 지우고
// SECTION_LABEL_BY_KIND.method로 고정하는 뮤턴트는 여기서만 빨갛다.
describe("EntitySectionsView kind=author — SECTION_LABEL_BY_KIND", () => {
  it("usage h2가 '내 서재에서'(2026-11-27), 이력 행 절 라벨이 '누구인가' — 개념 쪽 '정의'·'서재에서의 쓰임'은 나오지 않는다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="author"
          id="00000000-0000-4000-8000-000000000009"
          slug="ilya-sutskever"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at },
            usage: { text: "서재 궤적 본문", actor: "llm", lockedAt: null, updatedAt: at },
          }}
          view={{
            provenance: {}, updateCandidates: {},
            history: [{
              sectionKey: "definition", action: "create", actor: "llm", before: null, after: "정의 본문",
              reason: "첫 프로필", sourcePaperTitle: null, createdAt: at,
            }],
          }}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("내 서재에서");
    expect(html).toContain("누구인가");
    expect(html).not.toContain("서재에서의 쓰임");
    expect(html).not.toContain(">정의<");
  });
});

// ── kind=author(저자 사이클 T7) — backPath·라벨 표 디스패치 핀 ─────────────────────────────
describe("EntitySectionsView kind=author", () => {
  it("backPath가 /authors/<slug>이고 usage h2가 '내 서재에서'(SECTION_LABEL_BY_KIND.author)", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="author"
          id="00000000-0000-4000-8000-000000000004"
          slug="ilya-sutskever"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "user", lockedAt: at, updatedAt: at },
            usage: { text: "서재 궤적 본문", actor: "llm", lockedAt: null, updatedAt: at },
          }}
          view={{ provenance: {}, updateCandidates: { definition: candidates(1) }, history: [] }}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain(`from=${encodeURIComponent("/authors/ilya-sutskever")}`);
    expect(html).not.toContain(`from=${encodeURIComponent("/benchmarks/ilya-sutskever")}`);
    expect(html).toContain("내 서재에서");
  });

  // 2026-12-06 멈춤 — 호출 종류 설계 §4.4: '내 서재에서'는 페이지 머리에서 내렸고 LLM도 더 쓰지 않는다. 저장된 글(저자 846 · 기관 108 —
  // 사람이 고쳐 잠근 글도)은 지우지 않고 여기 관리(▸) 안 절 보기에서 본문 · 출처 · ✎ · 잠금이 그대로 보인다(머리에는 없으니 되풀이도 아니다).
  it("관리 안 절 보기에서 '내 서재에서' 본문과 ✎가 보인다 — 저장된 글(LLM이 쓴 글)", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="author"
          id="00000000-0000-4000-8000-000000000005"
          slug="ilya-sutskever"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at },
            usage: { text: "서재에서는 GPT 계열의 첫 저자다.", actor: "llm", lockedAt: null, updatedAt: at },
          }}
          view={{ provenance: {}, updateCandidates: {}, history: [] }}
        />
      </AppRouterContext.Provider>,
    );
    const usage = html.slice(html.indexOf(">내 서재에서<")); // 이 절의 블록 — 정의 메타 줄의 ✎(그 앞)와 섞이지 않게 자른다
    expect(html).toContain(">내 서재에서<");
    expect(usage).toContain("서재에서는 GPT 계열의 첫 저자다.");
    expect(usage).toContain("✎");
    expect(usage).not.toContain("잠금 해제");
  });

  it("사람이 고쳐 잠근 '내 서재에서'도 본문 · ✎ · 잠금 · 출처가 그대로 보인다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="author"
          id="00000000-0000-4000-8000-000000000006"
          slug="ilya-sutskever"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at },
            usage: { text: "서재에서는 GPT 계열의 첫 저자다.", actor: "user", lockedAt: at, updatedAt: at },
          }}
          view={{
            provenance: { usage: { action: "user_edit", actor: "user", at, sourcePaperId: null, sourcePaperTitle: null } },
            updateCandidates: {}, history: [],
          }}
        />
      </AppRouterContext.Provider>,
    );
    const usage = html.slice(html.indexOf(">내 서재에서<"));
    expect(html).toContain(">내 서재에서<");
    expect(usage).toContain("서재에서는 GPT 계열의 첫 저자다.");
    expect(usage).toContain("✎");
    expect(usage).toContain("잠금 해제");
    expect(usage).toContain(`${fmtDayKo(at)} 내가 수정 · 잠김`);
  });
});

// ── 4절 루프(개념 층 §4 ②) — SECTION_KEYS 순서대로, 빈 절은 렌더 안 함 ──────────────
describe("EntitySectionsView — SECTION_KEYS 4절", () => {
  const emptyView = { provenance: {}, updateCandidates: {}, history: [] };
  const sec = (text: string) => ({ text, actor: "llm" as const, lockedAt: null, updatedAt: at });

  it("history·usage·related가 SECTION_KEYS 순서로 서고, 빈 절(related)은 서지 않는다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="method" id="00000000-0000-4000-8000-000000000004" slug="probe"
          descriptionSource="curated" cwcDescription={null}
          sections={{ definition: sec("정의 본문"), history: sec("역사 본문"), usage: sec("쓰임 본문") }}
          view={emptyView}
        />
      </AppRouterContext.Provider>,
    );
    const iHistory = html.indexOf(SECTION_LABEL_BY_KIND.method.history);
    const iUsage = html.indexOf(SECTION_LABEL_BY_KIND.method.usage);
    expect(iHistory).toBeGreaterThan(-1);
    expect(iUsage).toBeGreaterThan(iHistory); // SECTION_KEYS = definition·history·usage·related
    expect(html).toContain("역사 본문");
    expect(html).not.toContain(SECTION_LABEL_BY_KIND.method.related); // 빈 절은 h2도 없다
  });

  it("hideHistory면 수정 이력 접이식이 사라진다(개념 페이지는 병합 타임라인이 대신한다)", () => {
    const view = {
      ...emptyView,
      history: [{
        sectionKey: "definition" as const, action: "create" as const, actor: "llm" as const,
        before: null, after: "본문", reason: null, sourcePaperTitle: null, createdAt: at,
      }],
    };
    const base = { kind: "method" as const, id: "00000000-0000-4000-8000-000000000005", slug: "probe",
      descriptionSource: "curated" as const, cwcDescription: null, sections: { definition: sec("정의") } };
    const shown = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}><EntitySectionsView {...base} view={view} /></AppRouterContext.Provider>,
    );
    const hidden = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}><EntitySectionsView {...base} view={view} hideHistory /></AppRouterContext.Provider>,
    );
    expect(shown).toContain("수정 이력 1건");
    expect(hidden).not.toContain("수정 이력");
    // 이력 행의 날짜는 절대 날짜(기관 스펙 §17.1 규칙 2 · 2단계) — 옛 상대 시각 "N일 전"은 읽는 날마다 뜻이 바뀐다
    expect(shown).toContain(`>${fmtDayKo(at)}<`);
    expect(fmtDayKo(new Date(2026, 9, 20, 15, 0))).toBe("2026년 10월 20일");
    expect(shown).not.toMatch(/\d+(일|시간|분) 전|방금/);
  });
});
