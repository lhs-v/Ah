/**
 * 관측 일지 화면(/graph/journal — 2026-10-21 스펙) 구조 렌더 — 행(<details id=sN>, 최신 위) · 수 줄 · 계보 줄(실을 글로, 링크 #sN, 최대 2 + 외 n)
 * · 다시 본 별(점선 원 → 원래 세션 #sN) · 못 찾은 별(인박스 수집 복구 링크) · 추천 묶음 측정 · 7일 공백 줄 · ?open=sN 펼침 · 링크(?from=)
 * · 백링크 라벨 · 지도 모드 줄 "일지" 링크 · 글자 리터럴 0(font-scale 규약을 이 화면 파일에 핀).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JournalView, { countLine } from "@/app/graph/journal/journal-view";
import { labelTitle, lineageOf } from "@/app/graph/journal/journal-ui";
import { backLabel } from "@/app/nav-back";
import type { Journal, JournalStar, Session } from "@/journal/sessions";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (j: Journal, open: string | null = null, back = "/graph") =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><JournalView journal={j} open={open} back={back} /></AppRouterContext.Provider>);

const D = (day: number) => new Date(Date.UTC(2026, 9, day, 9, 0, 0));
const star = (id: string, extra: Partial<JournalStar> = {}): JournalStar => ({
  id, title: `T-${id}`, anchorId: null, hue: "#888888", createdAt: D(1), noteReady: true, visited: false, ...extra,
});
const sess = (id: string, day: number, extra: Partial<Session>): Session => ({
  id, kind: "chat", label: id, why: null, at: D(day), day: `2026-10-${String(day).padStart(2, "0")}`,
  topics: [], papers: [], revisits: [], unresolved: 0, outside: 0, batch: null, ...extra,
});

const journal: Journal = {
  sessions: [
    sess("seed", 1, { kind: "seed", label: "초기 성도", papers: [star("a"), star("b", { noteReady: false, visited: true })] }),
    sess("chat:2026-10-03:비서", 3, { label: "세션 정리·비서 프레임워크 설계", why: "세션 정리·비서 프레임워크 설계를 묻다가 나온 논문들", papers: [star("c", { visited: true })] }),
    sess("recommend:b1", 4, { kind: "recommend", label: "추천 10-04 묶음", papers: [star("d")], batch: { collected: 1, size: 5 } }),
    sess("chat:2026-10-20:라우팅", 20, {
      label: "라우팅", topics: ["라우팅", "MoE 라우팅 비교"], papers: [],
      revisits: [{ paperId: "a", fromSessionId: "seed", title: "T-a", anchorId: null, hue: "#888888", at: D(20) }],
      unresolved: 2,
    }),
  ],
  threads: [
    { from: "chat:2026-10-03:비서", to: "chat:2026-10-20:라우팅", kind: "cite", n: 54 },
    { from: "seed", to: "chat:2026-10-20:라우팅", kind: "revisit", n: 1 },
    { from: "seed", to: "chat:2026-10-20:라우팅", kind: "cite", n: 3 },
    { from: "recommend:b1", to: "chat:2026-10-20:라우팅", kind: "cite", n: 1 },
  ],
  anchors: [{ id: "residual", name: "잔여", hue: "#888888" }],
  totals: { stars: 4, revisitedStars: 1, revisits: 1, unresolved: 2, outside: 0 },
};

describe("관측 일지 — 머리", () => {
  it("h1 Journal(관측 일지) · 읽는 법 · 수 줄 · 백링크(nav-back 라벨)", () => {
    const html = render(journal);
    expect(html).toContain(">Journal(관측 일지)</h1>");
    expect(html).toContain("위에서 아래로 거슬러");
    expect(countLine(journal).text).toBe("세션 4 · 별 4 · 다시 본 별 1 · 아직 못 찾은 별 2");
    expect(html).toContain("세션 4 · 별 4 · 다시 본 별 1 · 아직 못 찾은 별 2");
    expect(html).toMatch(/<a [^>]*href="\/graph">← Graph<\/a>/);
    // 일지에서 논문으로 간 뒤의 복귀는 "← Journal"(지도로 가는 것처럼 읽히지 않게)
    expect(backLabel("/graph/journal")).toBe("← Journal");
    expect(backLabel("/graph")).toBe("← Graph");
  });
});

describe("관측 일지 — 행", () => {
  it("세션 = <details id=sN>, 최신이 위 · 7일 넘는 공백 줄 · ?open=sN이면 그 행만 open", () => {
    const html = render(journal, "s1");
    const ids = [...html.matchAll(/<details id="(s\d+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(["s3", "s2", "s1", "s0"]);
    expect(html).toContain("… 16일 비어 있음"); // 10-04 → 10-20
    expect(html).not.toContain("… 2일 비어 있음");
    expect(html.match(/<details[^>]*open=""/g)).toHaveLength(1);
    expect(html).toMatch(/<details id="s1" class="jr-row" open=""/);
    // 라벨 = 펼치는 주소(열린 행은 닫는 주소)
    expect(html).toContain(`href="/graph/journal?open=s0#s0"`);
    expect(html).toContain(`href="/graph/journal#s1"`);
  });

  it("수 줄 — n편 · 노트 · 열어 봄(· 다시 본)(· 수집 n / 묶음 n) · 못 찾은 n(인박스 수집 복구 링크)", () => {
    const html = render(journal);
    expect(html).toContain("2편 · 노트 1 · 열어 봄 1");
    expect(html).toContain("1편 · 노트 1 · 열어 봄 0 · 수집 1 / 묶음 5");
    expect(html).toContain("0편 · 노트 0 · 열어 봄 0 · 다시 본 1");
    expect(html).toMatch(/<a href="\/inbox\?stream=repair&amp;from=%2Fgraph%2Fjournal"[^>]*>못 찾은 2<\/a>/);
  });

  it("질문 라벨 title — 대화 세션은 서로 다른 topic 전부 · 시작 시각(세션 경계가 topic이 아니라 시간 간격이라, 2026-10-23) · 다른 종류는 이름", () => {
    expect(labelTitle(journal.sessions[3])).toBe("대화의 질문 · 라우팅 · MoE 라우팅 비교 · 10-20 09:00");
    expect(labelTitle(journal.sessions[1])).toBe("대화의 질문 · 세션 정리·비서 프레임워크 설계 · 10-03 09:00\n세션 정리·비서 프레임워크 설계를 묻다가 나온 논문들");
    expect(labelTitle(journal.sessions[0])).toBe("초기 성도(시드) · 초기 성도");
    expect(render(journal)).toContain(`title="대화의 질문 · 라우팅 · MoE 라우팅 비교 · 10-20 09:00"`);
  });

  it("별 → /papers/<id>?from=/graph/journal · 열어 본 별은 가운데 점 · 다시 본 별은 점선 원 → 원래 세션 #sN", () => {
    const html = render(journal);
    expect(html).toContain(`href="/papers/a?from=%2Fgraph%2Fjournal"`);
    expect(html).toMatch(/<a href="#s0" title="T-a\n?.*다시 봄 — 원래 「초기 성도」의 별"/s);
    expect(html).toContain("stroke-dasharray");
    expect(html).toContain("다시 본 1</span>");
    // 열어 본 별(b·c)만 가운데 점(pointer-events none) — 시안 우려 5
    const sRow = html.slice(html.indexOf('<details id="s0"'));
    expect((sRow.match(/pointer-events="none"/g) ?? []).length).toBeGreaterThanOrEqual(1);
  });

  it("계보 줄 — 행 아래 글 한 줄: from별로 합쳐 큰 순 둘 + 외 n, 이름은 #sN 링크", () => {
    expect(lineageOf(journal.threads, "chat:2026-10-20:라우팅")).toEqual({
      shown: [
        { from: "chat:2026-10-03:비서", cite: 54, revisit: 0 },
        { from: "seed", cite: 3, revisit: 1 },
      ],
      more: 1,
    });
    const html = render(journal);
    const line = html.match(/<span class="jr-lineage"[^>]*>(.*?)<\/span>/s)![1].replace(/<!-- -->/g, "");
    expect(line).toBe(
      `↑ <a href="#s1" style="color:var(--link)">세션 정리·비서 프레임워크 설계</a> 에서 자람 · 인용 54 / <a href="#s0" style="color:var(--link)">초기 성도</a> 에서 자람 · 인용 3 · 다시 본 별 1 · 외 1`,
    );
    expect(html.match(/class="jr-lineage"/g)).toHaveLength(1); // 실이 없는 행엔 줄이 없다
    expect(html).not.toContain("<path"); // 왼쪽 여백 곡선은 없앴다(시안 우려 4)
  });

  it("펼침 본문 — 이유 전문 · 다시 본 별 목록(원래 세션 링크) · 못 찾은 별", () => {
    const html = render(journal, "s3");
    expect(html).toContain("세션 정리·비서 프레임워크 설계를 묻다가 나온 논문들");
    expect(html).toContain("다시 본 별 1</div>");
    expect(html).toContain("아직 못 찾은 별 2 — 포착했지만 논문을 얻지 못했다.");
  });

  it("서재 밖 논문(2026-11-24) — 못 찾은 별과 따로: 행 수 줄 링크(회색 목록 자리 #capture-outside) · 펼침 한 줄 · 머리 수 줄(있을 때만)", () => {
    const withOutside: Journal = {
      ...journal,
      sessions: journal.sessions.map((s, i) => (i === 3 ? { ...s, outside: 3 } : s)),
      totals: { ...journal.totals, outside: 3 },
    };
    const html = render(withOutside, "s3");
    expect(html).toMatch(/<a href="\/inbox\?stream=repair&amp;from=%2Fgraph%2Fjournal#capture-outside"[^>]*title="대화에서 다뤘지만 arXiv에 없는 논문[^"]*"[^>]*>서재 밖 논문 3편<\/a>/);
    expect(html.replace(/<!-- -->/g, "")).toContain("서재 밖 논문 3편 — arXiv에 없는 논문이라 서재에 넣지 않았다(Semantic Scholar 확인). 대화 기록은 남는다.");
    expect(html).toContain("아직 못 찾은 별 2 — 포착했지만 논문을 얻지 못했다."); // 못 찾은 별은 그대로
    expect(countLine(withOutside).text).toBe("세션 4 · 별 4 · 다시 본 별 1 · 아직 못 찾은 별 2 · 서재 밖 논문 3편");
    expect(countLine(journal).text).not.toContain("서재 밖"); // 없으면 수 줄에 싣지 않는다
    expect(countLine(withOutside).title).toContain("서재 밖 논문 = 대화에서 다뤘지만 arXiv에 없는 논문(Semantic Scholar 확인");
  });

  it("세션이 없으면 빈 상태 한 줄", () => {
    const html = render({ sessions: [], threads: [], anchors: [], totals: { stars: 0, revisitedStars: 0, revisits: 0, unresolved: 0, outside: 0 } });
    expect(html).toContain("아직 관측한 세션이 없다");
  });
});

describe("진입로 · 규약", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

  it("지도 '내 시간' 그룹의 `일지 →`(모드 줄 '일지' 링크는 없앰 — 일지 2묶음) · 행 '지도에서 보기'(/graph?session=sN) · ⌘K 페이지 항목", () => {
    const g = read("src/app/graph/graph3-client.tsx");
    expect(g).toContain('journalHref(lensSession?.id ?? null, "/graph")');
    expect(g).not.toContain("JOURNAL_HREF");
    expect(read("src/app/graph/journal/journal-scroll.tsx")).toContain("withFrom(`/graph?session=${slot}`, JOURNAL_PATH)");
    expect(read("src/app/api/palette/route.ts")).toContain(`{ label: t("journal"), href: "/graph/journal"`);
  });

  it("일지 파일에 fontSize 숫자 리터럴·use client 없음(서버 렌더 · home-scale 단만)", () => {
    const dir = path.join(process.cwd(), "src/app/graph/journal");
    for (const f of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/\bfontSize\s*:\s*\d|\bfontSize=\{?\s*["']?\d/);
      expect(src, f).not.toContain('"use client"');
      expect(src, f).not.toContain("localeCompare");
    }
  });
});
