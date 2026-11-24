/**
 * "사람에게 물을 만한 저자인가" 잣대 한 벌(src/authors/worth-asking.ts — 2026-11-24) — PGlite.
 *   팀 보고서(저자 TEAM_REPORT_MIN_AUTHORS명 이상인 논문)는 세지 않는다 · 문턱 = AUTHOR_ENTITY_MIN_PAPERS(3 — 둘째 3을 두지 않는다) ·
 *   같은 사람 후보는 두 저자를 합쳐서. 인박스 사람 차례 술어 셋(신원·지금 소속·같은 사람)만 이 잣대를 쓰고, 그 반쪽(*_NOT_ASKED)이 /status 한 줄의 수다.
 *   검증기 선별은 그대로(팀 보고서로 3편을 채운 저자도 기계는 본다).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { count, or } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { AUTHOR_ENTITY_MIN_PAPERS, authorIdentityRevisions, authorMergeCandidates, authors, paperAuthors, papers } from "@/db/schema";
import { NOT_WORTH_ASKING_AUTHOR, TEAM_REPORT_MIN_AUTHORS, WORTH_ASKING_AUTHOR, WORTH_ASKING_MIN_PAPERS, notAskedLine } from "@/authors/worth-asking";
import { AMBIGUOUS_AWAITING_USER, AMBIGUOUS_NOT_ASKED } from "@/verify/author/identity-guards";
import { AFFILIATION_AWAITING_USER, AFFILIATION_NOT_ASKED } from "@/verify/author/affiliation-review";
import { PAIR_AWAITING_USER, PAIR_NOT_ASKED } from "@/authors/pair-awaiting";
import { loadInboxCounts } from "@/inbox/counts";
import { loadAuthorDeck } from "@/inbox/load-author";
import { selectAuthorTargets } from "@/verify/author/select";
import { snapshotOf } from "../verify/author-fixture";
import { STREAM_META } from "@/inbox/streams";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const checked = new Date("2026-09-01T00:00:00Z");
let n = 0;

/** 저자 한 명(판정·마커는 over로). */
async function author(slug: string, over: Partial<typeof authors.$inferInsert> = {}): Promise<string> {
  const [a] = await db.insert(authors).values({ name: slug, slug, s2AuthorId: `s2-${slug}`, ...over }).returning({ id: authors.id });
  return a.id;
}
/** 논문 한 편 — members는 그 자리(0부터)에 적힌 저자들. 나머지 자리는 이름 없는 채움 저자로(팀 보고서를 만들 때). */
async function paper(members: string[], size = members.length): Promise<void> {
  const [p] = await db.insert(papers).values({ title: `p${++n}`, status: "ready" }).returning({ id: papers.id });
  const ids = [...members];
  for (let i = members.length; i < size; i++) ids.push(await author(`filler-${n}-${i}`));
  await db.insert(paperAuthors).values(ids.map((authorId, position) => ({ paperId: p.id, authorId, position })));
}
const awaitingCheck = { affiliationCheck: { state: "awaiting", reason: "r", proposed: null, previous: "X", retracted: [], at: "2026-11-16T00:00:00.000Z" } };
const countOf = async (where: ReturnType<typeof or>) => Number((await db.select({ n: count() }).from(authors).where(where))[0].n);
const pairCountOf = async (where: ReturnType<typeof or>) => Number((await db.select({ n: count() }).from(authorMergeCandidates).where(where))[0].n);

describe("잣대 상수", () => {
  it("문턱은 저자 엔티티 편입 문턱과 같은 값(둘째 3이 아니다) · 팀 보고서 = 저자 30명 이상", () => {
    expect(WORTH_ASKING_MIN_PAPERS).toBe(AUTHOR_ENTITY_MIN_PAPERS);
    expect(TEAM_REPORT_MIN_AUTHORS).toBe(30);
  });
});

