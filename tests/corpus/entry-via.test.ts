/**
 * 입장 경로 트립와이어(2026-10-19 — papers.entry_via·entry_by, 0068). 논문 **생성** 경로가 전부 입장 경로를 적는가를 소스로 본다:
 *   · `src/**`의 `insert(papers)` — 바로 뒤 `.values(…)` 인자에 entryVia·entryBy가 있어야 한다
 *   · `src/**`의 `createExternalPaper(` 호출(정의 제외) — 인자에 `entry:`가 있어야 한다(타입도 필수지만, 스프레드·as 우회를 소스로 한 번 더 막는다)
 * 새 생성 경로가 생기면 여기서 빨강이 된다 — 그 경로의 entry_via 값을 정하고(ENTRY_VIAS에 없으면 어휘에 덧붙이고) ARCHITECTURE
 * 소유권 표의 입장 경로 줄에 올린다. 경로별 값은 각 경로의 생성 테스트가 핀한다(external-paper·seed·papers-arxiv·collect·upload·capture·capture-card).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC = path.join(process.cwd(), "src");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** text[open]이 "("일 때 짝 ")"까지의 안쪽. 문자열 안 괄호는 생성 경로 인자에 없다(단순 계수로 충분). */
function argsAt(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error("짝 없는 괄호");
}

type Site = { file: string; line: number; args: string };

function sites(): { inserts: Site[]; externals: Site[] } {
  const inserts: Site[] = [];
  const externals: Site[] = [];
  for (const file of walk(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
    const lineOf = (i: number) => text.slice(0, i).split("\n").length;
    for (const m of text.matchAll(/\.insert\(\s*papers\s*\)/g)) {
      const v = text.indexOf(".values(", m.index);
      inserts.push({ file: rel, line: lineOf(m.index), args: v < 0 ? "" : argsAt(text, v + ".values".length) });
    }
    for (const m of text.matchAll(/createExternalPaper\(/g)) {
      if (/function\s+$/.test(text.slice(Math.max(0, m.index - 20), m.index))) continue; // 정의
      if (/^\s*(\*|\/\/)/.test(text.slice(text.lastIndexOf("\n", m.index) + 1, m.index))) continue; // 주석 속 낱말
      externals.push({ file: rel, line: lineOf(m.index), args: argsAt(text, m.index + "createExternalPaper".length) });
    }
  }
  return { inserts, externals };
}

describe("입장 경로 트립와이어", () => {
  const { inserts, externals } = sites();

  it("insert(papers) — 모든 자리가 entryVia·entryBy를 넣는다", () => {
    // 지금의 자리(2026-10-19): createExternalPaper 본체 · collectPaper · createPaperFromUpload
    expect(inserts.map((s) => s.file).sort()).toEqual(
      expect.arrayContaining(["src/corpus/external-paper.ts", "src/ingest/collect.ts", "src/ingest/upload.ts"]),
    );
    const missing = inserts.filter((s) => !/\bentryVia\s*:/.test(s.args) || !/\bentryBy\s*:/.test(s.args));
    expect(missing.map((s) => `${s.file}:${s.line}`)).toEqual([]);
  });

  it("createExternalPaper( — 모든 호출이 entry를 넘긴다", () => {
    // 지금의 호출(2026-10-19): 시드 · 업로드 독 arXiv · 대화 포착 · 인박스 포착 재시도
    expect(externals.map((s) => s.file).sort()).toEqual(
      expect.arrayContaining([
        "src/app/api/papers/arxiv/logic.ts", "src/capture/actions.ts", "src/capture/capture.ts", "src/corpus/seed.ts",
      ]),
    );
    const missing = externals.filter((s) => !/\bentry\s*:/.test(s.args));
    expect(missing.map((s) => `${s.file}:${s.line}`)).toEqual([]);
  });
});
