// 출처 검증기 조립·잡 러너 한 회차(2026-10-04 인박스 스펙 §7 verify.venue) — 잡 러너 verify.venue(실 VERIFIER_FACTORIES에서 이름으로
// 고른다)에 주입 callLlm·httpCheck로 한 단위: 논문 1 = 호출 1 · 웹 검색 도구 · counters(vVenue* — `...tally` 전개 핀) · 결과 로그 ·
// 사람이 LLM 지정을 되돌리면 overruled → 사람 대기 · 다시 판정하지 않음 · 파싱 실패 ×3 → 시도 소진 → 사람 대기. 실 LLM·실 네트워크 0.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "../jobs/runners/ctx-fixture";
import { createVenueVerifier } from "@/verify/venue/factory";
import { selectVenueTargets, type VenueTarget } from "@/verify/venue/select";
import { allowedToolsFor } from "@/jobs/call-kinds";
import { loadInboxCounts } from "@/inbox/counts";
import { loadVenueDeck } from "@/inbox/load-venue";
import { unassignVenueByUser } from "@/ingest/venues";
import { seedVenuePaper, seedVenueRow } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });
const urls: string[] = [];
const runner = (alive = true) => createVerifyRunners("venue", { httpCheck: async (u) => { urls.push(u); return alive; } });
const assignedJson = JSON.stringify({ verdict: "assigned", venueId: "icml", newVenue: null, year: 2023, note: "oral", url: "https://icml.cc/p", reason: "accepted 목록" });

describe("createVenueVerifier", () => {
  it("kindOf — 실린 해만 묻는 논문(yearless)은 실린 해 찾기 · 출처 미연결·출처가 없는 논문은 실린 곳 찾기 — 둘 다 웹 검색", () => {
    const v = createVenueVerifier({ httpCheck: async () => true });
    const target = (section: VenueTarget["section"]): VenueTarget => ({ paperId: "p", section, title: "T", venueText: "", recheck: false });
    expect(v.kindOf(target("yearless"))).toBe("venue-year");
    expect(v.kindOf(target("unlinked"))).toBe("venue-place");
    expect(v.kindOf(target("unpublished"))).toBe("venue-place");
    for (const section of ["unlinked", "unpublished", "yearless"] as const) expect(allowedToolsFor(v.kindOf(target(section))), section).toEqual(["WebSearch"]);
  });

  it("name·targetLabel(논문 id)·cardCount 1·targetNote(갈래별) · buildPrompt 선행 없이는 parse null · resultLogParts", async () => {
    const v = createVenueVerifier({ httpCheck: async () => true });
    expect(v.name).toBe("venue");
    const id = await seedVenuePaper(db, { title: "Scaling Laws", venue: "Proc. ICML" });
    await seedVenuePaper(db, { title: "Only arXiv", venue: "arXiv" });
    const [t1, t2] = (await selectVenueTargets(db, 5)).verify;
    expect(v.targetLabel(t1)).toBe(id);
    expect(v.cardCount(t1)).toBe(1);
    expect(v.targetNote(t1)).toBe('출처 미연결 후보 "Scaling Laws" · 원문 "Proc. ICML"');
    expect(v.targetNote(t2)).toBe('출처가 없는 논문 "Only arXiv" · 첫 확인');
    expect(v.parse(assignedJson)).toBeNull();
    expect(v.resultLogParts({ outcome: "venueAssigned", slug: id, cards: 1, venueLabel: "ICML 2023", createdVenue: true, demoted: null }))
      .toEqual(["ICML 2023", "새 출처"]);
    expect(v.resultLogParts({ outcome: "venueUnsure", slug: id, cards: 1, venueLabel: null, createdVenue: false, demoted: "근거 URL이 열리지 않음" }))
      .toEqual(["강등: 근거 URL이 열리지 않음"]);
  });
});

