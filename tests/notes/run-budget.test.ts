/**
 * 러너 CLI 플래그 읽기(순수) — `scripts/note-run.ts`는 import하면 main()이 돌아 테스트가 못 부르므로
 * 규약이 src/notes/run-budget.ts에 산다. 예산 해석기(단계별 회차 예산)는 실행 구조 리뉴얼 Task 10에서 은퇴 —
 * 예산은 잡별 시간당 상한(Task 2·Task 3 테스트)이 지킨다.
 */
import { describe, it, expect } from "vitest";
import { readFlag } from "@/notes/run-budget";

describe("readFlag", () => {
  it("`--name value`를 읽고 없으면 null", () => {
    expect(readFlag(["node", "x", "--job", "enrich"], "job")).toBe("enrich");
    expect(readFlag(["node", "x", "--job", "enrich"], "provider")).toBeNull();
    expect(readFlag(["node", "x", "--job"], "job")).toBeNull(); // 값이 없으면 없는 것으로
  });
});
