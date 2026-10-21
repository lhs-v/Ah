/**
 * 수집기 — 내 기록 2종(홈 스포트라이트 스펙 §3 mine 2행) + 수집기 목록 전수 핀.
 * 내 기록은 사람이 남긴 것이지만 actor "system"이다 — filters의 actor=user 제거는 "이력 행의 사람 변경"(이미 아는 일) 몫이다.
 * 두 종류는 감쇠·만료가 없다(R4) — occurredAt은 실제 시각(담은 날·밑줄 친 시각)이고, 카드를 닫는 것은 수집기가 더 내지
 * 않는 것뿐이라 조건이 풀린 대상(연 논문·지운 메모)은 내지 않는다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { highlights, paperCaptures, papers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { DAY_MS, buildCollectCtx } from "@/spotlight/collectors/ctx";
import { MINE_COLLECTORS } from "@/spotlight/collectors/mine";
import { COLLECTORS } from "@/spotlight/collectors";
import { filterDrafts } from "@/spotlight/filters";
import { FAMILIES, KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import { bumpVisit } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of MINE_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);

describe("why_note — '왜 보나' 메모 ∧ 아직 안 연 논문", () => {
  it("메모 있는 안 연 논문만 · 열었거나 메모가 비었으면 빠진다 · occurredAt = 담은 날 · filters가 빼지 않는다", async () => {
    const db = await createTestDb();
    const addedAt = new Date(NOW.getTime() - 3 * DAY_MS);
    const [p] = await db.insert(papers).values({ title: "Why Paper", whyNote: "  조건부 계산 비교용  ", createdAt: addedAt }).returning();
    const [opened] = await db.insert(papers).values({ title: "Opened", whyNote: "열어 봄" }).returning();
    await db.insert(papers).values([{ title: "Blank", whyNote: "   " }, { title: "Newline", whyNote: "\n\t" }, { title: "None" }]);
    await bumpVisit(db, "paper", opened.id, NOW);
    const ds = only(await collect(db), "why_note");
    expect(ds).toEqual([expect.objectContaining({
      key: `why_note:${p.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`,
      payload: { title: "Why Paper", note: "조건부 계산 비교용", addedAt: addedAt.toISOString() },
      occurredAt: addedAt, magnitudeRaw: 1, verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    })]);
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("논문을 열면 다음 회차부터 내지 않는다(감쇠가 없어 카드를 닫는 길은 이것뿐)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Why Paper", whyNote: "비교용" }).returning();
    expect(only(await collect(db), "why_note")).toHaveLength(1);
    await bumpVisit(db, "paper", p.id, NOW);
    expect(only(await collect(db), "why_note")).toEqual([]);
  });

  it("대화 포착 논문은 메모 카드를 내지 않는다(포착 카드가 이유를 들고 있다) · 포착을 되돌리면 메모 카드로 돌아온다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Captured", whyNote: "대화에서 온 이유" }).returning();
    const [c] = await db.insert(paperCaptures).values({ paperId: p.id, refRaw: "2501.00001", resolvedBy: "arxiv", why: "대화에서 온 이유" }).returning();
    expect(only(await collect(db), "why_note")).toEqual([]);
    await db.update(paperCaptures).set({ undoneAt: NOW }).where(eq(paperCaptures.id, c.id));
    expect(only(await collect(db), "why_note")).toHaveLength(1);
  });
});

describe("highlight — 하이라이트 회수", () => {
  it("하이라이트 한 줄 = 카드 한 장(키 = highlight:<하이라이트 id>) · 대상은 그 논문 · at = 밑줄 친 시각", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "HL Paper" }).returning();
    const at = new Date(NOW.getTime() - 400 * DAY_MS); // 감쇠가 없어 해를 넘긴 것도 낸다
    const [h] = await db.insert(highlights).values({
      paperId: p.id, page: 3, position: { page: 3, rects: [], anchorText: "x" }, selectedText: " attention is a soft lookup ", createdAt: at,
    }).returning();
    await db.insert(highlights).values({ paperId: p.id, page: 4, position: { page: 4, rects: [], anchorText: "y" }, selectedText: "  \n " });
    await bumpVisit(db, "paper", p.id, NOW); // 연 논문이어도 하이라이트 회수는 그대로
    const ds = only(await collect(db), "highlight");
    expect(ds).toEqual([expect.objectContaining({
      key: `highlight:${h.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`,
      payload: { title: "HL Paper", quote: "attention is a soft lookup", at: at.toISOString() },
      occurredAt: at, magnitudeRaw: 1, verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    })]);
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("하이라이트를 지우면 내지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "HL Paper" }).returning();
    const [h] = await db.insert(highlights).values({ paperId: p.id, page: 1, position: {}, selectedText: "q" }).returning();
    expect(only(await collect(db), "highlight")).toHaveLength(1);
    await db.delete(highlights).where(eq(highlights.id, h.id));
    expect(only(await collect(db), "highlight")).toEqual([]);
  });
});

describe("COLLECTORS 전수", () => {
  it("26종이 정확히 한 번씩 · 수집기 이름이 겹치지 않는다 · 갈래 순서(서재가 바뀜 → 바깥 변화 → 서재 안 발견 → 내 기록 → 읽을 거리)", () => {
    const kinds = COLLECTORS.flatMap((c) => c.kinds);
    expect([...kinds].sort()).toEqual([...KIND_IDS].sort());
    expect(kinds).toHaveLength(26);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(new Set(COLLECTORS.map((c) => c.name)).size).toBe(COLLECTORS.length);
    const fams = COLLECTORS.map((c) => FAMILIES.indexOf(KIND_META[c.kinds[0]].family));
    expect(fams).toEqual([...fams].sort((a, b) => a - b));
    expect(new Set(fams).size).toBe(FAMILIES.length); // 다섯 갈래 모두 수집기가 있다
    for (const c of COLLECTORS) {
      const own = new Set(c.kinds.map((k) => KIND_META[k].family));
      expect(own.size, c.name).toBe(1); // 한 수집기는 한 갈래 안에서만 — 순서 규칙이 수집기 단위로 선다
    }
  });

  it("수집기 20개(R13 — 종류 또는 한 질의를 나누는 종류 묶음 단위 · 읽을 거리 8종은 수집기 다섯 — 노트 절 넷은 paper_notes 한 질의를 나눈다)", () => {
    expect(COLLECTORS.map((c) => c.name)).toEqual([
      "concept_ledger", "concept_new", "definition_change", "author_corrected", "institution_change", "citation_verified",
      "paper_events", "author_profile",
      "unopened_hub", "author_move", "anchor_bridge", "weekly_pick", // 이번 주 추천 = 발견의 끝(2026-10-21 — 옛 gap 은퇴)
      "why_note", "highlight", "captured_from_chat", // 대화 포착 = 내 기록의 끝(2026-10-19 사용자 결정)
      "paper_claim", "note_sections", "paper_reception", "author_intro", "concept_definition",
    ]);
  });
});
