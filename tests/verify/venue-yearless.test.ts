/**
 * 실린 해 물음(verify.venue 셋째 갈래 "yearless" — 출처는 있는데 실린 해가 없는 논문, 2026-11-19).
 *   ① 술어(순수): 대상(원천이 LLM이 덮을 수 있는 것만) · 기계 차례(그 출처에 아직 답이 없을 때 — 답하면 같은 출처는 다시 묻지 않는다 · 출처가
 *      바뀌면 다시) · 사람 차례(잡이 켜져 있을 때만 — 꺼지면 기다린다) · 가스 상태 한 낱말
 *   ② 선별 순서: 미연결 후보 → 출처가 없는 논문의 첫 확인 → yearless → 재확인
 *   ③ 인입: 같은 출처 + 해 = 해만(소식 없음 · yearOnly · prior) · 출처 바로잡기 · 못 정함(unsure — 사람 대기) · 출처 없음 답·출처가 아닌 곳·해 없는
 *      지정은 unsure(출처 없음을 남기지 않는다) · 가드 · 근거 URL 재시도 · 답 못 읽음 상한
 *   ④ 수(인박스 출처 확정·/status 출처 검증 대기·기계 차례 줄)·덱 카드(linked) · 프롬프트 변형
 *   ⑤ 되돌리기: LLM 지정 취소(해만 거둠 — 지정 전 원천) · 사람 지정 되돌리기(restore)
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { paperEvents, papers, venues, type VenueCheck } from "@/db/schema";
import {
  isYearlessVenueTarget, venueAwaitingUser, venueGasState, venueLlmTurn, VENUE_LLM_MAX_ATTEMPTS, type VenueCheckState,
} from "@/ops/venue-awaiting";
import { loadVenueConfirmDeck, loadVenueGap } from "@/ops/venue-confirm";
import { selectVenueTargets, type VenueTarget } from "@/verify/venue/select";
import { applyVenueVerdict, noteVenueAttempt, VENUE_UNREAD_REASON, VENUE_YEAR_UNKNOWN_REASON, venueContradictionReason } from "@/verify/venue/apply";
import { buildVenuePrompt } from "@/verify/venue/prompt";
import type { VenueVerdict } from "@/verify/venue/parse";
import { loadInboxCounts } from "@/inbox/counts";
import { loadInboxLlmTurn, loadLlmTurnList } from "@/inbox/llm-turn";
import { loadVenueDeck } from "@/inbox/load-venue";
import { loadStatusData } from "@/ops/status-data";
import { saveJobPolicy } from "@/jobs/policy";
import { assignVenueByUserResult, unassignVenueByUser } from "@/ingest/venues";
import { seedVenuePaper, seedVenueRow } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NOW = new Date("2026-11-19T00:00:00Z");
const OLD = new Date(Date.now() - 30 * 86_400_000);
const ok = { httpCheck: async () => true };
const dead = { httpCheck: async () => false };
const row = async (id: string) => (await db.select().from(papers).where(eq(papers.id, id)))[0];

/** 출처는 있는데 실린 해가 없는 논문(지도 위 · 원천 s2 기본). */
async function seedYearless(venueId: string, over: Partial<typeof papers.$inferInsert> = {}): Promise<string> {
  const [p] = await db.insert(papers).values({
    title: "CHI paper", venue: "CHI Conference on Human Factors", status: "ready", mapStatus: "active", arxivId: "2509.01234",
    publicationDate: "2025-09-10", venueId, venueSource: "s2", createdAt: OLD, ...over,
  }).returning({ id: papers.id });
  return p.id;
}

const st = (over: Partial<VenueCheckState> = {}): VenueCheckState =>
  ({ venueCheckedAt: null, venueCheck: null, venueVerifyAttempts: 0, venue: "CHI", publicationDate: "2025-09-10", venueId: "v-chi", ...over });

