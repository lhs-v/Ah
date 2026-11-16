// 뒤 판 관찰의 근거 백필(observation-evidence-backfill.ts · 기관 스펙 §16.5) — PGlite. 셈만은 되감고(쓰기 0, 수는 적용과 같다), 적용은
// 서 있는 paper_version 관찰에 samePage(그 뒤 판 첫 쪽에 그 저자로 적힌 이름 전부)를 채우며, 다시 돌리면 아무것도 쓰지 않는다.
// 건너뛰는 자리 다섯(백업 없음·다른 읽기·저자 목록 바뀜·저자 없음·이름 없음)을 센다. CSV(RFC 4180) 읽기도 본다.
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { paperAuthors, papers, type PrintedAffiliations, type PrintedInstitution } from "@/db/schema";
import { loadAuthorObservations, observationSamePage, replacePaperObservations } from "@/institutions/relations";
import { backupFromCsv, parseCsv, runObservationEvidenceBackfill, type ObservationBackup } from "@/institutions/observation-evidence-backfill";
import { seedAuthorRow } from "./fixture";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const pi = (name: string, authorPositions: number[], kind: PrintedInstitution["kind"] = "affiliation"): PrintedInstitution =>
  ({ name, unit: null, printed: name, kind, authorPositions });
const read = (institutions: PrintedInstitution[], over: Partial<Read> = {}): Read => ({
  v: 1, status: "read", source: "dryrun", readAt: "2026-11-15T09:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: null, unassigned: [], institutions, ...over,
});
/** 지금 읽기 기록 — v1 읽기가 최신판 읽기(laterReadAt)를 대신했다. */
const v1With = (laterVersion: string, laterReadAt: string): Read => read([pi("Somewhere", [0])], {
  version: "v1", versionDate: "2014-12-22", later: { version: laterVersion, versionDate: "2017-01-30", source: "dryrun", readAt: laterReadAt, model: null },
});

async function paper(db: TestDb, title: string, printed: Read) {
  const [p] = await db.insert(papers).values({ title, status: "ready", printedAffiliations: printed, publicationDate: "2014-12-22" }).returning({ id: papers.id });
  return p.id;
}
const obs = (authorId: string, paperId: string, raw: string, version: string, evidence: Record<string, unknown> = { printed: raw }) =>
  ({ authorId, raw, validFrom: "2017-01-30", source: "paper_version" as const, paperId, paperVersion: version, evidence });

async function stage(db: TestDb) {
  const R1 = "2026-11-15T09:00:00.000Z";
  const kingma = await seedAuthorRow(db, "kingma", { name: "Diederik P. Kingma" });
  const ba = await seedAuthorRow(db, "ba", { name: "Jimmy Ba" });
  const c = await seedAuthorRow(db, "c", { name: "Chen" });
  const d = await seedAuthorRow(db, "d", { name: "Dee" });
  // ① 함께 적힘 — Adam v9: Kingma "University of Amsterdam, OpenAI"
  const adam = await paper(db, "Adam", v1With("v9", R1));
  // ② 주 소속이 바뀜 — v3: Chen "Alibaba Group" 하나
  const qwen = await paper(db, "Qwen-ish", v1With("v3", R1));
  // 건너뛰는 자리들
  const noBackup = await paper(db, "Fresh read", v1With("v2", "2026-11-16T10:00:00.000Z"));
  const other = await paper(db, "Other reading", v1With("v2", "2026-11-16T11:00:00.000Z"));
  const changed = await paper(db, "Authors changed", v1With("v2", R1));
  const missing = await paper(db, "Author missing", v1With("v2", R1));
  const nameless = await paper(db, "Name missing", v1With("v2", R1));
  const filled = await paper(db, "Already", v1With("v2", R1));
  await db.insert(paperAuthors).values([
    { paperId: adam, authorId: kingma, position: 0 }, { paperId: adam, authorId: ba, position: 1 },
    { paperId: qwen, authorId: c, position: 0 },
    { paperId: noBackup, authorId: c, position: 0 }, { paperId: other, authorId: c, position: 0 },
    { paperId: changed, authorId: d, position: 0 }, { paperId: changed, authorId: c, position: 1 },
    { paperId: missing, authorId: c, position: 0 },
    { paperId: nameless, authorId: c, position: 0 }, { paperId: filled, authorId: c, position: 0 },
  ]);
  const backup: ObservationBackup = {
    readings: new Map<string, PrintedAffiliations>([
      [adam, read([pi("University of Amsterdam", [0]), pi("OpenAI", [0]), pi("University of Toronto", [1])])],
      [qwen, read([pi("Alibaba Group", [0])])],
      [other, read([pi("Lab", [0])], { readAt: "2026-11-15T12:00:00.000Z" })],
      [changed, read([pi("Lab", [0])])],
      [missing, read([pi("Lab", [0])])],
      [nameless, read([pi("Something Else", [0])])],
      [filled, read([pi("Lab", [0])])],
    ]),
    authors: new Map([
      [adam, [{ position: 0, authorId: kingma }, { position: 1, authorId: ba }]], [qwen, [{ position: 0, authorId: c }]],
      [other, [{ position: 0, authorId: c }]], [changed, [{ position: 0, authorId: c }]], [missing, [{ position: 0, authorId: c }]],
      [nameless, [{ position: 0, authorId: c }]], [filled, [{ position: 0, authorId: c }]],
    ]),
  };
  await replacePaperObservations(db, adam, [obs(kingma, adam, "OpenAI", "v9", { printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null })]);
  await replacePaperObservations(db, qwen, [obs(c, qwen, "Alibaba Group", "v3")]);
  await replacePaperObservations(db, noBackup, [obs(c, noBackup, "Lab", "v2")]);
  await replacePaperObservations(db, other, [obs(c, other, "Lab", "v2")]);
  await replacePaperObservations(db, changed, [obs(c, changed, "Lab", "v2")]);
  await replacePaperObservations(db, missing, [obs(d, missing, "Lab", "v2")]); // d는 그 논문 목록에 없다
  await replacePaperObservations(db, nameless, [obs(c, nameless, "Lab", "v2")]);
  await replacePaperObservations(db, filled, [obs(c, filled, "Lab", "v2", { printed: "Lab", samePage: ["Lab"] })]);
  return { backup, kingma, ba, c, d, adam, qwen };
}

