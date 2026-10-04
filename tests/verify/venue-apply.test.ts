// 출처 검증 인입(2026-10-04 인박스 스펙 §7 verify.venue) — 근거 URL 실측(주입 httpCheck — 실 네트워크 0) → applyVenue(원천 llm) ·
// 새 출처는 upsertVenue(약칭이 겹치면 기존으로 접힘) · 모든 답은 venue_check · 사람·수확 우선 가드 · 시도 기록.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { paperEvents, papers, venues } from "@/db/schema";
import { applyVenueVerdict, noteVenueAttempt, nonVenueReason } from "@/verify/venue/apply";
import type { VenueTarget } from "@/verify/venue/select";
import type { VenueVerdict } from "@/verify/venue/parse";
import { seedVenuePaper, seedVenueRow } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NOW = new Date("2026-10-04T00:00:00Z");
const OLD = new Date(Date.now() - 30 * 86_400_000); // 소식 게이트(논문 나이 7일+)를 넘는 논문
const ok = { httpCheck: async () => true };
const dead = { httpCheck: async () => false };
const target = (paperId: string): VenueTarget => ({ paperId, section: "unlinked", title: "P", venueText: "Proc. ICML", recheck: false });
const assigned = (venue: Extract<VenueVerdict, { verdict: "assigned" }>["venue"], over: Partial<Extract<VenueVerdict, { verdict: "assigned" }>> = {}): VenueVerdict =>
  ({ verdict: "assigned", venue, year: 2023, note: "oral", url: "https://icml.cc/p", reason: "accepted 목록", ...over });
const row = async (id: string) => (await db.select().from(papers).where(eq(papers.id, id)))[0];

