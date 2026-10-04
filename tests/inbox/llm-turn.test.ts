/**
 * 인박스 기계 차례(src/inbox/llm-turn.ts · llm-turn-text.ts) — "LLM이 볼 것이 몇 건이고, 왜 돌거나 안 돌고, 마지막으로 무엇을 했나".
 *   ① 수: 인용 = LLM이 아직 안 본 pending 쌍 · 출처 = 미연결 후보 + 출처가 없는 논문(검증기 선별과 같은 집합) · 잡이 꺼지면 0
 *   ② 목록(읽기 전용): 수와 같은 길이, 무엇을 확인하려는지 한 마디
 *   ③ 문구: 데몬 멈춤 → 잡 상태 → 시간당 상한 → 다른 잡이 데몬을 쓰는 중 → 곧 · 0건이면 "LLM 차례 없음 · 마지막 회차 …"
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { citations, papers } from "@/db/schema";
import { saveJobPolicy } from "@/jobs/policy";
import { LLM_TURN_SCOPE, llmTurnListHref, loadInboxLlmTurn, loadLlmTurnList, loadLlmTurnState } from "@/inbox/llm-turn";
import { llmTurnLast, llmTurnNow, llmTurnText, type LlmTurnState } from "@/inbox/llm-turn-text";

async function seed() {
  const db = await createTestDb();
  const [a, b, c] = await db.insert(papers).values([
    { title: "A 미연결", venue: "Some Workshop", publicationDate: "2023-01", mapStatus: "active" },
    { title: "B arXiv 전용", venue: "arXiv.org", publicationDate: "2023-01", mapStatus: "active" },
    { title: "C 출처 문자열 없음", publicationDate: "2019-01", mapStatus: "active" },
  ]).returning();
  const base = { origin: "local" as const, tier: "nominal" as const };
  await db.insert(citations).values([
    { ...base, citingId: a.id, citedId: c.id, status: "pending", signals: {} },                                     // 기계 차례
    { ...base, citingId: b.id, citedId: c.id, status: "pending", signals: { identityLlm: { verdict: "unsure" } } }, // 사람 차례
    { ...base, citingId: b.id, citedId: a.id, status: "approved", signals: {} },
  ]);
  return { db, a, b, c };
}

describe("loadInboxLlmTurn · loadLlmTurnList", () => {
  it("인용 = LLM이 안 본 pending 쌍 · 출처 = 미연결 후보 + 출처가 없는 논문 전부", async () => {
    const { db, a } = await seed();
    expect(await loadInboxLlmTurn(db)).toEqual({ citation: 1, venue: 3 });
    const cites = await loadLlmTurnList(db, "citation");
    expect(cites).toHaveLength(1);
    expect(cites[0]).toMatchObject({ paperId: a.id, title: "A 미연결" });
    expect(cites[0].note).toContain("C 출처 문자열 없음");
    const venues = await loadLlmTurnList(db, "venue");
    expect(venues).toHaveLength(3);
    expect(venues[0].note).toContain('원문 출처 "Some Workshop"'); // 미연결 후보가 먼저(검증기 선별 순서)
    expect(venues.filter((v) => v.note.startsWith("출처 없음"))).toHaveLength(2);
  });
  it("잡이 꺼지면 기계 차례는 0 — 그 대기는 사람 차례다", async () => {
    const { db } = await seed();
    await saveJobPolicy(db, "verify.citation", { enabled: false });
    await saveJobPolicy(db, "verify.venue", { enabled: false });
    expect(await loadLlmTurnList(db, "citation")).toEqual([]);
    expect(await loadLlmTurnList(db, "venue")).toEqual([]);
    expect((await loadLlmTurnState(db, "venue")).row.status).toBe("off");
  });
  it("목록 주소는 ?scope=turn", () => {
    expect(llmTurnListHref("citation")).toBe(`/inbox?stream=citation&scope=${LLM_TURN_SCOPE}`);
    expect(llmTurnListHref("venue")).toBe("/inbox?stream=venue&scope=turn");
  });
  it("잡 상태는 잡 표의 그 행 — 한 번도 안 돈 잡·데몬 없음", async () => {
    const { db } = await seed();
    const s = await loadLlmTurnState(db, "citation");
    expect(s.row.id).toBe("verify.citation");
    expect(s.row.last).toBeNull();
    expect(s.daemon.alive).toBe(false);
  });
});

describe("llmTurnText — 문구", () => {
  const now = Date.parse("2026-10-04T12:00:00Z");
  const base: LlmTurnState = {
    row: { id: "verify.citation", status: "idle", last: null, next: {} },
    daemon: { alive: true, lastWork: null },
  };
  const withRow = (row: Partial<LlmTurnState["row"]>): LlmTurnState => ({ ...base, row: { ...base.row, ...row } });

  it("지금 상태 — 처음 걸린 사유가 답", () => {
    expect(llmTurnNow({ ...base, daemon: { alive: false, lastWork: null } }, now)).toBe("데몬이 멈춰 있어 돌지 않는 중");
    expect(llmTurnNow(withRow({ status: "running" }), now)).toBe("지금 처리 중");
    expect(llmTurnNow(withRow({ status: "blocked" }), now)).toBe("LLM 공급자 한도로 멈춤");
    expect(llmTurnNow(withRow({ status: "backoff" }), now)).toBe("실패 뒤 쉬는 중");
    expect(llmTurnNow(withRow({ next: { rateResetAt: new Date(now + 600_000).toISOString() } }), now)).toMatch(/^시간당 상한 · \d\d:\d\d 재개$/);
    expect(llmTurnNow(withRow({ next: { rateResetAt: new Date(now - 1).toISOString() } }), now)).toBe("곧 처리"); // 지난 상한은 무시
    expect(llmTurnNow(base, now)).toBe("곧 처리");
  });
  it("다른 잡이 데몬을 쓰는 중이면 그 잡 이름을 적는다(데몬은 한 번에 한 단위 — 10-04 실측: 학회 라벨 회차가 한 시간 넘게 차지)", () => {
    const busy = { alive: true, lastWork: { at: new Date(now).toISOString(), job: "conferences" as const, label: "학회 라벨", status: "running" as const } };
    expect(llmTurnNow({ ...base, daemon: busy }, now)).toBe("데몬이 지금 학회 라벨 실행 중 — 끝나면 차례");
    // 자기 자신이 도는 중이면 잡 행이 running이다 — lastWork가 자기여도 "다른 잡" 문구를 쓰지 않는다
    const self = { alive: true, lastWork: { ...busy.lastWork, job: "verify.citation" as const, label: "인용 검증" } };
    expect(llmTurnNow({ ...base, daemon: self }, now)).toBe("곧 처리");
  });
  it("마지막 회차 — 언제·결과·요약", () => {
    expect(llmTurnLast(base, now)).toBe("아직 돈 적 없음");
    const last = { at: new Date(now - 35 * 60_000).toISOString(), status: "ok" as const, summary: "묶음 1 · 확인 3 · 아님 16 · 못 정함 1" };
    expect(llmTurnLast(withRow({ last }), now)).toBe("마지막 회차 35분 전 성공 — 묶음 1 · 확인 3 · 아님 16 · 못 정함 1");
    expect(llmTurnLast(withRow({ last: { ...last, status: "failed" } }), now)).toContain("35분 전 실패");
  });
  it("한 문장 — 수가 있으면 지금 상태까지, 0이면 '차례 없음'과 마지막 회차, 꺼져 있으면 사람 차례라고", () => {
    const last = { at: new Date(now - 60_000).toISOString(), status: "ok" as const, summary: "논문 1" };
    expect(llmTurnText(9, "쌍", withRow({ last }), now)).toBe("LLM 차례 9쌍 · 곧 처리 · 마지막 회차 1분 전 성공 — 논문 1");
    expect(llmTurnText(0, "편", withRow({ last }), now)).toBe("LLM 차례 없음 · 마지막 회차 1분 전 성공 — 논문 1");
    expect(llmTurnText(0, "편", withRow({ status: "off" }), now)).toBe("LLM 검증 꺼짐 — 대기는 전부 사람 차례");
  });
});
