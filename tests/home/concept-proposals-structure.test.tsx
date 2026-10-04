/**
 * 개념 제안 전용 화면 /concepts/proposals — 운영 덱 순환과 분리(사용자 결정: 개념 병합·폐기·개명·분리처럼 자동 확정하지
 * 못한 것은 논문을 한 장씩 넘기는 덱과 성질이 다르다).
 *
 * ① 페이지 구조: 서버 컴포넌트·force-dynamic·제안 로더·curate 마지막 회차(잡 표 "마지막"과 같은 재료 — 종결 회차)·제목 terms 한 벌.
 * ② 제안 카드 이사: 옛 경로(/status/jobs/curate-proposals.tsx) 없음 · 새 파일은 같은 두 라우트를 부른다 · 클라 번들 규율.
 * ③ 빈 상태: 한 줄 + /concepts로 돌아가는 링크(막다른 화면 금지 — "무엇이 올라오나"는 머리 한 곳) · 마지막 회차 실패는 실패라고.
 * ④ 진입점: /status/jobs #curate는 한 줄(앵커 id 유지) · /status 대기열·⌘K는 인박스 concept 흐름(2026-10-04 인박스 태스크 1 —
 *    구 "개념 정리" 묶음은 인박스 여섯 흐름 카드로 접혔다) · 옛 딥링크 grep 0.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { CurateProposals } from "@/app/concepts/proposals/curate-proposals";
import { backLabel } from "@/app/nav-back";
import { tFull, tKo } from "@/app/terms";

const ROOT = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

/** 값 import 지정자 — status-jobs-structure.test.ts와 같은 규칙(import type·전부 type 지정은 제외). */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces && braces[1].split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
    out.push(m[2]);
  }
  return out;
}

