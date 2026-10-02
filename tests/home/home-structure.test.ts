/**
 * 홈 구조 트립와이어(2026-10-02 홈 재설계 — 스포트라이트 모듈 §8 "화면").
 *   ① "use client" 부품(스포트라이트 카드·목록·무대)의 값 import는 순수 모듈뿐 — DB·node 모듈이 브라우저 번들에 실리지 않게
 *      (관례: tests/home/status-jobs-structure.test.ts). spotlight-rotation.ts는 nav-back·format-time만, home-scale.ts는 import 0.
 *   ② 기록 판정은 한 벌 — 노출 문턱은 kinds.SEEN_MIN_MS, po:nolog는 app/no-log.ts(R6·R7·R26). 부품이 제 상수·키를 만들지 않는다.
 *   ③ 치수는 home-scale 표에서만 — 새 부품 style에 1~9로 시작하는 치수 리터럴이 없다(0·상수·상수 산술·템플릿은 통과).
 *   ④ 강조 버튼은 화면에 하나(스펙 §5 요소 10) — 새 부품은 주 버튼 높이(BUTTON_H)·링크색 테두리를 쓰지 않는다.
 * (한계: `import "x";` 부수효과 import·주석 줄은 보지 않는다. Task 12가 페이지 절을 더한다.)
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
  it("새 부품은 BUTTON_H·링크색 테두리를 쓰지 않는다 — 홈의 강조 버튼은 NextReadBlock의 '읽기 →'", () => {
    for (const f of NEW_PARTS) {
      const src = read(f);
      expect({ f, buttonH: /\bBUTTON_H\b/.test(src), linkBorder: /solid var\(--link\)/.test(src) })
        .toEqual({ f, buttonH: false, linkBorder: false });
    }
    const nextRead = read("next-read-block.tsx");
    expect(nextRead).toContain("BUTTON_H");
    expect(nextRead).toContain("읽기 →");
  });
});
