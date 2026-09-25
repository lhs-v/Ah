/**
 * 관례 핀(감사 A75): src/app/api 아래 모든 route.ts가 `export const dynamic = "force-dynamic"`을 선언한다.
 * 55개 중 18개가 빠져 반만 지켜지던 관례를 한 벌로 맞췄다(Next 16은 route GET을 기본 캐시하지 않아 지금은
 * 무해하지만, 캐시 설정이 바뀌면 인자 없는 GET인 /api/palette부터 낡은 응답을 낸다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? routeFiles(p) : e.name === "route.ts" ? [p] : [];
  });
}

describe("API 라우트 force-dynamic 관례", () => {
  it("모든 route.ts가 선언한다", () => {
    const files = routeFiles(path.resolve(__dirname, "../../src/app/api"));
    expect(files.length).toBeGreaterThan(50);
    const missing = files.filter((f) => !/^export const dynamic = "force-dynamic";$/m.test(fs.readFileSync(f, "utf8")));
    expect(missing.map((f) => path.relative(process.cwd(), f))).toEqual([]);
  });
});
