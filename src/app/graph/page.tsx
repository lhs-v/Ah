import Link from "next/link";
import { headers } from "next/headers";
import { db } from "@/db/client";
import { and, eq } from "drizzle-orm";
import { methods } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
import { loadSkyOrder } from "@/anchors/sky-order-store";
import { loadJournal } from "@/journal/sessions";
import { isSlot, toLens } from "@/graph/journal-lens";
import { cometRuleOf } from "@/graph/comet-rise";
import { timeScaleOf } from "@/graph/singularity";
import { backTarget, backLabel, backLinkRedundant } from "@/app/nav-back";
import { NAV_TAB_HREFS, NAV_BAR_H } from "@/app/nav-tabs";
import { FS } from "@/app/home/home-scale";
import Graph3Client from "./graph3-client";

export const dynamic = "force-dynamic";

/** 터치 기기 UA(지도 UX §3.1 — 서버 첫 렌더부터 터치 레이아웃). iPadOS 데스크톱 모드(Macintosh UA)는 잡히지 않는다 — 폭 분기에 맡긴다. */
const MOBILE_UA = /Android|iPhone|iPad/;

// Next.js 16: searchParams는 Promise — await 필수 (wiki/[slug]/page.tsx params 처리와 동일 패턴).
export default async function GraphPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  // focus 파라미터: /graph?focus=<paperId> — 뷰어 팝오버 "지도에서 점화" 링크 진입점(§3.4 연동).
  const focus = typeof searchParams.focus === "string" ? searchParams.focus : undefined;
  // arrive 파라미터(F-1 §6.6): /graph?focus=&arrive=1 — 지도 입장 의식(낙하 입장 연출 선행 후 focus 점화 1회).
  const arrive = searchParams.arrive === "1";
  // session 파라미터(일지 2묶음): /graph?session=sN — 일지 두루마리 "지도에서 보기". 자리(sN)는 일지와 같은 값(journal-lens slotOf).
  const session = isSlot(searchParams.session) ? searchParams.session : undefined;
  // layout 파라미터(지도 UX 스펙 §3): /graph?layout=touch = 폭과 무관하게 폴드 터치 레이아웃(칩 줄·아래 시트) — 데스크톱에서 검수할 때 쓴다.
  //   없으면 클라가 폭으로 분기(home-scale GRAPH_TOUCH_MAX_W·GRAPH_COVER_MAX_W).
  //   요청 user-agent가 Android·iPhone·iPad면 **서버부터** 터치 레이아웃(?layout=touch 강제와 같은 경로) — SSR이 데스크톱 컨트롤 창을
  //   먼저 냈다가 마운트 후 터치로 갈아타는 구간(폴드 실측 첫 3~6초 깜빡임)을 없앤다. 데스크톱 UA는 그대로(폭 분기). 연출은 하나로 늘 켜짐(플래그 없음).
  const ua = (await headers()).get("user-agent") ?? "";
  const layoutTouch = searchParams.layout === "touch" || MOBILE_UA.test(ua);
  // TODO(시연 제거): 인용 속도 실측이 생기면 삭제 — /graph?comets=demo(지도 연출 4묶음 B): 별 혜성 연출 확인용 시연(가짜 정규화 속도, 수 표시 없음).
  const cometsDemo = searchParams.comets === "demo";
  // 혜성 기준(지도 UX §11, 2026-11-18): 기본 = 규모 대비 성장률(rise — 주 2% 이상, 11-18 사용자 "도입"), 비교용 /graph?comets=velocity(예전 인용 속도).
  //   `?comets=`가 있으면(demo 말고) 지도 왼쪽 아래에 기준 고르기(성장률 · 예전 인용 속도)가 뜬다 — 화면에서 바로 바꾼다. 없으면 기본 화면 그대로. 정식이 되면 지운다.
  const cometsParam = typeof searchParams.comets === "string" ? searchParams.comets : undefined;
  const cometRuleDefault = cometRuleOf(cometsParam);
  const cometSwitch = cometsParam !== undefined && !cometsDemo;
  // 시안 비교(2026-11-07 겹침 개선): /graph?spread=0이면 이전 배치로 연다. 화면의 `겹침 개선`으로 바로 바꾼다. 새 배치를 고르면 지운다.
  const spreadDefault = searchParams.spread !== "0";
  const guidedDefault = searchParams.cam !== "0"; // 시안 비교(지도 UX §9) — 화면의 `구도`로 바로 바꾼다. 정식이 되면 지운다.
  const stripDefault = searchParams.strip !== "0";
  // 시안 비교(지도 UX §14 시간 축, 2026-11-25): `?tscale=log|even` — 있으면 지도에 고르기 줄. 정식이 되면 지운다.
  const tscaleParam = typeof searchParams.tscale === "string" ? searchParams.tscale : undefined;
  const timeScaleDefault = timeScaleOf(tscaleParam);
  const timeScaleSwitch = tscaleParam !== undefined;
  const peopleDefault = searchParams.people !== "0"; // 시안 비교(엔티티 지도 스펙 §9 사람 보기) — ?people=0이면 `기관·저자`가 옛 엔티티 지도. 정식이 되면 지운다. // 시안 비교(지도 UX §10 별빛 띠) — 화면의 `별빛 띠`로 바로 바꾼다. 정식이 되면 지운다.
  // 관측 일지 렌즈(일지 2묶음 → 지도 UX §1): 관측 일지를 지도에 싣는다 — 세션 순서·별 id만(toLens). 순회·별자리·질문 목록의 재료.
  // concept 파라미터(지도 보기 구조 2026-11-18 — 개념 탭을 걷고 들인 찾기): /graph?concept=<slug> — 개념 페이지 `지도에서 X를 쓴 별 보기 →`. 그 개념을 쓴
  //   별만 켠다. 이름은 여기서 풀어 싣는다(slug를 화면 말로 쓰지 않게). 활성 개념이 아니면 조용히 무시.
  const conceptSlug = typeof searchParams.concept === "string" ? searchParams.concept : undefined;
  const [graph, journal, conceptRows] = await Promise.all([
    loadGraph2(db), loadJournal(db).then(toLens),
    conceptSlug ? db.select({ slug: methods.slug, name: methods.name }).from(methods).where(and(eq(methods.slug, conceptSlug), eq(methods.status, "active"))) : Promise.resolve([]),
  ]);
  const initialConcept = conceptRows[0] ?? undefined;
  // 하늘의 앵커 순서(지도 보기 구조 2026-11-18 — 한 순서를 하늘 칸·앵커 칩·범례·사람 목록 절이 함께 쓴다). 앵커 집합이 바뀌었을 때만 새로 정해 저장한다
  //   (src/anchors/sky-order-store.ts — 저장은 베스트 에포트: 표가 없거나 읽기 전용이면 계산한 순서만 쓴다).
  const skyOrder = await loadSkyOrder(db, {
    anchors: (graph.anchors ?? []).map((a) => ({ id: a.id, name: a.name })),
    papers: graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active").map((n) => ({ id: n.id, anchorId: n.anchorId })),
    links: graph.links,
  });
  // G-3(07-22 사용자 "지도는 왜 서재로만 돌아가나"): /graph도 ?from= 수신 — G-2a 수신 목록의 누락분.
  //   서버 컴포넌트라 searchParams에서 직접 해석(클라 시딩 불요). 폴백은 기존 서재.
  const back = backTarget(searchParams.from, "/library");
  // G-3: 전역 nav 탭이 커버하는 맨 경로로의 복귀는 백링크 중복(사용자 지적 "← Library가 왜 또") — 숨김.
  const showBack = !backLinkRedundant(back, NAV_TAB_HREFS);
  return (
    // G-3 3라운드(사용자 "왜 그래프에서 nav 포맷이 바뀌나"): 지도도 전역 nav 바로 통일 —
    //   구 헤더 행 안 SlimNavTabs 제거. 높이는 100vh에서 전역 바(NAV_BAR_H 고정)를 뺀 값 —
    //   전역 바가 일반 흐름을 차지하므로 100vh 그대로면 그만큼 페이지가 넘쳐 스크롤이 생긴다.
    <main style={{ height: `calc(100vh - ${NAV_BAR_H}px)`, display: "flex", flexDirection: "column", background: "var(--bg)" }}>
      {/* 헤더 행은 컨텍스트 복귀(showBack)일 때만 — 백링크 단독. 아니면 행 자체 미렌더(공간 회수).
          캔버스 wrapper(graph3-client 최상위)가 flex:1이라 헤더 유무와 무관하게 남은 높이를 정확히 채운다. */}
      {showBack && (
        <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid var(--border)", color: "var(--text)", display: "flex", alignItems: "center", gap: 12 }}>
          <Link href={back} style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto" }}>{backLabel(back)}</Link>
        </header>
      )}
      <Graph3Client graph={graph} skyOrder={skyOrder} initialConcept={initialConcept} initialFocusId={focus} arrive={arrive} journal={journal} initialSessionId={session} layoutTouch={layoutTouch} cometsDemo={cometsDemo} cometRuleDefault={cometRuleDefault} cometSwitch={cometSwitch} spreadDefault={spreadDefault} guidedDefault={guidedDefault} stripDefault={stripDefault} peopleDefault={peopleDefault} timeScaleDefault={timeScaleDefault} timeScaleSwitch={timeScaleSwitch} />
    </main>
  );
}