describe("verify.venue 잡 러너 — 주입 callLlm·httpCheck 한 회차", () => {
  it("정상: 호출 1(웹 검색) · 근거 URL 실측 · counters(vVenueAssigned + 공급자 칸) · 결과 로그 · 출처가 붙어 대상에서 빠진다", async () => {
    await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db, { title: "Scaling Laws" });
    const llm = scriptedLlm(reply(assignedJson));
    const ctx = mkCtx(db, "verify.venue", { callLlm: llm.fn });
    expect(await runner().hasWork(ctx)).toBe(1);
    urls.length = 0;
    const u = await runner().runOne!(ctx);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].allowedTools).toEqual(["WebSearch"]);
    expect(llm.kindsCalled).toEqual(["venue-place"]); // 출처 미연결 후보 = 실린 곳 찾기
    expect(llm.calls[0].prompt).toContain('"id": "icml"');
    expect(urls).toEqual(["https://icml.cc/p"]);
    expect(u.status).toBe("ok");
    expect(u.unitId).toBe(`venue/${id}`);
    // 러너 counters의 `...tally` 전개 — 출처 칸이 실제 단위 결과에 실린다(tsc가 못 잡는 자리의 핀)
    expect(u.counters).toMatchObject({ targetsV: 1, doneV: 1, vVenueAssigned: 1, vVenueUnpublished: 0, vVenueUnsure: 0, failedV: 0, llmClaude: 1 });
    expect(ctx.logs).toContain(`Pass V: venue/${id} — 출처 미연결 후보 "Scaling Laws" · 원문 "Proc. ICML"`);
    expect(ctx.logs).toContain(`완료(Pass V) venue/${id} → 출처 확정(${id}) — 카드 1장·ICML 2023 oral`);
    const [p] = await db.select().from(papers).where(eq(papers.id, id));
    expect(p.venueSource).toBe("llm");
    expect(await runner().hasWork(mkCtx(db, "verify.venue", { manual: true }))).toBe(0);
  });

  it("사람이 LLM 지정을 되돌리면 overruled → 인박스 출처 확정(사람 대기)에 서고 LLM은 다시 판정하지 않는다 · scope=llm 목록에서 빠진다", async () => {
    await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db);
    await runner().runOne!(mkCtx(db, "verify.venue", { callLlm: scriptedLlm(reply(assignedJson)).fn }));
    expect((await loadVenueDeck(db, "llm")).items.map((i) => i.paperId)).toEqual([id]);
    expect((await loadInboxCounts(db)).venue).toBe(0);

    expect((await unassignVenueByUser(db, id)).ok).toBe(true);
    expect(await runner().hasWork(mkCtx(db, "verify.venue", { manual: true }))).toBe(0); // 재판정 없음
    expect((await loadInboxCounts(db)).venue).toBe(1); // 사람 대기
    const deck = await loadVenueDeck(db, "unlinked");
    expect(deck.items.map((i) => i.paperId)).toEqual([id]);
    expect(deck.items[0].llm).toMatchObject({ verdict: "assigned", overruled: true });
    expect(deck.llmCount).toBe(0);
  });

  it("근거 URL이 죽었으면 재시도(실패가 아니라 '다시 볼 것' · 단위 ok · 시도 + 1 · 그 논문만 억제) — 셋째에 못 정함으로 사람 대기(사유 '근거 URL 확인 실패: url' · URL 보존)", async () => {
    await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db);
    const r = runner(false);
    for (let i = 1; i <= 2; i++) {
      const ctx = mkCtx(db, "verify.venue", { callLlm: scriptedLlm(reply(assignedJson)).fn, manual: true });
      const u = await r.runOne!(ctx);
      expect(u.status).toBe("ok"); // 홈 "실패 중" 경보를 켜지 않는다
      expect(u.counters).toMatchObject({ failedV: 0, doneV: 1, vVenueRetry: 1, vVenueUnsure: 0 });
      expect(ctx.logs).toContain(`완료(Pass V) venue/${id} → 다시 볼 것(${id}) — 카드 0장·근거 URL 확인 실패: https://icml.cc/p(시도 ${i}/3) — 다음 회차에 다시`);
      expect((await loadInboxCounts(db)).venue).toBe(0); // 아직 기계 차례
      expect(await r.hasWork(mkCtx(db, "verify.venue"))).toBe(0); // 단위 억제 — 같은 논문을 곧바로 다시 부르지 않는다
    }
    const u3 = await r.runOne!(mkCtx(db, "verify.venue", { callLlm: scriptedLlm(reply(assignedJson)).fn, manual: true }));
    expect(u3.counters).toMatchObject({ doneV: 1, vVenueUnsure: 1, vVenueAssigned: 0, vVenueRetry: 0 });
    const deck = await loadVenueDeck(db, "unlinked");
    expect(deck.items[0].llm).toMatchObject({ verdict: "unsure", reason: "근거 URL 확인 실패: https://icml.cc/p", url: "https://icml.cc/p", attempts: 0 });
  });

  it("공급자 장애(OAuth 만료 등 예외) ×3 — 시도를 태우지 않는다(0 그대로 · 여전히 기계 차례 · 인박스 대기 0)", async () => {
    const id = await seedVenuePaper(db);
    const r = runner();
    const boom = scriptedLlm(() => { throw new Error("OAuth token expired"); }).fn;
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.venue", { callLlm: boom, manual: true }));
      expect(u.status).toBe("failed");
    }
    const [p] = await db.select().from(papers).where(eq(papers.id, id));
    expect(p.venueVerifyAttempts).toBe(0);
    // 여전히 기계 차례(선별에 남는다 — hasWork는 단위 억제 중이라 잠시 0일 수 있다: 재시도 빈도는 억제가 묶는다)
    expect((await selectVenueTargets(db, 5)).verify.map((t) => t.paperId)).toEqual([id]);
    expect((await loadInboxCounts(db)).venue).toBe(0);
  });

  it("출처가 없는 논문의 파싱 실패 ×3 → '못 정함(답을 읽지 못함)' 답 · 시도 0 — 90일 안엔 쉬고 90일 뒤 다시 대상(발표 3년 이내 논문 — 못 정함은 연속 출처 없음을 세지 않는다)", async () => {
    // 러너가 실제 시계를 쓴다 — 재확인의 나이 판정(발표 3년 이내)에 걸리지 않게 올해 발표로 심는다.
    const id = await seedVenuePaper(db, { venue: "arXiv", publicationDate: `${new Date().getFullYear()}-01-01` });
    const r = runner();
    const llm = scriptedLlm(reply("JSON 아님")).fn;
    for (let i = 1; i <= 3; i++) await r.runOne!(mkCtx(db, "verify.venue", { callLlm: llm, manual: true }));
    const [p] = await db.select().from(papers).where(eq(papers.id, id));
    expect(p.venueVerifyAttempts).toBe(0);
    expect(p.venueCheck).toMatchObject({ verdict: "unsure", reason: "답을 읽지 못함" });
    expect(await r.hasWork(mkCtx(db, "verify.venue", { manual: true }))).toBe(0);
    const later = new Date(p.venueCheckedAt!.getTime() + 91 * 86_400_000);
    expect((await selectVenueTargets(db, 5, later)).verify.map((t) => t.paperId)).toEqual([id]);
  });

  it("파싱 실패 ×3 → 시도 소진 → hasWork 0 · 사람 대기 · vUnparsed", async () => {
    await seedVenuePaper(db);
    const r = runner();
    const llm = scriptedLlm(reply("JSON 아님")).fn;
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.venue", { callLlm: llm, manual: true }));
      expect(u.counters).toMatchObject({ vUnparsed: 1, doneV: 0 });
    }
    expect(await r.hasWork(mkCtx(db, "verify.venue", { manual: true }))).toBe(0);
    expect((await loadInboxCounts(db)).venue).toBe(1);
  });

  it("출처가 없는 논문 — 게재처 없음 답 → 90일 안에는 다시 보지 않는다(인박스 대기 수에는 들지 않는다)", async () => {
    await seedVenuePaper(db, { venue: "arXiv" });
    const u = await runner().runOne!(mkCtx(db, "verify.venue", { callLlm: scriptedLlm(reply(JSON.stringify({ verdict: "unpublished", reason: "프리프린트뿐" }))).fn }));
    expect(u.counters).toMatchObject({ vVenueUnpublished: 1 });
    expect(await runner().hasWork(mkCtx(db, "verify.venue", { manual: true }))).toBe(0);
    expect((await loadInboxCounts(db)).venue).toBe(0);
    expect((await loadVenueDeck(db, "arxiv")).items[0].llm).toMatchObject({ verdict: "unpublished", reason: "프리프린트뿐" });
  });
});