describe("술어 — 실린 해 물음(순수)", () => {
  it("대상: 출처 있음 ∧ 해 없음 ∧ 원천이 LLM 이하(seed·s2·llm·모름) — 사람·학회 목록이 쥔 것과 해가 있는 것은 아니다", () => {
    expect(isYearlessVenueTarget("v", null, "s2")).toBe(true);
    expect(isYearlessVenueTarget("v", null, "llm")).toBe(true);
    expect(isYearlessVenueTarget("v", null, "seed")).toBe(true);
    expect(isYearlessVenueTarget("v", null, null)).toBe(true);
    expect(isYearlessVenueTarget("v", null, "user")).toBe(false);
    expect(isYearlessVenueTarget("v", null, "conferences")).toBe(false);
    expect(isYearlessVenueTarget("v", 2022, "s2")).toBe(false);
    expect(isYearlessVenueTarget(null, null, null)).toBe(false);
  });
  it("기계 차례: 그 출처에 대한 답이 없을 때만(시각 무관) — 같은 출처에 답했으면 다시 묻지 않는다 · 출처가 바뀌면 다시 · 되돌림·시도 소진은 아니다", () => {
    expect(venueLlmTurn("yearless", st(), NOW)).toBe(true);
    // 다른 갈래의 옛 답(출처가 붙기 전의 출처 없음)은 이 물음의 답이 아니다
    expect(venueLlmTurn("yearless", st({ venueCheckedAt: NOW, venueCheck: { verdict: "unpublished", reason: "r" } }), NOW)).toBe(true);
    const answered: VenueCheck = { verdict: "unsure", reason: "r", yearFor: "v-chi" };
    expect(venueLlmTurn("yearless", st({ venueCheckedAt: new Date(0), venueCheck: answered }), NOW)).toBe(false); // 아주 오래전 답이어도
    expect(venueLlmTurn("yearless", st({ venueCheckedAt: NOW, venueCheck: answered, venueId: "v-uist" }), NOW)).toBe(true); // 출처가 바뀜
    expect(venueLlmTurn("yearless", st({ venueCheck: { verdict: "assigned", reason: "r", overruled: true } }), NOW)).toBe(false);
    expect(venueLlmTurn("yearless", st({ venueVerifyAttempts: VENUE_LLM_MAX_ATTEMPTS }), NOW)).toBe(false);
  });
  it("사람 차례: 잡이 켜져 있고 기계 차례가 아닐 때만 — 꺼져 있으면 기다린다(미연결 후보와 반대 — 인박스로 쏟지 않는다)", () => {
    const answered = st({ venueCheckedAt: NOW, venueCheck: { verdict: "unsure", reason: "r", yearFor: "v-chi" } });
    expect(venueAwaitingUser(answered, true, "yearless")).toBe(true);
    expect(venueAwaitingUser(answered, false, "yearless")).toBe(false);
    expect(venueAwaitingUser(st(), true, "yearless")).toBe(false); // 기계 차례
    expect(venueAwaitingUser(st({ venueVerifyAttempts: 3 }), true, "yearless")).toBe(true);
    expect(venueAwaitingUser(st(), false)).toBe(true); // 기본 갈래(미연결 후보)는 그대로 — 꺼지면 전부 사람
  });
  it("가스 상태: 출처 없음(unpublished) · 못 정함(그 밖의 답 · 되돌림) · 아직 찾아보지 않음", () => {
    expect(venueGasState({ venueCheckedAt: null, venueCheck: null })).toBe("unchecked");
    expect(venueGasState({ venueCheckedAt: NOW, venueCheck: { verdict: "unpublished", reason: "r" } })).toBe("none");
    expect(venueGasState({ venueCheckedAt: NOW, venueCheck: { verdict: "unsure", reason: "r" } })).toBe("unsure");
    expect(venueGasState({ venueCheckedAt: NOW, venueCheck: { verdict: "assigned", reason: "r", overruled: true } })).toBe("unsure");
    expect(venueGasState({ venueCheckedAt: NOW, venueCheck: { verdict: "unpublished", reason: "r", overruled: true } })).toBe("unsure");
  });
});

