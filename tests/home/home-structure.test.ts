/**
 * 홈 구조 트립와이어(2026-10-02 홈 재설계 — 스포트라이트 모듈 §8 "화면").
 *   ① "use client" 부품(스포트라이트 카드·목록·무대)의 값 import는 순수 모듈뿐 — DB·node 모듈이 브라우저 번들에 실리지 않게
 *      (관례: tests/home/status-jobs-structure.test.ts). spotlight-rotation.ts는 nav-back·format-time만, home-scale.ts는 import 0.
 *   ② 기록 판정은 한 벌 — 노출 문턱은 kinds.SEEN_MIN_MS, po:nolog는 app/no-log.ts(R6·R7·R26). 부품이 제 상수·키를 만들지 않는다.
 *   ③ 치수는 home-scale 표에서만 — 새 부품 style에 1~9로 시작하는 치수 리터럴이 없다(0·상수·상수 산술·템플릿은 통과).
 *   ④ 강조 버튼은 화면에 하나(스펙 §5 요소 10) — 홈 부품 전부(src/app/home/*.tsx)가 링크색 실선 테두리를 쓰지 않고(NextReadBlock만),
 *      새 부품은 주 버튼 높이(BUTTON_H)도 쓰지 않는다.
 *   ⑤ 페이지(Task 12): 로더는 한 번씩 · 논문 표를 직접 읽지 않는다 · 여정 큐는 요청 단위 cache() · 곁가지 로더만 실패를 삼킨다 ·
 *      덱이 비면 스포트라이트 자리를 비운다(목록 = 덱) · 옛 블록을 import하지 않는다.
 * (한계: `import "x";` 부수효과 import·주석 줄은 보지 않는다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const HOME = path.join(ROOT, "src", "app", "home");
const read = (f: string) => fs.readFileSync(path.join(HOME, f), "utf8");

const CLIENT_PARTS = ["spotlight-stage.tsx", "spotlight-card.tsx", "spotlight-list.tsx"];
const NEW_PARTS = [...CLIENT_PARTS, "alert-row.tsx", "pending-block.tsx"];
const ALLOWED = new Set([
  "react", "next/link", "@/app/api-call", "@/app/format-time", "@/app/nav-back", "@/anchors/palette",
  "@/app/no-log", "@/app/terms", "@/spotlight/kinds",
  "@/spotlight/factor-text", // 요인 문장 한 벌(순수 — 카드 호버 도움말의 점수 줄이 /spotlight와 같은 글자)
  "@/graph/light-color", // 앵커 색 정본 anchorInks(순수 — palette·fx-scale만, 11-14 지도 별빛 통일)
  "@/app/anchor-star", // 작은 별 점(순수 렌더 — light-color·fx-scale만)
  "next/navigation", // 무대가 덱·목록이 다 빠지면 router.refresh()로 서버에 다시 그리게 한다(빈 왼쪽 열 방지)
  // md 본문 렌더(10-07 2차 — 읽을 거리 카드의 payload가 md 원문): 정리 노트 뷰(papers/[id]/note-view.tsx)가 이미 쓰는 같은 네 패키지
  // (react-markdown + remark-gfm + remark-math + rehype-katex). 순수 렌더 라이브러리라 DB·node 모듈이 아니고, 새 라이브러리도 아니다.
  "react-markdown", "remark-gfm", "remark-math", "rehype-katex",
]);
const SIBLINGS = new Set(["./home-scale", "./spotlight-rotation", "./spotlight-card", "./spotlight-list"]);

/** 값 import 지정자 목록 — `import type …`과 `{ type A, type B }`(전부 type)는 제외(번들에서 지워진다). */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces) {
      const specs = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
      if (specs.every((s) => s.startsWith("type "))) continue;
    }
    out.push(m[2]);
  }
  return out;
}