const samePages = async (db: TestDb, ids: string[]) =>
  (await loadAuthorObservations(db, ids)).filter((o) => o.source === "paper_version").map((o) => [o.raw, observationSamePage(o.evidence)]);

describe("runObservationEvidenceBackfill", () => {
  it("셈만은 되감는다(쓰기 0) · 수는 적용과 같다 · 적용은 samePage를 채운다(있던 근거 칸은 그대로) · 다시 돌리면 아무것도 쓰지 않는다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const before = await samePages(db, [s.kingma, s.c, s.d]);
    const dry = await runObservationEvidenceBackfill(db, { apply: false, backup: s.backup });
    expect(dry).toMatchObject({
      observations: 8, alreadyFilled: 1, filled: 2, coListed: 1, primary: 1, papers: 2,
      skipped: { noBackup: 1, otherReading: 1, authorsChanged: 1, authorMissing: 1, nameMissing: 1 },
    });
    expect(dry.coListedRows).toEqual([{ author: "Diederik P. Kingma", title: "Adam", version: "v9", raw: "OpenAI", samePage: ["University of Amsterdam", "OpenAI"] }]);
    expect(await samePages(db, [s.kingma, s.c, s.d])).toEqual(before); // 쓰기 0

    const applied = await runObservationEvidenceBackfill(db, { apply: true, backup: s.backup });
    expect({ ...applied }).toEqual({ ...dry });
    const kingmaObs = (await loadAuthorObservations(db, [s.kingma]))[0];
    expect(kingmaObs.evidence).toEqual({ printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null, samePage: ["University of Amsterdam", "OpenAI"] });
    expect(observationSamePage((await loadAuthorObservations(db, [s.c])).find((o) => o.paperId === s.qwen)!.evidence)).toEqual(["Alibaba Group"]);

    const again = await runObservationEvidenceBackfill(db, { apply: true, backup: s.backup });
    expect(again).toMatchObject({ observations: 8, alreadyFilled: 3, filled: 0, coListed: 0, primary: 0 });
    expect(again.skippedPapers.noBackup).toHaveLength(1);
  });
});

describe("parseCsv · backupFromCsv — 0075 직전 백업 CSV", () => {
  it("따옴표 칸 안의 쉼표·줄바꿈·\"\" 이스케이프 · CRLF · 머리 줄 이름으로 칸을 찾는다 · 저자 목록은 위치순", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n1,\n')).toEqual([["a", "b"], ["x, y", "say \"hi\"\nthere"], ["1", ""]]);
    const json = JSON.stringify(read([pi("OpenAI", [0])]));
    const b = backupFromCsv({
      papersPrinted: `id,printed_affiliations\nP1,"${json.replace(/"/g, "\"\"")}"\nP2,\n`,
      paperAuthors: "paper_id,author_id,position,affiliation,affiliations\nP1,B,1,,[]\nP1,A,0,OpenAI,\"[\"\"OpenAI\"\"]\"\n",
    });
    expect([...b.readings.keys()]).toEqual(["P1"]);
    expect((b.readings.get("P1") as Read).institutions[0].name).toBe("OpenAI");
    expect(b.authors.get("P1")).toEqual([{ position: 0, authorId: "A" }, { position: 1, authorId: "B" }]);
    expect(() => backupFromCsv({ papersPrinted: "id\nP1\n", paperAuthors: "paper_id,author_id,position\n" })).toThrow(/printed_affiliations/);
  });
});