describe("선별 순서 — 미연결 후보 → 출처가 없는 논문 첫 확인 → 실린 해 → 재확인", () => {
  it("새로 든 논문(첫 확인)이 밀린 실린 해 물음 뒤에 서지 않고, 실린 해 물음이 90일 재확인보다 먼저다 · 사람·학회가 쥔 출처·해 있는 논문은 빠진다", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const unl = await seedVenuePaper(db, { title: "미연결", venue: "Proc. ICML" });
    const recheck = await seedVenuePaper(db, { title: "재확인", venue: "arXiv", checkedAt: new Date(NOW.getTime() - 100 * 86_400_000), check: { verdict: "unpublished", reason: "r" }, publicationDate: "2025-03-01" });
    const yl = await seedYearless(chi);
    const first = await seedVenuePaper(db, { title: "첫 확인", venue: null });
    await seedYearless(chi, { venueSource: "user" });
    await seedYearless(chi, { venueYear: 2026 });
    await seedYearless(chi, { venueCheckedAt: NOW, venueCheck: { verdict: "unsure", reason: "r", yearFor: chi } }); // 답함 — 사람 차례
    const sel = await selectVenueTargets(db, 10, NOW);
    expect(sel.verify.map((t) => t.paperId)).toEqual([unl, first, yl, recheck]);
    expect(sel.verify[2]).toMatchObject({ section: "yearless", linked: { venueId: chi, slug: "chi", shortName: "CHI" } });
  });
});

const target = async (id: string): Promise<VenueTarget> => {
  const t = (await selectVenueTargets(db, 50, NOW)).verify.find((x) => x.paperId === id);
  if (!t) throw new Error("대상 아님");
  return t;
};
const assigned = (venue: Extract<VenueVerdict, { verdict: "assigned" }>["venue"], over: Partial<Extract<VenueVerdict, { verdict: "assigned" }>> = {}): VenueVerdict =>
  ({ verdict: "assigned", venue, year: 2026, note: null, url: "https://dblp.org/rec/conf/chi/JainPVWC26", reason: "DBLP CHI 2026 항목", ...over });

