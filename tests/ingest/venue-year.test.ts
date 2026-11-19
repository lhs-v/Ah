/**
 * 실린 해(2026-11-19) — ① DBLP 키 → 실린 해 규칙(dblpVenueYear — 실키: LoRA·ReAct·CHI·GAN·CHI 2026 · 글자 꼬리 · CoRR · 저널 키 · 다른
 * 학회의 키 · 그럴듯하지 않은 해) ② applyS2Venue 한 관문(DBLP 해를 쓴다 · 다른 출처의 키는 해 없이) ③ applyVenue 게이트 — 기계 원천의 해 모름은
 * 같은 출처면 지킨다 · 다른 출처면 비운다 · 사람은 준 그대로 · 해만 채운 쓰기는 소식 없음(실제 변화는 소식) ④ 백필 셈(fillVenueYears — 쓰기 0 ·
 * 갈래 · held는 S2를 부르지 않는다 · apply는 fill 갈래만 쓴다).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { paperEvents, papers, venues } from "@/db/schema";
import {
  applyS2Venue, applyVenue, assignVenueByUser, dblpVenueYear, DBLP_STREAM_SLUG, DBLP_YEAR_EARLY_MONTHS, DBLP_YEAR_LATE_MONTHS, isYearOnlyFill,
  upsertVenue,
} from "@/ingest/venues";
import { toPaperMeta, type PaperMeta, type S2PublicationVenue } from "@/ingest/semantic-scholar";
import { fillVenueYears } from "@/ingest/venue-year-fill";

const OLD = new Date(Date.now() - 30 * 86_400_000); // 소식 게이트(논문 나이 7일+)를 넘는 논문
const arx = (arxivId: string) => ({ arxivId, publicationDate: null });

describe("dblpVenueYear — DBLP 키 → 실린 해(규칙 한 벌)", () => {
  it("실키: 학회 키 끝 두 자리 = 실린 해(arXiv 다음 해 · 같은 해) · NeurIPS는 conf/nips", () => {
    expect(dblpVenueYear("conf/iclr/HuSWALWWC22", { slug: "iclr" }, arx("2106.09685"))).toEqual({ year: 2022, why: null }); // LoRA
    expect(dblpVenueYear("conf/iclr/YaoZYDSN023", { slug: "iclr" }, arx("2210.03629"))).toEqual({ year: 2023, why: null }); // ReAct(…0 + 23)
    expect(dblpVenueYear("conf/chi/0001DCPZYPS22", { slug: "chi" }, arx("2201.04812"))).toEqual({ year: 2022, why: null });
    expect(dblpVenueYear("conf/nips/GoodfellowPMXWOCB14", { slug: "neurips" }, arx("1406.2661"))).toEqual({ year: 2014, why: null }); // GAN
    expect(dblpVenueYear("conf/chi/JainPVWC26", { slug: "chi" }, arx("2509.01234"))).toEqual({ year: 2026, why: null }); // arXiv 2509 → CHI 2026
    expect(DBLP_STREAM_SLUG.nips).toBe("neurips");
  });
  it("꼬리 끝 글자 하나(같은 저자·해의 구별)는 떼고 읽는다 · 키 앞뒤 공백은 무시", () => {
    expect(dblpVenueYear("conf/icml/ChenK0H20a", { slug: "icml" }, arx("2002.05709"))).toEqual({ year: 2020, why: null });
    expect(dblpVenueYear("  conf/cvpr/HeZRS16b ", { slug: "cvpr" }, arx("1512.03385"))).toEqual({ year: 2016, why: null });
  });
  it("CoRR 키는 해를 말하지 않는다(Adam journals/corr/KingmaB14 = ICLR 2015 — 키에 학회가 없다) · 키 없음", () => {
    expect(dblpVenueYear("journals/corr/abs-2101-06283", { slug: "iclr" }, arx("2101.06283"))).toEqual({ year: null, why: "corr" });
    expect(dblpVenueYear("journals/corr/KingmaB14", { slug: "iclr" }, arx("1412.6980"))).toEqual({ year: null, why: "corr" });
    expect(dblpVenueYear(null, { slug: "iclr" }, arx("1412.6980"))).toEqual({ year: null, why: "none" });
    expect(dblpVenueYear("", { slug: "iclr" }, arx("1412.6980"))).toEqual({ year: null, why: "none" });
  });
  it("저널 키 — 마디가 이어진 출처면 해를 준다(JMLR은 표의 별칭) · 학회·저널 밖 키·해 없는 꼬리는 other", () => {
    // journals/jmlr/…14 — 2012-07 arXiv → JMLR 2014(첫 달 2014-01 ≤ 2012-07 + 24달)
    expect(dblpVenueYear("journals/jmlr/SrivastavaHKSS14", { slug: "journalofmachinelearningresearch" }, arx("1207.0580")))
      .toEqual({ year: 2014, why: null });
    expect(DBLP_STREAM_SLUG.jmlr).toBe("journalofmachinelearningresearch");
    expect(dblpVenueYear("journals/jmlr/SrivastavaHKSS14", { slug: "jmlr" }, arx("1207.0580"))).toEqual({ year: 2014, why: null }); // 마디 = slug도 된다
    expect(dblpVenueYear("journals/tmlr/ChenZ24", { slug: "tmlr" }, arx("2309.00001"))).toEqual({ year: 2024, why: null });
    expect(dblpVenueYear("books/sp/Smith20", { slug: "icml" }, arx("2001.00001"))).toEqual({ year: null, why: "other" });
    expect(dblpVenueYear("conf/icml/Smith", { slug: "icml" }, arx("2001.00001"))).toEqual({ year: null, why: "other" });
  });
  it("다른 학회·저널의 키는 해를 주지 않는다(journals/pami/… 가 CVPR 출처에) · 이름이 비슷해도 표에 없으면 mismatch", () => {
    expect(dblpVenueYear("journals/pami/HeZRS20", { slug: "cvpr" }, arx("1512.03385"))).toEqual({ year: null, why: "mismatch" });
    expect(dblpVenueYear("conf/nips/X22", { slug: "icml" }, arx("2201.00001"))).toEqual({ year: null, why: "mismatch" });
    expect(dblpVenueYear("conf/iclr/X22", { slug: "memagentsiclr" }, arx("2201.00001"))).toEqual({ year: null, why: "mismatch" }); // 워크숍 출처에 본회의 키
  });
  it("그럴듯한 범위: 해의 마지막 달 ≥ arXiv 달 − 6 · 해의 첫 달 ≤ arXiv 달 + 24 — 경계 안팎 · 기준 날짜가 없으면 implausible", () => {
    expect([DBLP_YEAR_EARLY_MONTHS, DBLP_YEAR_LATE_MONTHS]).toEqual([6, 24]);
    // 이른 쪽: 2021-06 arXiv → 2020(마지막 달 2020-12 = 기준 − 6) 들고, 2019는 아니다 · 2021-12 arXiv → 2020은 아니다(카메라 레디 반년을 넘김)
    expect(dblpVenueYear("conf/icml/A20", { slug: "icml" }, arx("2106.00001")).year).toBe(2020);
    expect(dblpVenueYear("conf/icml/A19", { slug: "icml" }, arx("2106.00001"))).toEqual({ year: null, why: "implausible" });
    expect(dblpVenueYear("conf/icml/A20", { slug: "icml" }, arx("2112.00001"))).toEqual({ year: null, why: "implausible" });
    // 늦은 쪽: 2021-06 → 2023(첫 달 2023-01 ≤ 2023-06) 들고 2024는 아니다 · 2014-12 → 2016 들고 2017은 아니다
    expect(dblpVenueYear("conf/icml/A23", { slug: "icml" }, arx("2106.00001")).year).toBe(2023);
    expect(dblpVenueYear("conf/icml/A24", { slug: "icml" }, arx("2106.00001"))).toEqual({ year: null, why: "implausible" });
    expect(dblpVenueYear("conf/iclr/KingmaB16", { slug: "iclr" }, arx("1412.6980")).year).toBe(2016);
    expect(dblpVenueYear("conf/iclr/KingmaB17", { slug: "iclr" }, arx("1412.6980"))).toEqual({ year: null, why: "implausible" });
    // 세기 — 기준 해에 가까운 쪽(99 → 1999 → 2014 기준에서 범위 밖)
    expect(dblpVenueYear("conf/icml/A99", { slug: "icml" }, arx("1406.00001"))).toEqual({ year: null, why: "implausible" });
    // arXiv id가 없으면 발표일(해·달) · 해만이면 그해 6월 · 둘 다 없으면 implausible
    expect(dblpVenueYear("conf/icml/A21", { slug: "icml" }, { arxivId: null, publicationDate: "2021-07-18" }).year).toBe(2021);
    expect(dblpVenueYear("conf/icml/A21", { slug: "icml" }, { arxivId: null, publicationDate: "2021" }).year).toBe(2021);
    expect(dblpVenueYear("conf/icml/A21", { slug: "icml" }, { arxivId: null, publicationDate: null })).toEqual({ year: null, why: "implausible" });
  });
  it("toPaperMeta가 externalIds.DBLP를 싣는다(없으면 null)", () => {
    const raw = { paperId: "p", title: "T", externalIds: { ArXiv: "2106.09685", DBLP: "conf/iclr/HuSWALWWC22" } };
    expect(toPaperMeta(raw)!.dblpKey).toBe("conf/iclr/HuSWALWWC22");
    expect(toPaperMeta({ paperId: "p", title: "T", externalIds: {} })!.dblpKey).toBeNull();
  });
});

const ICLR: S2PublicationVenue = { id: "s2-iclr", name: "International Conference on Learning Representations", type: "conference", alternateNames: ["ICLR"], url: null };
const CVPR: S2PublicationVenue = { id: "s2-cvpr", name: "Computer Vision and Pattern Recognition", type: "conference", alternateNames: ["CVPR"], url: null };

async function paper(db: TestDb, over: Partial<typeof papers.$inferInsert> = {}): Promise<string> {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready", createdAt: OLD, ...over }).returning({ id: papers.id });
  return p.id;
}
const row = async (db: TestDb, id: string) => (await db.select().from(papers).where(eq(papers.id, id)))[0];
const events = async (db: TestDb, id: string) => db.select().from(paperEvents).where(eq(paperEvents.paperId, id));

describe("applyS2Venue — 실린 해는 DBLP 키에서만(한 관문)", () => {
  it("같은 출처의 학회 키 → 해를 쓴다 · CoRR·다른 학회 키 → 해 없이(적힌 해는 지킨다)", async () => {
    const db = await createTestDb();
    const lora = await paper(db, { arxivId: "2106.09685" });
    expect(await applyS2Venue(db, lora, { publicationVenue: ICLR, dblpKey: "conf/iclr/HuSWALWWC22", arxivId: "2106.09685", publicationDate: null })).toBe(true);
    expect(await row(db, lora)).toMatchObject({ venueYear: 2022, venueSource: "s2" });
    // 다음 재수확이 CoRR 키로 오면 해 모름 — 같은 출처라 2022를 지킨다
    await applyS2Venue(db, lora, { publicationVenue: ICLR, dblpKey: "journals/corr/abs-2106-09685", arxivId: "2106.09685", publicationDate: null });
    expect((await row(db, lora)).venueYear).toBe(2022);

    const resnet = await paper(db, { arxivId: "1512.03385" });
    await applyS2Venue(db, resnet, { publicationVenue: CVPR, dblpKey: "journals/pami/HeZRS20", arxivId: "1512.03385", publicationDate: null });
    expect(await row(db, resnet)).toMatchObject({ venueYear: null, venueSource: "s2" }); // 키가 다른 학회(PAMI) — 해 없음
  });
});

describe("applyVenue — 실린 해 게이트(기계: 같은 출처면 지킴 · 다른 출처면 비움 · 사람: 준 그대로)", () => {
  it("기계 원천(s2·llm·conferences)의 해 모름은 같은 출처에서 해를 지킨다 · 다른 출처로 바뀌면 비운다", async () => {
    const db = await createTestDb();
    const iclr = await upsertVenue(db, { slug: "iclr", shortName: "ICLR", fullName: "ICLR", kind: "conference" });
    const icml = await upsertVenue(db, { slug: "icml", shortName: "ICML", fullName: "ICML", kind: "conference" });
    const id = await paper(db);
    await applyVenue(db, id, { venueId: iclr, source: "s2", year: 2022 });
    await applyVenue(db, id, { venueId: iclr, source: "s2" }); // 해 모름 — 지킨다
    expect((await row(db, id)).venueYear).toBe(2022);
    await applyVenue(db, id, { venueId: iclr, source: "llm", year: null }); // llm도 같다
    expect(await row(db, id)).toMatchObject({ venueYear: 2022, venueSource: "llm" });
    await applyVenue(db, id, { venueId: iclr, source: "conferences", year: 2023, note: "poster" }); // 아는 해는 그대로 쓴다
    expect((await row(db, id)).venueYear).toBe(2023);
    const other = await paper(db);
    await applyVenue(db, other, { venueId: iclr, source: "s2", year: 2021 });
    await applyVenue(db, other, { venueId: icml, source: "s2" }); // 다른 출처 — 그 해는 ICML의 해가 아니다
    expect(await row(db, other)).toMatchObject({ venueId: icml, venueYear: null });
  });

  it("사람(user)은 준 그대로 — 빈칸이면 해 없이(적힌 해를 지우는 것도 사람의 결정)", async () => {
    const db = await createTestDb();
    const iclr = await upsertVenue(db, { slug: "iclr", shortName: "ICLR", fullName: "ICLR", kind: "conference" });
    const id = await paper(db);
    await applyVenue(db, id, { venueId: iclr, source: "s2", year: 2022 });
    expect(await assignVenueByUser(db, { paperId: id, venueId: iclr })).toBe(true);
    expect(await row(db, id)).toMatchObject({ venueYear: null, venueSource: "user" });
    await assignVenueByUser(db, { paperId: id, venueId: iclr, year: 2024 });
    expect((await row(db, id)).venueYear).toBe(2024);
  });

  it("해만 채운 쓰기(같은 출처 · 같은 비고 · 해 null → 값)는 venue_change 소식을 내지 않는다 — 해가 바뀜·비고가 붙음·출처가 바뀜은 낸다", async () => {
    const db = await createTestDb();
    const iclr = await upsertVenue(db, { slug: "iclr", shortName: "ICLR", fullName: "ICLR", kind: "conference" });
    const icml = await upsertVenue(db, { slug: "icml", shortName: "ICML", fullName: "ICML", kind: "conference" });
    const id = await paper(db);
    await applyVenue(db, id, { venueId: iclr, source: "s2" });
    expect(await events(db, id)).toHaveLength(1); // 첫 연결 = 게재 확인
    await applyVenue(db, id, { venueId: iclr, source: "s2", year: 2022 }); // 해만 — 소식 없음(백필이 소식판을 덮지 않는다)
    expect(await events(db, id)).toHaveLength(1);
    await assignVenueByUser(db, { paperId: id, venueId: iclr, year: 2022 }); // 사람이 같은 값 — 변화 없음
    expect(await events(db, id)).toHaveLength(1);
    await applyVenue(db, id, { venueId: iclr, source: "user", year: 2023 }); // 해가 바뀜 — 실제 변화
    const evs = await events(db, id);
    expect(evs).toHaveLength(2);
    expect(evs.map((e) => e.title)).toContain("P — ICLR 2023 게재 확인");
    const id2 = await paper(db);
    await applyVenue(db, id2, { venueId: iclr, source: "s2" });
    await applyVenue(db, id2, { venueId: iclr, source: "llm", year: 2022, note: "oral" }); // 해 + 비고 — 비고 변화는 소식(수상 라벨은 note 변화로)
    expect(await events(db, id2)).toHaveLength(2);
    await applyVenue(db, id2, { venueId: icml, source: "llm", year: 2022 }); // 출처가 바뀜
    expect(await events(db, id2)).toHaveLength(3);
  });

  it("isYearOnlyFill — 같은 출처 · 같은 비고 · 해가 비었다가 생겼을 때만", () => {
    const b = { venueId: "v", venueYear: null, venueNote: null };
    expect(isYearOnlyFill(b, { venueId: "v", venueYear: 2022, venueNote: null })).toBe(true);
    expect(isYearOnlyFill(b, { venueId: "w", venueYear: 2022, venueNote: null })).toBe(false);
    expect(isYearOnlyFill(b, { venueId: "v", venueYear: 2022, venueNote: "oral" })).toBe(false);
    expect(isYearOnlyFill({ ...b, venueYear: 2021 }, { venueId: "v", venueYear: 2022, venueNote: null })).toBe(false);
    expect(isYearOnlyFill(b, { venueId: "v", venueYear: null, venueNote: null })).toBe(false);
  });
});

/** S2 응답 한 편(필요한 칸만 — 나머지는 비운다). */
function meta(over: Partial<PaperMeta>): PaperMeta {
  return {
    s2Id: "s2", title: "T", abstract: null, venue: null, publicationDate: null, arxivId: null, citationCount: null, influentialCitationCount: null,
    referenceCount: null, fieldsOfStudy: [], tldr: null, doi: null, dblpKey: null, openAccessPdfUrl: null, publicationVenue: null, authors: [], ...over,
  };
}