describe("/concepts/proposals 페이지", () => {
  const src = read("src/app/concepts/proposals/page.tsx");
  it("서버 컴포넌트 · force-dynamic · 제안 로더 + curate 종결 회차 · 제목은 terms 한 벌", () => {
    expect(src.trimStart().startsWith('"use client"')).toBe(false);
    expect(src).toContain('export const dynamic = "force-dynamic"');
    expect(src).toContain("listProposals(db)");
    expect(src).toContain('loadRecentRunsByJob(db, "curate"');
    expect(src).toContain("finishedAt != null"); // 진행 중 행은 회차 결과가 아니다(잡 표 "마지막"과 같은 규칙)
    expect(src).toContain('tFull("conceptProposals")');
    expect(src).toContain("<CurateProposals");
    expect(tFull("conceptProposals")).toBe("Concept Proposals(개념 제안)");
  });
  it("주기 새로고침 — [지금 큐레이션] 뒤 데몬이 회차를 끝내면 목록이 저절로 채워진다(잡 관리와 같은 공용 부품·주기)", () => {
    expect(src).toContain('import AutoRefresh from "@/app/auto-refresh"');
    expect(src).toContain("<AutoRefresh everyMs={JOBS_REFRESH_MS} />");
    const shared = read("src/app/auto-refresh.tsx");
    expect(shared.trimStart().startsWith('"use client"')).toBe(true);
    expect(shared).toContain('document.visibilityState === "visible"'); // 안 보는 탭은 건너뛴다
    expect(valueImports(shared).filter((s) => !["react", "next/navigation"].includes(s))).toEqual([]);
  });
  it("정적 세그먼트 — /concepts/[slug]와 같은 층의 폴더(Next는 정적 세그먼트를 먼저 맞춘다)", () => {
    expect(fs.existsSync(path.join(ROOT, "src/app/concepts/[slug]/page.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "src/app/concepts/proposals/page.tsx"))).toBe(true);
  });
  it("복귀 라벨 — 개념 페이지가 여기로 돌아올 때 '← Concept Proposals'(두 세그먼트 목적지)", () => {
    expect(backLabel("/concepts/proposals")).toBe("← Concept Proposals");
    expect(backLabel("/concepts/attention")).toBe("← Concepts");
  });
});

describe("제안 카드 이사(/status/jobs → /concepts/proposals)", () => {
  it("옛 경로 파일이 없고 새 파일은 같은 두 라우트(적용·무시 / 지금 큐레이션)를 부른다", () => {
    expect(fs.existsSync(path.join(ROOT, "src/app/status/jobs/curate-proposals.tsx"))).toBe(false);
    const src = read("src/app/concepts/proposals/curate-proposals.tsx");
    expect(src).toContain("/api/concepts/proposals/");
    expect(src).toContain("/api/jobs/curate/run");
  });
  it("클라 번들 규율 — 값 import는 순수 모듈뿐", () => {
    const src = read("src/app/concepts/proposals/curate-proposals.tsx");
    expect(src.trimStart().startsWith('"use client"')).toBe(true);
    const allowed = new Set([
      "react", "next/navigation", "next/link", "@/app/nav-back", "@/app/api-call", "@/app/graph/panel-style",
      "@/app/status/jobs/labels", // 순수(값 import는 registry-meta·status-vocab·format-time — status-jobs-structure가 지킨다)
    ]);
    expect(valueImports(src).filter((s) => !allowed.has(s))).toEqual([]);
  });
});

describe("CurateProposals 렌더", () => {
  it("0건 — 한 줄 + /concepts로 돌아가는 링크(막다른 화면 금지) · '무엇이 올라오나' 설명은 페이지 머리 한 곳(두 번 말하지 않는다)", () => {
    const html = wrap(<CurateProposals proposals={[]} lastRun={null} />);
    expect(html).toContain("판단을 기다리는 제안이 없습니다");
    expect(html).not.toContain("분리·폐기");
    expect(html).not.toContain("안전장치");
    expect(html).toContain('href="/concepts"');
    const page = read("src/app/concepts/proposals/page.tsx");
    expect(page).toContain("분리·폐기");
    expect(page).toContain("변경 이력&quot;에서 되돌릴 수"); // 빈 상태에서 옮겨 온 "나머지는 자동 — 변경 이력에서 되돌림"
    expect(html).toContain("아직 큐레이션 회차가 없습니다");
  });
  it("마지막 회차가 실패면 실패라고 · 개념명 링크의 ?from은 이 화면", () => {
    const html = wrap(
      <CurateProposals
        proposals={[{ revisionId: "r1", methodName: "Attention", methodSlug: "attention", action: "split", reason: "두 뜻", guard: null }]}
        lastRun={{ when: "10-02 09:00", summary: "제안 1", status: "failed" }}
      />,
    );
    expect(html).toContain("실패");
    expect(html).toContain("10-02 09:00");
    expect(html).toContain(`href="/concepts/attention?from=${encodeURIComponent("/concepts/proposals")}"`);
    expect(html).toContain(">적용<");
    expect(html).toContain(">무시<");
  });
});

describe("진입점", () => {
  it("/status/jobs — #curate 절은 한 줄 요약(앵커 id 유지 · 카드 없음)", () => {
    const src = read("src/app/status/jobs/page.tsx");
    expect(src).toContain('id="curate"');
    expect(src).not.toContain("<CurateProposals");
    expect(src).toContain('withFrom("/concepts/proposals", "/status/jobs")');
  });
  it("/status 대기열 — 큐레이터 제안은 인박스 흐름 카드 하나(concept)로, 인박스 주소로", () => {
    const src = read("src/app/status/page.tsx");
    expect(src).not.toContain("개념 정리");
    expect(src).not.toContain('withFrom("/concepts/proposals", "/status")');
    expect(src).toContain("STREAM_KEYS.map(");
    expect(src).toContain('withFrom(inboxHref(k), "/status")');
    expect(tKo("conceptProposals")).toBe("개념 제안");
  });
  it("⌘K 페이지 항목 — 인박스 concept 흐름", () => {
    expect(read("src/app/api/palette/route.ts")).toContain('href: inboxHref("concept")');
  });
  it("옛 딥링크(/status/jobs#curate)가 사이트에 남지 않았다", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name) && fs.readFileSync(p, "utf8").includes("/status/jobs#curate")) hits.push(path.relative(ROOT, p));
      }
    };
    walk(path.join(ROOT, "src"));
    expect(hits).toEqual([]);
  });
});