describe("applyVenueVerdict — 실린 해 물음", () => {
  it("같은 출처 + 해 → 해만 채운다(원천 llm · 비고 그대로 · 소식 없음) · venue_check에 yearFor·prior·yearOnly · 다시 묻지 않는다", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const id = await seedYearless(chi, { venueNote: "poster" });
    const r = await applyVenueVerdict(db, await target(id), assigned({ kind: "existing", id: "chi" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", venueLabel: "CHI 2026 poster", yearOnly: true, demoted: null });
    const p = await row(id);
    expect([p.venueId, p.venueYear, p.venueNote, p.venueSource]).toEqual([chi, 2026, "poster", "llm"]);
    expect(p.venueCheck).toEqual({
      verdict: "assigned", reason: "DBLP CHI 2026 항목", url: "https://dblp.org/rec/conf/chi/JainPVWC26", venueText: "CHI Conference on Human Factors",
      yearFor: chi, prior: { source: "s2", note: "poster" }, yearOnly: true,
    });
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, id))).toEqual([]); // 해만 — 게재 확인 소식이 아니다
    expect((await selectVenueTargets(db, 10, NOW)).verify).toEqual([]);
  });

  it("근거가 다른 출처를 가리키면 바로잡는다(출처 + 해 · 소식) — yearOnly 아님 · prior는 지정 전 원천", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const uist = await seedVenueRow(db, "UIST");
    const id = await seedYearless(chi);
    const r = await applyVenueVerdict(db, await target(id), assigned({ kind: "existing", id: "uist" }, { year: 2025 }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", venueLabel: "UIST 2025", demoted: null });
    expect(r.yearOnly).toBeUndefined();
    expect(await row(id)).toMatchObject({ venueId: uist, venueYear: 2025, venueSource: "llm", venueCheck: { yearFor: chi, prior: { source: "s2", note: null } } });
    expect((await row(id)).venueCheck?.yearOnly).toBeUndefined();
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, id))).toHaveLength(1);
  });

  it("출처 없음(unpublished)은 남기지 않는다 — 알려진 출처와 어긋남 못 정함(사유 앞에) · 출처가 아닌 곳(CoRR)도 · 해 없는 지정도 못 정함 → 사람 대기", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const a = await seedYearless(chi);
    expect(await applyVenueVerdict(db, await target(a), { verdict: "unpublished", url: null, reason: "프리프린트뿐" }, ok, NOW))
      .toMatchObject({ outcome: "venueUnsure", demoted: venueContradictionReason("CHI") });
    expect((await row(a)).venueCheck).toEqual({
      verdict: "unsure", reason: "알려진 출처 CHI와 어긋남(실린 기록을 찾지 못함) — 프리프린트뿐", venueText: "CHI Conference on Human Factors", yearFor: chi,
    });
    expect(await row(a)).toMatchObject({ venueId: chi, venueYear: null, venueSource: "s2" }); // 출처는 그대로
    const b = await seedYearless(chi);
    const rb = await applyVenueVerdict(db, await target(b), assigned({ kind: "new", shortName: "CoRR", name: "Computing Research Repository", venueKind: "other" }), ok, NOW);
    expect(rb.outcome).toBe("venueUnsure");
    expect((await row(b)).venueCheck?.reason).toContain("알려진 출처 CHI와 어긋남");
    const c = await seedYearless(chi);
    expect(await applyVenueVerdict(db, await target(c), assigned({ kind: "existing", id: "chi" }, { year: null }), ok, NOW))
      .toMatchObject({ outcome: "venueUnsure", demoted: VENUE_YEAR_UNKNOWN_REASON });
    expect((await row(c)).venueYear).toBeNull();
    const d = await seedYearless(chi);
    await applyVenueVerdict(db, await target(d), { verdict: "unsure", url: "https://openreview.net/x", reason: "두 해에 같은 제목" }, ok, NOW);
    // 셋 다 사람 차례(잡 켜짐) — 인박스 출처 확정 수에 든다 · 기계 차례에서는 빠진다
    expect((await loadInboxCounts(db)).venue).toBe(4);
    expect((await selectVenueTargets(db, 10, NOW)).verify).toEqual([]);
    expect(await db.select().from(venues)).toHaveLength(1); // CoRR 출처 행을 만들지 않았다
  });

  it("가드: 그 사이 해가 생김(학회 수확) · 출처가 바뀜 · 사람이 쥠 → 아무것도 쓰지 않는 failed", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const id = await seedYearless(chi);
    const t = await target(id);
    await db.update(papers).set({ venueYear: 2026, venueSource: "conferences" }).where(eq(papers.id, id));
    expect(await applyVenueVerdict(db, t, assigned({ kind: "existing", id: "chi" }), ok, NOW)).toMatchObject({ outcome: "failed" });
    expect((await row(id)).venueCheck).toBeNull();
  });

  it("근거 URL이 안 열리면 재시도(시도 + 1) · 상한이면 못 정함 + 물은 출처(사람 대기) · 답 못 읽음 상한도 같다", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const id = await seedYearless(chi);
    const t = await target(id);
    for (let i = 1; i <= 2; i++) {
      expect((await applyVenueVerdict(db, t, assigned({ kind: "existing", id: "chi" }), dead, NOW)).outcome).toBe("venueRetry");
      expect((await row(id)).venueVerifyAttempts).toBe(i);
    }
    expect((await applyVenueVerdict(db, t, assigned({ kind: "existing", id: "chi" }), dead, NOW)).outcome).toBe("venueUnsure");
    expect(await row(id)).toMatchObject({ venueYear: null, venueVerifyAttempts: 0, venueCheck: { verdict: "unsure", yearFor: chi, url: "https://dblp.org/rec/conf/chi/JainPVWC26" } });

    const u = await seedYearless(chi);
    const tu = await target(u);
    for (let i = 0; i < 3; i++) await noteVenueAttempt(db, tu, "unparsed", NOW);
    expect(await row(u)).toMatchObject({ venueVerifyAttempts: 0, venueCheck: { verdict: "unsure", reason: VENUE_UNREAD_REASON, yearFor: chi } });
    await noteVenueAttempt(db, tu, "failed", NOW); // 호출 실패는 시도를 태우지 않는다
    expect((await row(u)).venueVerifyAttempts).toBe(0);
  });
});