const COMMENT = /^\s*(\/\/|\/\*|\*|\{\/\*)/;
const codeLines = (src: string) => src.split(/\r?\n/).filter((l) => !COMMENT.test(l));

describe("클라 번들 규율", () => {
  it("스포트라이트 부품 셋은 \"use client\"다", () => {
    for (const f of CLIENT_PARTS) expect({ f, client: read(f).trimStart().startsWith('"use client"') }).toEqual({ f, client: true });
  });

  it("클라 부품의 값 import는 순수 모듈 + 형제뿐", () => {
    const bad: string[] = [];
    for (const f of CLIENT_PARTS) {
      for (const spec of valueImports(read(f))) {
        if (!ALLOWED.has(spec) && !SIBLINGS.has(spec)) bad.push(`${f} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("spotlight-rotation.ts는 nav-back·format-time만(실제로 쓰는 것), home-scale.ts는 import 0", () => {
    expect(valueImports(read("spotlight-rotation.ts")).sort()).toEqual(["@/app/format-time", "@/app/nav-back"]);
    expect(/^import\s/m.test(read("home-scale.ts"))).toBe(false);
  });
});

describe("기록 판정은 한 벌(R6·R7·R26)", () => {
  it("무대는 no-log.noLogSet·kinds.SEEN_MIN_MS를 쓰고, 새 부품·회전 모듈은 제 키·문턱을 만들지 않는다", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toMatch(/import \{ noLogSet \} from "@\/app\/no-log"/);
    expect(stage).toMatch(/import \{ SEEN_MIN_MS \} from "@\/spotlight\/kinds"/);
    for (const f of [...NEW_PARTS, "spotlight-rotation.ts"]) {
      const code = codeLines(read(f)).join("\n");
      expect({ f, key: code.includes("po:nolog"), ms: /\b2000\b/.test(code), own: /\b(SEEN_AFTER_MS|NOLOG_KEY|isNoLog)\b/.test(code) })
        .toEqual({ f, key: false, ms: false, own: false });
    }
  });

  it("다음 덱은 노출 기록 뒤에 받는다(리뷰 I1 — seenPlan) · 숨긴 카드는 받은 덱에서도 거른다(I2 — deckOnWrap hidden)", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toContain("seenPlan(");
    expect(stage).toMatch(/logged\s*\.then\(\(\) => apiCall<[^>]*>\(DECK_URL/);
    expect(stage).toContain("hidden: hiddenRef.current");
  });

  it("장당 시간은 타이머 하나 — 진행 막대가 없어 프레임 루프(rAF)를 돌리지 않는다 · 넘겨도 자동 전환을 끄지 않는다", () => {
    const stage = codeLines(read("spotlight-stage.tsx")).join("\n");
    expect(stage).not.toMatch(/requestAnimationFrame|progressRef|setPlaying|togglePlay/);
    expect(stage).toContain("autoRotates(");
    expect(stage).toMatch(/liveMode\(\{ auto[,}]/);
  });

  it("화면 밖이면 멈춤(isPaused에 inView) · 새 덱을 받을 때 hover·포커스·메뉴 멈춤 상태를 비운다", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toMatch(/isPaused\(\{[^}]*inView[^}]*\}\)/);
    const adopt = stage.slice(stage.indexOf("adoptServerDeck(latestRef"), stage.indexOf("[initialDeck]"));
    for (const reset of ["setHover(false)", "setFocusVisible(false)", "setMenuOpen(false)"]) expect(adopt).toContain(reset);
  });

  it("⋯ 메뉴: 열린 동안 멈춤 · 고르거나 Esc면 ⋯로 포커스를 돌린다 · 바깥 pointerdown으로 닫힌다(리뷰 I3)", () => {
    expect(read("spotlight-stage.tsx")).toMatch(/isPaused\(\{[^}]*menuOpen[^}]*\}\)/);
    const card = read("spotlight-card.tsx");
    expect(card).toContain("menuBtnRef.current?.focus()");
    expect(card).toContain('document.addEventListener("pointerdown"');
    expect(card).toContain('document.removeEventListener("pointerdown"');
  });

  it("클릭 기록: sendBeacon이 던지거나 false면 apiCall로 폴백 — 링크 이동은 막지 않는다(리뷰 M9)", () => {
    const stage = read("spotlight-stage.tsx");
    const fn = stage.slice(stage.indexOf("function sendClick("), stage.indexOf("export default function SpotlightStage"));
    expect(fn).toMatch(/try \{[\s\S]*navigator\.sendBeacon\(CLICK_URL[\s\S]*\} catch/);
    expect(fn).toContain("void apiCall(CLICK_URL");
  });

  it("조절 결과: 실패하면 문구 + 그만 보기 되돌림(restoreCard) · 덜 보기 성공은 문구 뒤 다음 카드(리뷰 M10)", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toContain("feedbackNote(");
    expect(stage).toContain("restoreCard(");
    expect(stage).toContain("FEEDBACK_NOTE_MS");
  });

  it("그만 보기로 덱이 다 빠지면 서버에 다시 그리게 한다(stageEmpty → router.refresh — 빈 왼쪽 열 방지)", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toMatch(/import \{ useRouter \} from "next\/navigation"/);
    expect(stage).toContain("stageEmpty(");
    expect(stage).toContain("router.refresh()");
  });

  it("노출은 화면에 보일 때만 — IntersectionObserver가 inView를 seenPlan에 넘긴다(단일 열에서는 접힌 아래)", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toContain("new IntersectionObserver(");
    expect(stage).toContain("SEEN_VISIBLE_RATIO");
    expect(stage).toMatch(/seenPlan\(\{[^}]*inView[^}]*\}\)/);
    expect(stage).toContain("io.disconnect()");
  });

  it("무대가 비었다가 서버가 새 덱을 주면 받는다(adoptServerDeck — refresh 뒤 같은 부품이라 useState가 새 props를 무시한다)", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toContain("adoptServerDeck(");
    expect(stage).toMatch(/useEffect\(\(\) => \{[\s\S]*?adoptServerDeck\([\s\S]*?\}, \[initialDeck[^\]]*\]\)/);
  });

  it("⋯ 메뉴 조절의 형은 API의 FeedbackAction 한 벌에서 온다(홈은 restore를 뺀 부분)", () => {
    const rot = read("spotlight-rotation.ts");
    expect(rot).toMatch(/import type \{ FeedbackAction \} from "@\/app\/api\/spotlight\/shared"/);
    expect(rot).not.toMatch(/export type FeedbackAction\b/);
    const table = fs.readFileSync(path.join(ROOT, "src", "app", "spotlight", "spotlight-table.tsx"), "utf8");
    expect(table).not.toMatch(/"less" \| "more" \| "dismiss"/);
  });

  it("조절(feedback)은 apiCall로만 — application/json만 받는 라우트다(R10)", () => {
    const stage = read("spotlight-stage.tsx");
    expect(stage).toContain("apiCall(FEEDBACK_URL");
    expect(stage).not.toMatch(/sendBeacon\(FEEDBACK_URL/);
  });
});

describe("치수는 home-scale 표에서만", () => {
  it("새 부품 style에 1~9로 시작하는 치수 리터럴이 없다", () => {
    const re = /\b(fontSize|height|width|minHeight|minWidth|maxWidth|gap|borderRadius|padding|margin|top|bottom|left|right)\s*:\s*["'`]?[1-9]/;
    const hits = NEW_PARTS.flatMap((f) =>
      codeLines(read(f)).flatMap((line) => (re.test(line) ? [`${f}: ${line.trim()}`] : [])),
    );
    expect(hits).toEqual([]);
  });
});

describe("강조 버튼은 하나(스펙 §5 요소 10)", () => {
  // 링크색 실선 테두리 = 강조 버튼의 표지(조건식 안에 든 것까지). 홈에 서는 부품 전부를 훑는다 — 새 부품만 보면
  // 업로드·정리 칩·읽기 큐가 강조를 하나 더 세워도 모른다.
  const LINK_BORDER = /solid (var\(--link\)|\$\{[^}]*var\(--link\))/;
  const HOME_PARTS = fs.readdirSync(HOME).filter((f) => f.endsWith(".tsx")).sort();

  it("홈 부품 전부(src/app/home/*.tsx)에서 링크색 실선 테두리는 NextReadBlock 하나", () => {
    expect(HOME_PARTS).toEqual(expect.arrayContaining(["upload-dock.tsx", "triage-chip.tsx", "reading-queue.tsx", ...NEW_PARTS]));
    expect(HOME_PARTS.filter((f) => LINK_BORDER.test(read(f)))).toEqual(["next-read-block.tsx"]);
  });

  it("새 부품은 주 버튼 높이(BUTTON_H)를 쓰지 않는다 — 홈의 강조 버튼은 NextReadBlock의 '읽기 →'", () => {
    for (const f of NEW_PARTS) expect({ f, buttonH: /\bBUTTON_H\b/.test(read(f)) }).toEqual({ f, buttonH: false });
    const nextRead = read("next-read-block.tsx");
    expect(nextRead).toContain("BUTTON_H");
    expect(nextRead).toContain("읽기 →");
  });
});

describe("홈 페이지 — 로더는 한 번씩(2026-10-02 §1 중복 읽기 정리)", () => {
  const page = fs.readFileSync(path.join(ROOT, "src", "app", "page.tsx"), "utf8");
  const code = codeLines(page).join("\n");
  const calls = (name: string) => (code.match(new RegExp(`\\b${name}\\(`, "g")) ?? []).length;

  it("loadHomeData · loadHomeSpotlight · loadHomeAlert · loadInboxCounts를 한 번씩 부른다", () => {
    expect({
      loadHomeData: calls("loadHomeData"),
      loadHomeSpotlight: calls("loadHomeSpotlight"),
      loadHomeAlert: calls("loadHomeAlert"),
      loadInboxCounts: calls("loadInboxCounts"),
    }).toEqual({ loadHomeData: 1, loadHomeSpotlight: 1, loadHomeAlert: 1, loadInboxCounts: 1 });
    // 난수는 요청 시점에 주입한다 — 순수 모듈(select)은 Math.random을 부르지 않는다.
    expect(code).toContain("loadHomeSpotlight(db, now, Math.random)");
  });

  it("논문 표를 직접 읽지 않는다 — 상태 줄 수치·제목 맵은 loadHomeData가 준다", () => {
    expect(code).not.toMatch(/@\/db\/schema|\.from\(papers\)/);
  });

  it("여정 큐는 요청 단위 cache() — home-data와 loadInboxCounts(nav 뱃지 공유)가 한 번을 나눠 쓴다", () => {
    expect(fs.readFileSync(path.join(ROOT, "src", "journey", "queue.ts"), "utf8")).toMatch(
      /export const loadJourneyQueue = cache\(async function loadJourneyQueue\(/,
    );
    expect(fs.readFileSync(path.join(ROOT, "src", "inbox", "counts.ts"), "utf8")).toMatch(
      /export const loadInboxCounts = cache\(async function loadInboxCounts\(/,
    );
  });

  it("곁가지 로더(스포트라이트·경보·판단 대기)만 실패를 그 자리 비움으로 삼킨다 — 읽기 재료는 삼키지 않는다(R22)", () => {
    for (const name of ["loadHomeSpotlight", "loadHomeAlert", "loadInboxCounts"]) {
      const caught = new RegExp(`\\b${name}\\([^)]*\\)\\.catch\\(emptyOnFail\\(`).test(code);
      expect({ name, caught }).toEqual({ name, caught: true });
    }
    expect(code).not.toMatch(/\bloadHomeData\([^)]*\)\.catch\(/);
    expect(code).toContain("console.warn(");
  });

  it("실패 로그는 원인(e.cause)을 먼저 쓴다 — drizzle의 'Failed query: <SQL>'에서 잘려 원인이 안 보이지 않게", () => {
    const fn = code.slice(code.indexOf("function emptyOnFail"), code.indexOf("export default"));
    expect(fn).toMatch(/\.cause\b/);
    expect(fn).toContain("String(c ?? e).slice(0, 200)");
  });

  it("스포트라이트 자리는 두 덱이 다 비면 비운다 · 무대는 두 덱(읽을 거리 deck · 변화 news)을 받는다(10-07 시안 C)", () => {
    expect(code).toMatch(/spotlight\.deck\.length > 0 \|\| spotlight\.news\.length > 0/);
    expect(code).not.toMatch(/\bfeed\b/);
    expect(code).toContain("<SpotlightStage deck={spotlight.deck} news={spotlight.news} />");
  });

  it("옛 블록을 import하지 않는다", () => {
    for (const m of ["observation-banner", "banner-data", "today-feed", "revisit-quote", "arrival-grid"]) {
      expect({ m, hit: code.includes(m) }).toEqual({ m, hit: false });
    }
  });
});

