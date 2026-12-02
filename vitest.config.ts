import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // testTimeout: PGlite 통합 테스트는 매 테스트 인메모리 DB를 새로 만든다. 파일 수가 늘어
  // 병렬 실행 시 CPU 경합으로 기본 5초를 넘길 수 있어 여유를 둔다 (로직이 아닌 인프라 지연).
  // include: 테스트는 tests/ 아래에만 있다(2026-12-02) — 정하지 않으면 .claude/worktrees의 옛 사본까지 돌아(843파일) 결과가 섞였다.
  test: { include: ["tests/**/*.test.{ts,tsx}"], environment: "node", env: { TZ: "UTC" }, testTimeout: 20000, hookTimeout: 20000 },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
});
