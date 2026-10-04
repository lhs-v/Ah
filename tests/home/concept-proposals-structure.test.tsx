/**
 * 개념 제안의 진입점 — 2026-10-04 인박스(스펙 §0 H7): 카드·적용·무시는 /inbox?stream=concept(tests/inbox/concept-card-render·
 * load-concept가 핀한다), 구 전용 화면 /concepts/proposals는 redirect(tests/inbox/concept-proposals-redirect가 핀한다).
 *
 * ① 정적 세그먼트는 남는다(redirect) — "proposals"는 여전히 개념 slug 예약어 · 구 목록 코드는 없다.
 * ② 진입점: /status/jobs #curate는 한 줄(앵커 id 유지) + 인박스 링크 · /status 대기열·⌘K는 인박스 concept 흐름(인박스 태스크 1 —
 *    구 "개념 정리" 묶음은 인박스 여섯 흐름 카드로 접혔다) · 옛 딥링크 grep 0.
 * ③ 주기 새로고침 공용 부품(@/app/auto-refresh) — /status/jobs가 쓴다(구 개념 제안 화면도 썼다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { backLabel } from "@/app/nav-back";
import { tKo } from "@/app/terms";

const ROOT = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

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

describe("/concepts/proposals — 인박스로 redirect", () => {
  it("정적 세그먼트는 남는다(/concepts/[slug]와 같은 층 — Next는 정적 세그먼트를 먼저 맞춘다) · 구 목록 코드는 없다", () => {
    expect(fs.existsSync(path.join(ROOT, "src/app/concepts/[slug]/page.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "src/app/concepts/proposals/page.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, "src/app/concepts/proposals/curate-proposals.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "src/app/status/jobs/curate-proposals.tsx"))).toBe(false);
    expect(read("src/app/concepts/proposals/page.tsx")).toContain('redirect(from ? withFrom(inboxHref("concept"), from) : inboxHref("concept"))');
  });
  it("복귀 라벨 — 개념 페이지는 '← Concepts'", () => {
    expect(backLabel("/concepts/attention")).toBe("← Concepts");
  });
});

describe("진입점", () => {
  it("/status/jobs — #curate 절은 한 줄 요약(앵커 id 유지 · 카드 없음) · 링크는 인박스 개념 제안 흐름", () => {
    const src = read("src/app/status/jobs/page.tsx");
    expect(src).toContain('id="curate"');
    expect(src).not.toContain("<CurateProposals");
    expect(src).toContain('withFrom(inboxHref("concept"), "/status/jobs")');
    expect(src).not.toContain('"/concepts/proposals"');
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

describe("주기 새로고침 공용 부품", () => {
  it("클라 · 안 보는 탭은 건너뛴다 · 값 import는 react·next/navigation뿐", () => {
    const shared = read("src/app/auto-refresh.tsx");
    expect(shared.trimStart().startsWith('"use client"')).toBe(true);
    expect(shared).toContain('document.visibilityState === "visible"');
    expect(valueImports(shared).filter((s) => !["react", "next/navigation"].includes(s))).toEqual([]);
  });
});
