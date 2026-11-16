// tests/institutions/movement.test.ts
// 이동 한 규칙(movement.ts · 기관 스펙 §7·§15.6): 칸 열(발행일 전체 → 제목) · 꼬리·접기 옵션 · 인접 쌍 · 쌍마다 서로 다른 저자 · 기관 유입·유출.
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import {
  buildAuthorColumns, flowsOf, foldColumns, institutionMovements, loadAuthorColumns, movesOf, moversByPair, type InstitutionMove,
} from "@/institutions/movement";
import { institutionFamily } from "@/institutions/family";
import { loadInstitutionsById } from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const NONE_TAIL = { fold: "none", tail: true } as const;

describe("institutionMovements — 저자별 칸 열의 인접 서로 다른 기관 쌍(§7)", () => {
  it("발행일 asc · 같은 기관 연속은 이동 아님 · 같은 날은 title asc · current_affiliation은 꼬리(toDate·year null) · 출발·도착 발행일", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const m = await seedInstitution(db, "meta");
    const o = await seedInstitution(db, "openai");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m); await seedAlias(db, "OpenAI", o);
    const a = await seedAuthorRow(db, "alice", { name: "Alice", currentAffiliation: "OpenAI" });
    // 삽입 순서를 일부러 뒤섞는다 — 정렬이 발행일·title로만 결정되는지
    await linkAuthor(db, await seedPaper(db, { title: "B-same-day", date: "2023-06-01" }), a, 0, "Meta");
    await linkAuthor(db, await seedPaper(db, { title: "P-2021", date: "2021-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "A-same-day", date: "2023-06-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "P-2022", date: "2022-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db, NONE_TAIL);
    expect(moves).toEqual<InstitutionMove[]>([
      // 같은 날(2023-06-01)은 title: A(Google) → B(Meta)
      { authorId: a, authorSlug: "alice", authorName: "Alice", fromId: g, toId: m, fromDate: "2023-06-01", toDate: "2023-06-01", year: "2023", source: "paper" },
      { authorId: a, authorSlug: "alice", authorName: "Alice", fromId: m, toId: o, fromDate: "2023-06-01", toDate: null, year: null, source: "current" },
    ]);
    expect(await institutionMovements(db, { fold: "none", tail: false })).toEqual([moves[0]]); // 꼬리 없음 = 논문 칸만
  });

  // 11-16 행위 변경(실DB: 출발이 도착보다 늦은 이동 15건 → 0): 전엔 연도 → 제목이라 같은 해 안에서 제목 알파벳순이 시간을 이겼다.
  // Amanda Askell "Anthropic → OpenAI 2022"가 그 꼴 — 12월 "Constitutional AI"(Anthropic)가 3월 "Training language models…"(OpenAI)보다 앞섰다.
  it("같은 해 반례 — 제목순이 아니라 날짜순: 3월 OpenAI → 12월 Anthropic(옛 규칙은 거꾸로 Anthropic → OpenAI)", async () => {
    const db = await createTestDb();
    const openai = await seedInstitution(db, "openai");
    const anthropic = await seedInstitution(db, "anthropic");
    await seedAlias(db, "OpenAI", openai); await seedAlias(db, "Anthropic", anthropic);
    const a = await seedAuthorRow(db, "amanda-askell", { name: "Amanda Askell" });
    await linkAuthor(db, await seedPaper(db, { title: "Constitutional AI", date: "2022-12-15" }), a, 0, "Anthropic");
    await linkAuthor(db, await seedPaper(db, { title: "Training language models to follow instructions", date: "2022-03-04" }), a, 0, "OpenAI");
    const moves = await institutionMovements(db, NONE_TAIL);
    expect(moves.map((x) => [x.fromId, x.toId, x.fromDate, x.toDate, x.year])).toEqual([[openai, anthropic, "2022-03-04", "2022-12-15", "2022"]]);
    expect(moves.every((x) => x.toDate == null || x.fromDate <= x.toDate)).toBe(true); // 시간을 거스르는 이동이 없다
  });

  // 칸을 세우는 곳은 buildAuthorColumns 하나 — 날짜 있는 칸 목록을 받는다(원천이 늘어도 같은 정렬·꼬리 규칙).
  it("buildAuthorColumns — 연도뿐인 날짜(\"2022\")는 그해 맨 앞 · 같은 날·같은 제목은 논문 id로 끊는다 · 형식 밖 날짜는 버린다 · 꼬리는 옵션", () => {
    const cells = [
      { authorId: "a", instId: "ib", date: "2022-01-02", paperId: "p-b", title: "T" },
      { authorId: "a", instId: "ia", date: "2022-01-02", paperId: "p-a", title: "T" },
      { authorId: "a", instId: "ic", date: "2022", paperId: "p-y", title: "Z" },
      { authorId: "a", instId: "ix", date: "n.d.", paperId: "p-x", title: "X" },
    ];
    const authorRows = [{ id: "a", slug: "a", name: "A", currentInstId: "inow" }, { id: "b", slug: "b", name: "B", currentInstId: null }];
    const withTail = buildAuthorColumns(cells, authorRows, { tail: true });
    expect(withTail.map((c) => c.authorId)).toEqual(["a"]); // 칸 없는 저자는 빠진다
    expect(withTail[0].cells.map((c) => [c.instId, c.source])).toEqual([["ic", "paper"], ["ia", "paper"], ["ib", "paper"], ["inow", "current"]]);
    expect(buildAuthorColumns(cells, authorRows, { tail: false })[0].cells.map((c) => c.instId)).toEqual(["ic", "ia", "ib"]);
  });

  it("current가 마지막 논문과 같은 기관이면 꼬리 이동 없음 · 논문 열이 비고 current만 있으면 이동 없음", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Google" });
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "Google");
    await seedAuthorRow(db, "b", { currentAffiliation: "Google" });
    expect(await institutionMovements(db, NONE_TAIL)).toEqual([]);
  });

  it("미접힘 소속·연도 없는 논문은 열에서 빠지고, 흡수된 기관은 흡수처로 해소돼 이동으로 세지 않는다(D3)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "FAIR", fair); await seedAlias(db, "Meta AI", meta); await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2020-01-01" }), a, 0, "FAIR");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2021-01-01" }), a, 0, "Meta AI");   // FAIR→Meta: 합병, 이동 아님
    await linkAuthor(db, await seedPaper(db, { title: "P-nodate", date: null }), a, 0, "Google");      // 연도 없음 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P-unknown", date: "2022-01-01" }), a, 0, "Nowhere"); // 미접힘 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2023-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db, NONE_TAIL);
    expect(moves.map((x) => [x.fromId, x.toId, x.year])).toEqual([[meta, g, "2023"]]);
  });

  it("저자 여럿 — slug asc 순서로 결정론", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google"); const m = await seedInstitution(db, "meta");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m);
    for (const slug of ["zed", "amy"]) {
      const a = await seedAuthorRow(db, slug);
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-1`, date: "2020-01-01" }), a, 0, "Google");
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-2`, date: "2021-01-01" }), a, 0, "Meta");
    }
    expect((await institutionMovements(db, NONE_TAIL)).map((x) => x.authorSlug)).toEqual(["amy", "zed"]);
  });
});