describe("수·덱·프롬프트 — 같은 술어 한 벌", () => {
  it("잡 켜짐: 기계 차례 = /status 출처 검증 대기(yearless)·인박스 LLM 줄 · 못 정한 것 = 인박스 출처 확정 수·덱 카드(linked, 제안 없음) · 꺼짐: 둘 다 0(기다린다)", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const turn = await seedYearless(chi, { title: "물을 차례" });
    const wait = await seedYearless(chi, { title: "못 정함", venueCheckedAt: NOW, venueCheck: { verdict: "unsure", reason: "엇갈림", yearFor: chi } });
    const on = await loadStatusData(db, NOW.getTime());
    expect(on.queue.venueVerifyPending).toEqual({ unlinked: 0, unpublished: 0, yearless: 1 });
    expect(on.queue.streams.venue).toBe(1);
    expect((await loadInboxLlmTurn(db)).venue).toBe(1);
    expect(await loadLlmTurnList(db, "venue")).toEqual([{ key: turn, paperId: turn, title: "물을 차례", note: "출처 CHI — 실린 해를 확인" }]);
    const deck = await loadVenueConfirmDeck(db, NOW);
    expect(deck.unlinked.map((i) => i.paperId)).toEqual([wait]);
    expect(deck.unlinked[0]).toMatchObject({
      suggestions: [], linked: { venueId: chi, shortName: "CHI", slug: "chi", source: "s2", note: null },
      llm: { verdict: "unsure", reason: "엇갈림" },
    });
    expect((await loadVenueDeck(db, "unlinked", NOW)).items[0].linked?.venueId).toBe(chi);

    await saveJobPolicy(db, "verify.venue", { enabled: false });
    const off = await loadStatusData(db, NOW.getTime());
    expect(off.queue.venueVerifyPending.yearless).toBe(0);
    expect(off.queue.streams.venue).toBe(0); // 기다린다 — 인박스로 쏟지 않는다
    expect((await loadVenueGap(db, NOW)).yearless).toHaveLength(2);
  });

  it("실린 해 카드의 LLM 기록은 그 출처에 대한 답만 — 출처가 붙기 전의 옛 답(출처 없음)은 싣지 않는다(시도 수는 싣는다)", async () => {
    const chi = await seedVenueRow(db, "CHI");
    await seedYearless(chi, { venueVerifyAttempts: 3, venueCheckedAt: NOW, venueCheck: { verdict: "unpublished", reason: "옛 답" } });
    const [it0] = (await loadVenueConfirmDeck(db, NOW)).unlinked;
    expect(it0.llm).toMatchObject({ verdict: null, reason: null, attempts: 3 });
  });

  it("프롬프트 변형 — 알려진 출처(knownVenue)·arXiv 달을 싣고 해를 묻는다 · 출처 없음을 답하지 말라 · 근거 URL 우선순위 · 화이트리스트는 같다", async () => {
    const chi = await seedVenueRow(db, "CHI");
    await seedVenueRow(db, "UIST");
    const id = await seedYearless(chi, { venueCheckedAt: NOW, venueCheck: { verdict: "unpublished", reason: "출처가 붙기 전 답" } });
    const { prompt, venueIds } = await buildVenuePrompt(db, await target(id));
    expect(venueIds).toEqual(["chi", "uist"]);
    const m = /<paper>\n([\s\S]*?)\n<\/paper>/.exec(prompt)!;
    const paper = JSON.parse(m[1]);
    expect(paper).toMatchObject({ arxivId: "2509.01234", arxivMonth: "2025-09", knownVenue: { id: "chi", shortName: "CHI", fullName: "CHI full", kind: "conference" } });
    expect(paper.previousCheck).toBeUndefined(); // 다른 갈래의 옛 답은 이 물음의 재료가 아니다
    expect(prompt).toContain("몇 년 회차·호에 실렸는지(실린 해)");
    expect(prompt).toContain("이 논문에는 unpublished를 답하지 마라");
    expect(prompt).toContain("DBLP의 학회·저널 항목(CoRR 항목이 아니라)·proceedings·OpenReview의 accept 표기·ACL Anthology·PMLR을 먼저");
  });
});

