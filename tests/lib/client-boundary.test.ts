/**
 * 'use client' 경계 트립와이어(2026-11-25 운영 사고) — 서버 모듈은 'use client' 모듈에서 **컴포넌트(대문자 이름)와 타입만** 가져온다.
 * 클라 모듈의 함수·상수는 서버에서 값이 아니라 클라 참조다: 부르면 "Attempted to call canCollect() from the server" 로 화면이 깨진다
 * (/recommend·/tasks가 collect-button의 다시 내보낸 canCollect를 불렀다 — 목록에 들일 항목이 있을 때만 던져 11-14부터 간헐로 숨어 있었다).
 * 서버와 클라가 함께 읽는 규칙은 순수 모듈(예: src/ingest/collect-rule.ts)에 두고 양쪽이 거기서 직접 읽는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC = path.join(process.cwd(), "src");

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(tsx|ts)$/.test(e.name) ? [p] : [];
  });
}

/** 첫 문장이 "use client"인가(앞의 주석은 건너뛴다). */
const isClient = (file: string) => /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(fs.readFileSync(file, "utf8"));

/** import 경로 → 파일(@/ 별칭·상대 경로만 — 패키지는 범위 밖). */
function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

describe("'use client' 경계", () => {
  it("서버 모듈은 클라 모듈에서 컴포넌트·타입만 가져온다(함수·상수를 부르면 서버 화면이 던진다)", () => {
    const bad: string[] = [];
    for (const file of walk(SRC)) {
      if (isClient(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const m of text.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g)) {
        if (m[1]) continue;
        const target = resolveImport(file, m[3]);
        if (!target || !isClient(target)) continue;
        for (const raw of m[2].split(",").map((x) => x.trim()).filter(Boolean)) {
          if (raw.startsWith("type ")) continue;
          const name = raw.split(/\s+as\s+/)[0].trim();
          if (/^[A-Z][a-z0-9]/.test(name)) continue; // 컴포넌트(PascalCase) — 서버가 렌더해 넘기는 것은 된다
          bad.push(`${path.relative(process.cwd(), file)} ← ${name} (${m[3]})`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