describe("fillVenueYears — 실린 해 백필(셈 = 쓰기 0 · 갈래 · apply는 fill만 applyS2Venue로)", () => {
  async function seed() {
    const db = await createTestDb();
    const iclr = await upsertVenueAfterS2(db, ICLR);
    const cvpr = await upsertVenueAfterS2(db, CVPR);
    const mk = (title: string, s2Id: string | null, arxivId: string | null, venueId: string, venueSource = "s2", createdAt = OLD) =>
      paper(db, { title, s2Id, arxivId, venueId, venueSource, createdAt });
    const day = (n: number) => new Date(OLD.getTime() + n * 1000);
    const ids = {
      lora: await mk("LoRA", "s-lora", "2106.09685", iclr, "s2", day(1)),
      adam: await mk("Adam", "s-adam", "1412.6980", iclr, "s2", day(2)),
      resnet: await mk("ResNet", "s-resnet", "1512.03385", cvpr, "s2", day(3)),
      late: await mk("Late", "s-late", "2106.00001", iclr, "s2", day(4)),
      moved: await mk("Moved", "s-moved", "2201.00001", iclr, "s2", day(5)),
      gone: await mk("Gone", "s-gone", "2201.00002", iclr, "s2", day(6)),
      held: await mk("Held", "s-held", "2608.26263", iclr, "llm", day(7)),
      noS2: await mk("NoIds", null, null, iclr, "s2", day(8)),
    };
    await paper(db, { title: "Has year", s2Id: "s-y", venueId: iclr, venueSource: "s2", venueYear: 2020 }); // 대상 아님
    const answers: Record<string, PaperMeta | null> = {
      "s-lora": meta({ arxivId: "2106.09685", publicationVenue: ICLR, dblpKey: "conf/iclr/HuSWALWWC22" }),
      "s-adam": meta({ arxivId: "1412.6980", publicationVenue: ICLR, dblpKey: "journals/corr/KingmaB14" }),
      "s-resnet": meta({ arxivId: "1512.03385", publicationVenue: CVPR, dblpKey: "journals/pami/HeZRS20" }),
      "s-late": meta({ arxivId: "2106.00001", publicationVenue: ICLR, dblpKey: "conf/iclr/A25" }),
      "s-moved": meta({ arxivId: "2201.00001", publicationVenue: CVPR, dblpKey: "conf/cvpr/B22" }),
      "s-gone": null,
    };
    const calls: string[] = [];
    const deps = {
      paper: async (s2Id: string) => { calls.push(s2Id); return answers[s2Id] ?? null; },
      byArxivId: async (a: string) => { calls.push(`arXiv:${a}`); return null; },
    };
    return { db, ids, deps, calls };
  }

  it("셈만 — 갈래별 수·예 · 쓰기 0 · 더 강한 원천(llm)은 S2를 부르지 않는다 · ids 없는 논문은 noS2", async () => {
    const { db, ids, deps, calls } = await seed();
    const r = await fillVenueYears(db, deps);
    expect(r).toMatchObject({ apply: false, targets: 8, seen: 8, filled: 0, stopped: false });
    expect(r.counts).toMatchObject({ fill: 1, corr: 1, mismatch: 1, implausible: 1, moved: 1, missing: 1, held: 1, noS2: 1, failed: 0 });
    expect(r.examples.fill[0]).toMatchObject({ paperId: ids.lora, venue: "iclr", year: 2022, dblpKey: "conf/iclr/HuSWALWWC22" });
    expect(r.examples.moved[0].note).toBe("S2 출처 cvpr");
    expect(calls).not.toContain("s-held");
    expect((await row(db, ids.lora)).venueYear).toBeNull(); // 셈만 — 쓰지 않았다
    expect((await db.select().from(papers).where(eq(papers.id, ids.moved)))[0].venueId).not.toBeNull();
  });

  it("--limit — 앞 N편만(수집 순) · shouldStop이 서면 멈춤", async () => {
    const { db, deps } = await seed();
    expect((await fillVenueYears(db, deps, { limit: 2 })).seen).toBe(2);
    let n = 0;
    const r = await fillVenueYears(db, { ...deps, shouldStop: () => ++n > 3 });
    expect([r.seen, r.stopped]).toEqual([3, true]);
  });

  it("묶음 조회 — 고른 논문을 한 번에 받고 한 편씩 부르지 않는다(held·ids 없음은 묶음에도 없다) · 묶음이 던지면 한 편씩으로 돌아간다", async () => {
    const { db, deps } = await seed();
    let single = 0;
    const asked: string[][] = [];
    const r = await fillVenueYears(db, {
      paper: async (id: string) => { single++; return deps.paper(id); },
      byArxivId: async (a: string) => { single++; return deps.byArxivId(a); },
      batch: async (keys) => { asked.push(keys); return new Map(await Promise.all(keys.map(async (k) => [k, await deps.paper(k)] as const))); },
    });
    expect(asked).toEqual([["s-lora", "s-adam", "s-resnet", "s-late", "s-moved", "s-gone"]]);
    expect(single).toBe(0);
    expect(r.counts).toMatchObject({ fill: 1, corr: 1, mismatch: 1, implausible: 1, moved: 1, missing: 1, held: 1, noS2: 1, failed: 0 });

    const again = await seed();
    let fallback = 0;
    const r2 = await fillVenueYears(again.db, {
      ...again.deps,
      paper: async (id: string) => { fallback++; return again.deps.paper(id); },
      batch: async () => { throw new Error("Semantic Scholar 429"); },
    });
    expect(fallback).toBe(6);
    expect(r2.counts).toMatchObject({ fill: 1, missing: 1, failed: 0 });
  });

  it("apply — fill 갈래만 applyS2Venue로 쓴다(해만 채움 = 소식 없음) · 출처가 바뀌는 논문은 건드리지 않는다 · 다시 돌리면 대상에서 빠진다", async () => {
    const { db, ids, deps } = await seed();
    const evBefore = (await db.select().from(paperEvents)).length;
    const r = await fillVenueYears(db, deps, { apply: true });
    expect(r.filled).toBe(1);
    expect(await row(db, ids.lora)).toMatchObject({ venueYear: 2022, venueSource: "s2" });
    expect((await db.select().from(paperEvents)).length).toBe(evBefore); // 해만 채움 — 소식 없음
    const [iclr] = await db.select().from(venues).where(eq(venues.slug, "iclr"));
    expect((await row(db, ids.moved)).venueId).toBe(iclr.id); // 출처를 바꾸지 않았다(s2 잡이 제 주기에 받는다)
    expect((await row(db, ids.adam)).venueYear).toBeNull();
    expect((await fillVenueYears(db, deps)).targets).toBe(7);
  });
});

/** S2 출처 행을 s2 잡처럼(s2VenueId 포함) 만든다. */
async function upsertVenueAfterS2(db: TestDb, pv: S2PublicationVenue): Promise<string> {
  const short = pv.alternateNames[0];
  return upsertVenue(db, { slug: short.toLowerCase(), shortName: short, fullName: pv.name, kind: "conference", s2VenueId: pv.id });
}