describe("되돌리기 — 출처는 지키고 해만 거둔다(지정 전 상태로)", () => {
  it("LLM이 해만 채운 지정의 취소 → 지정 전 원천(s2)·비고 · 해 없음 · overruled(다시 묻지 않고 사람 대기)", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const id = await seedYearless(chi);
    await applyVenueVerdict(db, await target(id), assigned({ kind: "existing", id: "chi" }), ok, NOW);
    expect(await unassignVenueByUser(db, id)).toEqual({ ok: true, removedEvent: false, removedVenue: null });
    const p = await row(id);
    expect([p.venueId, p.venueYear, p.venueNote, p.venueSource]).toEqual([chi, null, null, "s2"]);
    expect(p.venueCheck?.overruled).toBe(true);
    expect(venueLlmTurn("yearless", { ...p, venueId: p.venueId }, NOW)).toBe(false);
    expect((await loadInboxCounts(db)).venue).toBe(1); // 사람 대기(잡 켜짐)
  });

  it("LLM이 바로잡은 출처의 취소 → 물은 출처로 돌아가고 그 소식은 지운다", async () => {
    const chi = await seedVenueRow(db, "CHI");
    await seedVenueRow(db, "UIST");
    const id = await seedYearless(chi);
    await applyVenueVerdict(db, await target(id), assigned({ kind: "existing", id: "uist" }, { year: 2025 }), ok, NOW);
    expect((await unassignVenueByUser(db, id)).ok).toBe(true);
    expect(await row(id)).toMatchObject({ venueId: chi, venueYear: null, venueSource: "s2" });
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, id))).toEqual([]);
  });

  it("사람이 실린 해 카드에서 넣은 해의 되돌리기(restore) → 그 출처 · 해 없음 · 지정 전 원천 · 사람 지정이 만든 빈 출처는 지운다", async () => {
    const chi = await seedVenueRow(db, "CHI");
    const id = await seedYearless(chi);
    expect(await assignVenueByUserResult(db, { paperId: id, venueId: chi, year: 2026 })).toEqual({ venueId: chi, createdVenue: false });
    expect(await row(id)).toMatchObject({ venueYear: 2026, venueSource: "user" });
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, id))).toEqual([]); // 해만 — 소식 없음
    expect((await unassignVenueByUser(db, id, { restore: { venueId: chi, source: "s2", note: null } })).ok).toBe(true);
    expect(await row(id)).toMatchObject({ venueId: chi, venueYear: null, venueSource: "s2" });
    // 출처를 새로 만들어 바로잡았다가 되돌리면 — 그 출처는 빈 채로 지워진다
    const made = await assignVenueByUserResult(db, { paperId: id, create: { shortName: "CSCW" }, year: 2026 });
    expect(made?.createdVenue).toBe(true);
    const r = await unassignVenueByUser(db, id, { createdVenueId: made!.venueId, restore: { venueId: chi, source: "s2", note: null } });
    expect(r).toMatchObject({ ok: true, removedVenue: { shortName: "CSCW" } });
    expect(await row(id)).toMatchObject({ venueId: chi, venueSource: "s2" });
  });
});