describe("접기 family — 칸을 계열 맨 위로 바꾼 뒤 인접 쌍(family.ts)", () => {
  it("같은 계열 안의 부서 이동은 이동이 아니다 · 끝점을 접고 같은 쌍을 지운 것과 같다 · 칸 수는 그대로(열 끝 연속 칸을 셀 수 있게)", async () => {
    const db = await createTestDb();
    const google = await seedInstitution(db, "google");
    const gr = await seedInstitution(db, "google-research", { parentId: google });
    const gdm = await seedInstitution(db, "google-deepmind", { parentId: google });
    const mit = await seedInstitution(db, "mit");
    await seedAlias(db, "Google Research", gr); await seedAlias(db, "Google DeepMind", gdm); await seedAlias(db, "MIT", mit);
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Google DeepMind" });
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2019-01-01" }), a, 0, "MIT");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2020-01-01" }), a, 0, "Google Research");
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2021-01-01" }), a, 0, "Google DeepMind");
    const raw = await institutionMovements(db, NONE_TAIL);
    expect(raw.map((x) => [x.fromId, x.toId])).toEqual([[mit, gr], [gr, gdm]]); // 꼬리(DeepMind)는 마지막 칸과 같아 이동 아님
    const folded = await institutionMovements(db, { fold: "family", tail: true });
    expect(folded.map((x) => [x.fromId, x.toId, x.toDate])).toEqual([[mit, google, "2020-01-01"]]);
    const cols = await loadAuthorColumns(db, { fold: "family", tail: false });
    expect(cols[0].cells.map((c) => c.instId)).toEqual([mit, google, google]);
    // 같은 열을 메모리에서 접어도 같다(/institutions 그래프가 두 레이아웃을 한 번의 읽기로 낸다)
    const family = institutionFamily(await loadInstitutionsById(db));
    expect(movesOf(foldColumns(await loadAuthorColumns(db, NONE_TAIL), family))).toEqual(folded);
  });
});