describe("applyVenueVerdict — assigned", () => {
  it("기존 출처 · URL 열림 → 원천 llm으로 출처·연도·비고 · venue_check(답·사유·URL) · 확인 시각 · 시도 0 · venue_change 소식(원천 llm)", async () => {
    const icml = await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db, { createdAt: OLD, attempts: 2 });
    const r = await applyVenueVerdict(db, target(id), assigned({ kind: "existing", id: "icml" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", slug: id, cards: 1, venueLabel: "ICML 2023 oral", createdVenue: false, demoted: null });
    const p = await row(id);
    expect([p.venueId, p.venueYear, p.venueNote, p.venueSource]).toEqual([icml, 2023, "oral", "llm"]);
    expect(p.venueCheck).toEqual({ verdict: "assigned", reason: "accepted 목록", url: "https://icml.cc/p", venueText: "Proc. ICML" });
    expect(p.venueCheckedAt).toEqual(NOW);
    expect(p.venueVerifyAttempts).toBe(0);
    const [ev] = await db.select().from(paperEvents).where(eq(paperEvents.paperId, id));
    expect(ev.kind).toBe("venue_change");
    expect((ev.detail as { source: string }).source).toBe("llm");
  });

  it("근거 URL이 열리지 않으면 답이 아니라 재시도 — 시도 + 1·venueRetry(성공 착지 + retryLater · 아무 답도 남기지 않음) · 상한에 닿으면 못 정함(사유 '근거 URL 확인 실패: url' · URL 보존 · 시도 0)", async () => {
    await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db);
    for (let i = 1; i <= 2; i++) {
      const r = await applyVenueVerdict(db, target(id), assigned({ kind: "existing", id: "icml" }), dead, NOW);
      expect(r).toMatchObject({
        outcome: "venueRetry", cards: 0, retryLater: true, venueLabel: null, demoted: null,
        retry: `근거 URL 확인 실패: https://icml.cc/p(시도 ${i}/3) — 다음 회차에 다시`,
      });
      expect(await row(id)).toMatchObject({ venueId: null, venueCheck: null, venueCheckedAt: null, venueVerifyAttempts: i });
    }
    const r3 = await applyVenueVerdict(db, target(id), assigned({ kind: "existing", id: "icml" }), dead, NOW);
    expect(r3).toMatchObject({ outcome: "venueUnsure", venueLabel: null, demoted: "근거 URL 확인 실패: https://icml.cc/p" });
    const p = await row(id);
    expect(p.venueId).toBeNull();
    expect(p.venueCheck).toEqual({ verdict: "unsure", reason: "근거 URL 확인 실패: https://icml.cc/p", url: "https://icml.cc/p", venueText: "Proc. ICML" });
    expect([p.venueCheckedAt, p.venueVerifyAttempts]).toEqual([NOW, 0]);
  });

  it("새 출처 오접기·중복 방지(S3): 이름이 기존 출처의 약칭·정식 이름과 대소문자 무시로 같으면 그 출처로 · slug로 접힐 때 기존 행을 고치지 않는다", async () => {
    const [nips] = await db.insert(venues).values({ slug: "neurips", shortName: "NeurIPS", fullName: "Neural Information Processing Systems", kind: "conference" }).returning();
    const a = await seedVenuePaper(db);
    const r = await applyVenueVerdict(db, target(a), assigned({ kind: "new", shortName: "NIPS", name: "neural information processing systems", venueKind: "conference" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", createdVenue: false, venueLabel: "NeurIPS 2023 oral" });
    expect((await row(a)).venueId).toBe(nips.id);

    const [tmlr] = await db.insert(venues).values({ slug: "tmlr", shortName: "TMLR", fullName: "TMLR", kind: "other" }).returning();
    const b = await seedVenuePaper(db);
    // slug로 접힘(T.M.L.R → tmlr) — 자리표시 정식 이름(약칭과 같음)·종류 other여도 LLM 경로는 고치지 않는다(되돌리기로 복원되지 않는 변경)
    await applyVenueVerdict(db, target(b), assigned({ kind: "new", shortName: "T.M.L.R", name: "Transactions on ML Research", venueKind: "journal" }), ok, NOW);
    expect((await row(b)).venueId).toBe(tmlr.id);
    const [after] = await db.select().from(venues).where(eq(venues.id, tmlr.id));
    expect([after.fullName, after.kind]).toEqual(["TMLR", "other"]);
    expect(await db.select().from(venues)).toHaveLength(2);
  });

  it("답에 판정 때의 원문 출처 문자열(venueText)을 남긴다 — 원문이 바뀌면 다시 본다(S6)", async () => {
    const id = await seedVenuePaper(db, { venue: "  Proc. ICML 2023 " });
    await applyVenueVerdict(db, target(id), { verdict: "unsure", url: null, reason: "r" }, ok, NOW);
    expect((await row(id)).venueCheck).toEqual({ verdict: "unsure", reason: "r", venueText: "Proc. ICML 2023" });
  });

  it("새 출처 — 출처 행을 만들고 createdVenue를 남긴다 · 약칭이 기존과 겹치면 기존 행으로 접힌다(createdVenue 없음)", async () => {
    const a = await seedVenuePaper(db);
    const r = await applyVenueVerdict(db, target(a), assigned({ kind: "new", shortName: "TMLR", name: "Transactions on ML Research", venueKind: "journal" }, { year: null, note: null }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", venueLabel: "TMLR", createdVenue: true });
    const [tmlr] = await db.select().from(venues).where(eq(venues.slug, "tmlr"));
    expect(tmlr).toMatchObject({ shortName: "TMLR", fullName: "Transactions on ML Research", kind: "journal" });
    expect((await row(a)).venueCheck).toMatchObject({ verdict: "assigned", createdVenue: true });

    const b = await seedVenuePaper(db);
    const r2 = await applyVenueVerdict(db, target(b), assigned({ kind: "new", shortName: "T.M.L.R", name: "T.M.L.R journal", venueKind: "journal" }), ok, NOW);
    expect(r2).toMatchObject({ createdVenue: false, venueLabel: "TMLR 2023 oral" });
    expect((await row(b)).venueId).toBe(tmlr.id);
    expect(await db.select().from(venues)).toHaveLength(1);
  });

  it("쓸 수 없는 새 약칭(빈 slug·미게재 예약 키)은 못 정함으로 강등 — 출처 행을 만들지 않는다", async () => {
    for (const shortName of ["한국어만", "None"]) {
      const id = await seedVenuePaper(db);
      const r = await applyVenueVerdict(db, target(id), assigned({ kind: "new", shortName, name: shortName, venueKind: "other" }), ok, NOW);
      expect(r, shortName).toMatchObject({ outcome: "venueUnsure", demoted: "새 출처 약칭을 쓸 수 없다" });
    }
    expect(await db.select().from(venues)).toEqual([]);
  });

  it("출처가 아닌 곳을 새 출처로 내면(CoRR — DBLP의 arXiv 전용 표기 · arXiv · 이름만 저장소 · GitHub · Hugging Face Papers · 블로그) 게재처 없음 — 출처 행을 만들지도 붙이지도 않는다 · URL을 기다리지 않는다", async () => {
    const urls: string[] = [];
    const deadSpy = { httpCheck: async (u: string) => { urls.push(u); return false; } };
    const cases = [
      ["CoRR", "Computing Research Repository"], ["arXiv", "arXiv"], ["C.o.R.R", "C.o.R.R"], ["OR", "OpenReview.net"],
      ["GitHub", "GitHub"], ["HF Papers", "Hugging Face Papers"], ["OpenAI", "OpenAI Blog"],
    ];
    for (const [shortName, name] of cases) {
      const id = await seedVenuePaper(db, { attempts: 1 });
      const r = await applyVenueVerdict(db, target(id), assigned({ kind: "new", shortName, name, venueKind: "other" }), deadSpy, NOW);
      expect(r, shortName).toMatchObject({ outcome: "venueUnpublished", venueLabel: null, createdVenue: false, demoted: nonVenueReason(shortName) });
      const p = await row(id);
      expect(p, shortName).toMatchObject({ venueId: null, venueSource: null, venueVerifyAttempts: 0, venueCheckedAt: NOW });
      expect(p.venueCheck, shortName).toEqual({
        verdict: "unpublished", reason: `"${shortName}"는 출처가 아니다(저장소·색인·SNS) — accepted 목록`, url: "https://icml.cc/p", venueText: "Proc. ICML",
        unpublishedStreak: 1,
      });
    }
    expect(urls).toHaveLength(cases.length); // 실측은 트랜잭션 밖에서 먼저 돈다 — 그래도 실패가 재시도로 가지 않는다(시도 0)
    expect(await db.select().from(venues)).toEqual([]);
  });

  it("기존 목록에 있는 저장소 slug를 고르면(corr) 게재처 없음 — 그 출처를 붙이지 않는다", async () => {
    await seedVenueRow(db, "CoRR", "other");
    const id = await seedVenuePaper(db);
    const r = await applyVenueVerdict(db, target(id), assigned({ kind: "existing", id: "corr" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueUnpublished", venueLabel: null, demoted: '"CoRR"는 출처가 아니다(저장소·색인·SNS)' });
    expect(await row(id)).toMatchObject({ venueId: null, venueSource: null, venueCheck: { verdict: "unpublished" } });
    expect(await db.select().from(paperEvents)).toEqual([]);
  });

  it("연도 정합: 게재 연도가 논문 연도보다 2년 이상 이르면 못 정함 · 1년 이름·논문 연도 없음·게재 연도 없음은 그대로 지정", async () => {
    await seedVenueRow(db, "ICML");
    const early = await seedVenuePaper(db, { publicationDate: "2023-02-01" });
    expect(await applyVenueVerdict(db, target(early), assigned({ kind: "existing", id: "icml" }, { year: 2021 }), ok, NOW))
      .toMatchObject({ outcome: "venueUnsure", venueLabel: null, demoted: "게재 연도 2021가 논문 연도 2023보다 이르다" });
    expect(await row(early)).toMatchObject({
      venueId: null, venueCheck: { verdict: "unsure", reason: "게재 연도 2021가 논문 연도 2023보다 이르다 — accepted 목록" },
    });
    const oneYear = await seedVenuePaper(db, { publicationDate: "2023-02-01" });
    expect((await applyVenueVerdict(db, target(oneYear), assigned({ kind: "existing", id: "icml" }, { year: 2022 }), ok, NOW)).outcome).toBe("venueAssigned");
    const noPub = await seedVenuePaper(db, { publicationDate: null });
    expect((await applyVenueVerdict(db, target(noPub), assigned({ kind: "existing", id: "icml" }, { year: 2001 }), ok, NOW)).outcome).toBe("venueAssigned");
    const noYear = await seedVenuePaper(db, { publicationDate: "2023-02-01" });
    expect((await applyVenueVerdict(db, target(noYear), assigned({ kind: "existing", id: "icml" }, { year: null }), ok, NOW)).outcome).toBe("venueAssigned");
  });
});

describe("applyVenueVerdict — unpublished · unsure", () => {
  it("답만 남긴다(출처 없음) — 확인 시각·URL(있으면)·시도 0", async () => {
    const id = await seedVenuePaper(db, { venue: "arXiv", attempts: 1 });
    expect(await applyVenueVerdict(db, target(id), { verdict: "unpublished", url: null, reason: "프리프린트뿐" }, ok, NOW))
      .toMatchObject({ outcome: "venueUnpublished", cards: 1 });
    expect(await row(id)).toMatchObject({ venueId: null, venueCheckedAt: NOW, venueVerifyAttempts: 0, venueCheck: { verdict: "unpublished", reason: "프리프린트뿐" } });
    const id2 = await seedVenuePaper(db);
    await applyVenueVerdict(db, target(id2), { verdict: "unsure", url: "https://dblp.org/x", reason: "두 학회" }, ok, NOW);
    expect((await row(id2)).venueCheck).toEqual({ verdict: "unsure", reason: "두 학회", url: "https://dblp.org/x", venueText: "Proc. ICML" });
  });

  it("연속 '출처 없음' 횟수(unpublishedStreak): 첫 답 1 · 연속이면 +1 · 못 정함·지정이 끼면 싣지 않고 다음 출처 없음은 1부터 · 옛 기록(streak 없음)은 1로 읽어 2", async () => {
    const unp: VenueVerdict = { verdict: "unpublished", url: null, reason: "프리프린트뿐" };
    const streak = async (id: string) => (await row(id)).venueCheck?.unpublishedStreak;
    const id = await seedVenuePaper(db, { venue: "arXiv" });
    const t = { ...target(id), section: "unpublished" as const };
    await applyVenueVerdict(db, t, unp, ok, NOW);
    expect(await streak(id)).toBe(1);
    await applyVenueVerdict(db, t, unp, ok, NOW);
    expect(await streak(id)).toBe(2);
    await applyVenueVerdict(db, t, { verdict: "unsure", url: null, reason: "두 학회" }, ok, NOW);
    expect((await row(id)).venueCheck).toEqual({ verdict: "unsure", reason: "두 학회", venueText: "arXiv" }); // 끊긴다 — streak을 싣지 않는다
    await applyVenueVerdict(db, t, unp, ok, NOW);
    expect(await streak(id)).toBe(1);
    // 옛 기록(streak 없음 ∧ unpublished)은 1로 읽는다 → 다음 출처 없음이 2
    const old = await seedVenuePaper(db, { venue: "arXiv", checkedAt: NOW, check: { verdict: "unpublished", reason: "옛 답" } });
    await applyVenueVerdict(db, { ...target(old), section: "unpublished" }, unp, ok, NOW);
    expect(await streak(old)).toBe(2);
    // 출처가 아닌 곳을 고른 지정(게재처 없음으로 남는 답)도 같은 수를 센다
    const nv = await seedVenuePaper(db, { venue: "arXiv", checkedAt: NOW, check: { verdict: "unpublished", reason: "옛 답", unpublishedStreak: 1 } });
    await applyVenueVerdict(db, { ...target(nv), section: "unpublished" }, assigned({ kind: "new", shortName: "CoRR", name: "Computing Research Repository", venueKind: "other" }), ok, NOW);
    expect((await row(nv)).venueCheck).toMatchObject({ verdict: "unpublished", unpublishedStreak: 2 });
  });
});

describe("applyVenueVerdict — 사람·수확 우선 가드(던지지 않는 failed · 아무것도 쓰지 않음)", () => {
  it("그 사이 출처가 생겼다(사람 지정) · 사람이 LLM 지정을 되돌린 논문 · 논문이 사라짐", async () => {
    const icml = await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db);
    await db.update(papers).set({ venueId: icml, venueSource: "user" }).where(eq(papers.id, id));
    expect(await applyVenueVerdict(db, target(id), { verdict: "unsure", url: null, reason: "r" }, ok, NOW))
      .toMatchObject({ outcome: "failed", failReason: "그 사이 출처가 생겼다(사람·학회 수확 우선)" });
    expect((await row(id)).venueCheck).toBeNull();

    const o = await seedVenuePaper(db, { check: { verdict: "assigned", reason: "r", overruled: true } });
    expect((await applyVenueVerdict(db, target(o), assigned({ kind: "existing", id: "icml" }), ok, NOW)).outcome).toBe("failed");
    expect((await row(o)).venueId).toBeNull();

    expect((await applyVenueVerdict(db, target("00000000-0000-0000-0000-000000000000"), { verdict: "unsure", url: null, reason: "r" }, ok, NOW)).outcome).toBe("failed");
  });

  it("더 강한 원천이 출처 칸을 쥐고 있으면(applyVenue 거부) 트랜잭션째 되돌린다 — 새 출처 행도 남지 않는다", async () => {
    const id = await seedVenuePaper(db);
    await db.update(papers).set({ venueSource: "conferences" }).where(eq(papers.id, id)); // venue_id null인 채 원천만 남은 행(인위)
    const r = await applyVenueVerdict(db, target(id), assigned({ kind: "new", shortName: "TMLR", name: "TMLR", venueKind: "journal" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "failed", failReason: "더 강한 원천이 출처를 쥐고 있다(사람·학회 수확 우선)" });
    expect(await db.select().from(venues)).toEqual([]);
    expect((await row(id)).venueCheck).toBeNull();
  });
});

describe("noteVenueAttempt", () => {
  it("unparsed만 시도 + 1 — 호출 실패(failed)는 태우지 않는다 · 출처가 생긴 논문은 건드리지 않는다", async () => {
    const icml = await seedVenueRow(db, "ICML");
    const a = await seedVenuePaper(db, { attempts: 1 });
    const b = await seedVenuePaper(db);
    await db.update(papers).set({ venueId: icml, venueSource: "s2" }).where(eq(papers.id, b));
    await noteVenueAttempt(db, target(a), "failed", NOW);
    expect((await row(a)).venueVerifyAttempts).toBe(1);
    await noteVenueAttempt(db, target(a), "unparsed", NOW);
    await noteVenueAttempt(db, target(b), "unparsed", NOW);
    expect((await row(a)).venueVerifyAttempts).toBe(2);
    expect((await row(b)).venueVerifyAttempts).toBe(0);
  });

  it("상한: 미연결 후보는 시도 3 그대로(사람 대기) · 출처가 없는 논문은 '못 정함(답을 읽지 못함)' 답 + 시도 0 + 확인 시각(90일 재확인 고리에 남는다)", async () => {
    const u = await seedVenuePaper(db, { attempts: 2 });
    await noteVenueAttempt(db, target(u), "unparsed", NOW);
    expect(await row(u)).toMatchObject({ venueVerifyAttempts: 3, venueCheck: null, venueCheckedAt: null });
    const a = await seedVenuePaper(db, { venue: "arXiv", attempts: 2 });
    await noteVenueAttempt(db, { ...target(a), section: "unpublished" }, "unparsed", NOW);
    expect(await row(a)).toMatchObject({
      venueVerifyAttempts: 0, venueCheckedAt: NOW, venueCheck: { verdict: "unsure", reason: "답을 읽지 못함", venueText: "arXiv" },
    });
  });
});