describe("사람 차례 술어 셋 — 팀 보고서를 뺀 서재 논문 3편 이상만 묻는다", () => {
  it("🔴 신원 모호: 팀 보고서 셋으로 3편 = 묻지 않음 · 작은 논문 셋 = 묻는다 · 작은 둘 + 팀 하나 = 묻지 않음 · 문턱 바로 아래(29명)는 팀 보고서가 아니다", async () => {
    const amb = { identityVerdict: "ambiguous" as const, identityCheckedAt: checked };
    const team = await author("team-only", amb);
    const small = await author("small-three", amb);
    const mixed = await author("two-plus-team", amb);
    const edge = await author("twenty-nine", amb);
    for (let i = 0; i < 3; i++) await paper([team], TEAM_REPORT_MIN_AUTHORS);
    for (let i = 0; i < 3; i++) await paper([small]);
    await paper([mixed]); await paper([mixed]); await paper([mixed], TEAM_REPORT_MIN_AUTHORS + 10);
    for (let i = 0; i < 3; i++) await paper([edge], TEAM_REPORT_MIN_AUTHORS - 1);

    const askedIds = (await db.select({ id: authors.id }).from(authors).where(AMBIGUOUS_AWAITING_USER)).map((r) => r.id).sort();
    expect(askedIds).toEqual([small, edge].sort());
    expect(await countOf(AMBIGUOUS_NOT_ASKED)).toBe(2); // team-only · two-plus-team
    // 두 반쪽은 저자 행을 빠짐없이 가른다(채움 저자 포함 — 모든 행이 둘 중 하나)
    const all = Number((await db.select({ n: count() }).from(authors))[0].n);
    expect(await countOf(WORTH_ASKING_AUTHOR) + await countOf(NOT_WORTH_ASKING_AUTHOR)).toBe(all);
  });

  it("🔴 기계 선별(최초 버킷)은 잣대를 보지 않는다 — 팀 보고서 셋뿐인 저자도 검증 대상", async () => {
    const id = await author("team-reader", { profileSnapshot: snapshotOf() });
    for (let i = 0; i < 3; i++) await paper([id], TEAM_REPORT_MIN_AUTHORS);
    expect((await selectAuthorTargets(db, 50)).verify.map((t) => [t.slug, t.mode])).toContainEqual(["team-reader", "initial"]);
  });

  it("🔴 지금 소속: 같은 잣대 — 팀 보고서뿐인 저자는 묻지 않고 반쪽에 센다(신원 술어와는 여전히 겹치지 않는다)", async () => {
    const ok = { identityVerdict: "confirmed" as const, identityCheckedAt: checked };
    const asked = await author("aff-asked", ok);
    const notAsked = await author("aff-team", ok);
    for (let i = 0; i < 3; i++) await paper([asked]);
    for (let i = 0; i < 4; i++) await paper([notAsked], TEAM_REPORT_MIN_AUTHORS);
    await db.insert(authorIdentityRevisions).values([
      { authorId: asked, action: "profile_set", actor: "llm", evidence: awaitingCheck },
      { authorId: notAsked, action: "profile_set", actor: "llm", evidence: awaitingCheck },
    ]);
    expect((await db.select({ id: authors.id }).from(authors).where(AFFILIATION_AWAITING_USER)).map((r) => r.id)).toEqual([asked]);
    expect(await countOf(AFFILIATION_NOT_ASKED)).toBe(1);
    expect(await countOf(AMBIGUOUS_NOT_ASKED)).toBe(0);
  });

  it("🔴 같은 사람 후보: 두 저자를 합쳐서 — 1 + 2 = 3은 묻는다 · 1 + 1은 묻지 않는다 · 팀 보고서는 어느 쪽도 세지 않는다", async () => {
    const a1 = await author("ann-one"), a2 = await author("a-one");
    const b1 = await author("bob-two"), b2 = await author("b-two");
    const c1 = await author("cid-team"), c2 = await author("c-team");
    await paper([a1]); await paper([a2]); await paper([a2]);
    await paper([b1]); await paper([b2]);
    await paper([c1]); await paper([c2], TEAM_REPORT_MIN_AUTHORS); await paper([c2], TEAM_REPORT_MIN_AUTHORS);
    await db.insert(authorMergeCandidates).values([
      { canonicalId: a1, absorbedId: a2, evidence: {} },
      { canonicalId: b1, absorbedId: b2, evidence: {} },
      { canonicalId: c1, absorbedId: c2, evidence: {} },
    ]);
    const asked = await db.select({ c: authorMergeCandidates.canonicalId }).from(authorMergeCandidates).where(PAIR_AWAITING_USER);
    expect(asked.map((r) => r.c)).toEqual([a1]);
    expect(await pairCountOf(PAIR_NOT_ASKED)).toBe(2);
  });

  it("🔴 인박스 수 = 카드 수 — 셋 다 잣대를 지난 것만(counts.ts와 load-author.ts가 같은 술어)", async () => {
    const amb = await author("amb", { identityVerdict: "ambiguous", identityCheckedAt: checked });
    const ambTeam = await author("amb-team", { identityVerdict: "ambiguous", identityCheckedAt: checked });
    for (let i = 0; i < 3; i++) await paper([amb]);
    for (let i = 0; i < 3; i++) await paper([ambTeam], TEAM_REPORT_MIN_AUTHORS);
    const counts = await loadInboxCounts(db);
    const deck = await loadAuthorDeck(db);
    expect(counts.author).toBe(1);
    expect(deck.map((d) => (d.kind === "pair" ? d.canonical.slug : d.slug))).toEqual(["amb"]);
  });
});

describe("인박스 저자 흐름의 빈 줄 — 잣대와 같은 숫자(streams.ts는 import 0이라 글자로 적는다)", () => {
  it("emptyNote가 팀 보고서 문턱·서재 편수 문턱을 상수와 같게 말한다", () => {
    expect(STREAM_META.author.emptyNote).toContain(`저자 ${TEAM_REPORT_MIN_AUTHORS}명 이상인 논문(팀 보고서)을 빼고 서재 논문이 ${WORTH_ASKING_MIN_PAPERS}편 이상인 저자만`);
  });
});

describe("notAskedLine — /status 한 줄(용어집 §17.1)", () => {
  it("종류마다 수 · 문턱은 상수에서 · 다 0이면 줄 없음", () => {
    expect(notAskedLine({ identity: 85, affiliation: 21, pair: 122 })).toBe(
      "사람에게 묻지 않고 둔 것 — 저자 30명 이상인 논문(팀 보고서)을 빼면 서재 논문이 3편이 안 되는 저자(두 저자는 합쳐서): 신원 확인 85명 · 지금 소속 확인 21명 · 같은 사람인지 확인 122건",
    );
    expect(notAskedLine({ identity: 0, affiliation: 0, pair: 0 })).toBeNull();
    expect(notAskedLine({ identity: 0, affiliation: 0, pair: 1 })).toContain("같은 사람인지 확인 1건");
  });
});
