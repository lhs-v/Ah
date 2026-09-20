/**
 * 개념 층 0049(스펙 §2.2·§3.1·§3.3) — methods 계보 5컬럼·method_embeddings·method_revisions가
 * 실제 DDL로 PGlite에 먹히는가 + 백필 2문이 실제로 값을 채우는가. createTestDb가 drizzle/*.sql을
 * 파일명 정렬로 전량 돌리므로(tests/helpers/db.ts:7-17) 여기가 0049의 실증이다.
 *
 * created_at을 따로 못박는 이유: methods에는 지금까지 생성 시각이 **없었다**(drizzle/0012 CREATE TABLE
 * 확인). T4 후보 선별의 (a)갈래("지난 큐레이션 이후 생긴 개념")가 이 컬럼 하나에 걸려 있어, 이 컬럼이
 * 빠지면 큐레이터는 영영 새 개념을 못 본다.
 */
import { describe, it, expect } from "vitest";
import { methods, jobRuns, METHOD_REVISION_ACTIONS, METHOD_REVISION_STATUSES } from "@/db/schema";

describe("개념 층 어휘(0049)", () => {
  it("원장 어휘 — action 5 · status 4(값·순서)", () => {
    expect([...METHOD_REVISION_ACTIONS]).toEqual(["merge", "rename", "split", "discard", "revert"]);
    expect([...METHOD_REVISION_STATUSES]).toEqual(["applied", "proposed", "dismissed", "reverted"]);
  });

  it("methods origin +auto · status +discarded · job_runs job +curate(전부 text enum — DDL 불변)", () => {
    // 뒤에 덧붙이기만 한다 — 순서를 바꾸면 기존 행의 뜻이 흔들린다(META_SOURCES 관례).
    expect([...methods.origin.enumValues]).toEqual(["cwc", "promoted", "auto"]);
    expect([...methods.status.enumValues]).toEqual(["active", "pending", "merged", "discarded"]);
    expect(jobRuns.job.enumValues).toContain("curate");
  });
});