describe("moversByPair — 쌍마다 서로 다른 저자", () => {
  const mv = (authorId: string, fromId: string, toId: string): InstitutionMove =>
    ({ authorId, authorSlug: authorId, authorName: authorId, fromId, toId, fromDate: "2020-01-01", toDate: "2021-01-01", year: "2021", source: "paper" });
  // 11-16 실DB: 사람 보기의 OpenAI → Anthropic "8명"은 이동 8건 — 한 사람이 같은 쌍을 두 번 옮겨 사람은 7명이었다.
  it("A→B→A→B인 사람은 A→B 1명 · 같은 곳 이동은 버린다 · 결과는 from → to 코드유닛 순 · 이동은 쌍마다 입력 순으로 남는다", () => {
    const moves = [mv("kim", "o", "an"), mv("kim", "an", "o"), mv("kim", "o", "an"), mv("lee", "o", "an"), mv("park", "x", "x")];
    expect(moversByPair(moves, (m) => m.authorId).map((g) => [g.fromId, g.toId, g.authors, g.moves.length])).toEqual([
      ["an", "o", ["kim"], 1],
      ["o", "an", ["kim", "lee"], 3],
    ]);
  });
});

describe("flowsOf — 기관 페이지 ⑧·프로필 프롬프트의 유입·유출", () => {
  const insts = new Map([
    ["google", { id: "google", slug: "google", name: "Google", parentId: null, mergedIntoId: null }],
    ["gr", { id: "gr", slug: "gr", name: "Google Research", parentId: "google", mergedIntoId: null }],
    ["gdm", { id: "gdm", slug: "gdm", name: "Google DeepMind", parentId: "google", mergedIntoId: null }],
    ["meta", { id: "meta", slug: "meta", name: "Meta", parentId: null, mergedIntoId: null }],
  ]);
  const family = institutionFamily(insts);
  const mv = (fromId: string, toId: string): InstitutionMove =>
    ({ authorId: `${fromId}>${toId}`, authorSlug: "a", authorName: "A", fromId, toId, fromDate: "2020-01-01", toDate: "2021-01-01", year: "2021", source: "paper" });
  const moves = [mv("gr", "google"), mv("meta", "gdm"), mv("gdm", "gr"), mv("google", "meta"), mv("gr", "meta")];
  it("산하를 둔 기관은 계열 단위 — 같은 계열 안의 이동(gr → google · gdm → gr)은 유입·유출이 아니다 · 반대편은 접지 않는다", () => {
    const f = flowsOf(moves, "google", family);
    expect(f.inbound.map((m) => [m.fromId, m.toId])).toEqual([["meta", "gdm"]]);
    expect(f.outbound.map((m) => [m.fromId, m.toId])).toEqual([["google", "meta"], ["gr", "meta"]]);
  });
  it("잎(산하 기관)은 전과 같다 — 같은 계열의 다른 부서에서 온 것도 그 기관의 유입", () => {
    const f = flowsOf(moves, "gr", family);
    expect(f.inbound.map((m) => [m.fromId, m.toId])).toEqual([["gdm", "gr"]]);
    expect(f.outbound.map((m) => [m.fromId, m.toId])).toEqual([["gr", "google"], ["gr", "meta"]]);
  });
});
