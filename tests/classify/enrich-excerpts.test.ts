/**
 * TDD tests: classify/enrich-excerpts.ts (Pass D 발췌 수집)
 *
 * 게이트(enrich-targets)가 "어느 개념을 볼까"를 정하면 여기는 "그 개념에 대해 LLM에게 무엇을 보여줄까"를
 * 모은다. LLM은 이 발췌만 보고 절을 고칠지 no_change일지 정하므로 발췌가 부실하면 판단도 부실하다.
 *
 * 이 파일의 계약을 지배하는 실측 사실 하나: **개념명은 링크된 노트 본문에 거의 안 나온다.**
 * Pass B는 본문에 이름이 있어서가 아니라 Pass A가 뽑은 `signals`를 보고 링크를 붙이기 때문이다
 * (flash-attention 5편 중 1편, layer-normalization 37편 중 7편, softmax 47편 중 19편).
 * 그래서 "매칭 실패"는 예외가 아니라 **다수 경로**이고, 폴백(노트 summary)이 있어야 나머지 60~80%가
 * 빈손으로 넘어가지 않는다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { NOTE_SECTIONS, SUMMARY_KEY, type NoteSectionKey } from "@/notes/types";
import { collectEnrichExcerpts } from "@/classify/enrich-excerpts";

const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;

/** 11키를 다 채운 sections jsonb. `na`로 지정한 키는 md가 있어도 status='na'(명시적 "해당 없음"). */
function sectionsJson(
  md: Partial<Record<NoteSectionKey, string>>,
  opts: { summary?: string; na?: NoteSectionKey[] } = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { key } of NOTE_SECTIONS) {
    const text = md[key] ?? "";
    const na = opts.na?.includes(key) === true || text === "";
    out[key] = { md: text, anchors: [], status: na ? "na" : "ok" };
  }
  if (opts.summary !== undefined) out[SUMMARY_KEY] = { md: opts.summary, anchors: [], status: "ok" };
  return out;
}

/** 논문 + 노트. 노트 없는 논문을 만들려면 `sections`를 생략한다. */
async function seedPaper(
  db: TestDb, n: number, title: string, sections?: Record<string, unknown>,
): Promise<string> {
  const id = uuid(n);
  await db.insert(papers).values({ id, title });
  if (sections !== undefined) {
    await db.insert(paperNotes).values({
      paperId: id, sections, signals: { concepts: [], methods: [], problems: [] },
      contextSnapshot: {}, model: "test-model", promptVersion: "test", sourceHash: `h${n}`,
    });
  }
  return id;
}

const ENTITY = { name: "Flash Attention", slug: "flash-attention", aliases: [] as string[] };

describe("collectEnrichExcerpts — 섹션 매칭", () => {
  it("개념명이 섹션 본문에 있으면 그 섹션을 발췌한다(kind='section' + 어느 섹션인지)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "논문 하나", sectionsJson(
      { principles: "핵심은 Flash Attention 이 타일 단위로 softmax를 재계산한다는 데 있다." },
      { summary: "이 폴백은 쓰이면 안 된다" },
    ));

    expect(await collectEnrichExcerpts(db, ENTITY, [p])).toEqual([
      {
        kind: "section", paperId: p, paperTitle: "논문 하나", sectionKey: "principles",
        text: "핵심은 Flash Attention 이 타일 단위로 softmax를 재계산한다는 데 있다.",
      },
    ]);
  });

  it("slug의 하이픈·대소문자·곡선따옴표를 흡수해 매칭한다(normalizeForMatch 재사용)", async () => {
    const db = await createTestDb();
    // 본문은 공백 표기 + 대문자 + 곡선따옴표, slug는 하이픈 소문자 — 셋 다 흡수돼야 한다.
    const p = await seedPaper(db, 1, "표기 변형", sectionsJson(
      { background: "저자들은 “FLASH   Attention” 이라 부른다." },
      { summary: "폴백" },
    ));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out.map((e) => e.kind)).toEqual(["section"]);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "background" });
  });

  it("aliases로도 매칭한다(mergeMethod가 병합된 개념의 slug·name을 여기 흡수한다)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "별칭", sectionsJson(
      { framework: "우리는 IO-aware attention 커널을 쓴다." },
      { summary: "폴백" },
    ));

    const out = await collectEnrichExcerpts(db, {
      ...ENTITY, aliases: ["io-aware-attention"],
    }, [p]);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "framework" });
  });

  it("여러 섹션이 매칭되면 NOTE_SECTIONS 정의 순서로 앞선 섹션을 고른다(결정론)", async () => {
    const db = await createTestDb();
    // 정의 순서는 background(2번째 아님, 1번째) … principles … limitations(마지막).
    // 삽입 순서가 아니라 정의 순서가 이겨야 한다 — 그래서 뒤 섹션에 먼저 쓴 것처럼 보이게 배치한다.
    const p = await seedPaper(db, 1, "다중 매칭", sectionsJson({
      limitations: "flash attention 은 여기서도 언급된다.",
      principles: "flash attention 의 원리.",
      background: "flash attention 이 왜 필요한가.",
    }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ sectionKey: "background" });
  });

  it("status='na' 섹션은 매칭 대상이 아니다(\"해당 없음\" 서술을 근거로 주면 노이즈)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "na 섹션", sectionsJson(
      { background: "이 논문은 flash attention 을 다루지 않는다." },
      { na: ["background"], summary: "요약 폴백" },
    ));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toMatchObject({ kind: "summary", text: "요약 폴백" });
  });

  it("이름이 더 긴 단어 안에 묻힌 것은 매칭이 아니다(단어 경계) — gan ⊄ organ", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "경계", sectionsJson(
      { background: "장기(organ) 분할과 elegant 한 설계에 대하여." },
      { summary: "요약 폴백" },
    ));

    const out = await collectEnrichExcerpts(db, { name: "GAN", slug: "gan", aliases: [] }, [p]);
    expect(out[0]).toMatchObject({ kind: "summary" });
  });
});

describe("collectEnrichExcerpts — 폴백과 경계", () => {
  it("매칭이 없으면 노트 summary로 폴백한다(kind='summary')", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "폴백 논문", sectionsJson(
      { background: "이 논문은 전혀 다른 이야기를 한다." },
      { summary: "긴 문맥을 다루는 트랜스포머의 메모리 병목을 다룬 논문." },
    ));

    expect(await collectEnrichExcerpts(db, ENTITY, [p])).toEqual([
      {
        kind: "summary", paperId: p, paperTitle: "폴백 논문",
        text: "긴 문맥을 다루는 트랜스포머의 메모리 병목을 다룬 논문.",
      },
    ]);
  });

  it("노트가 없는 논문은 건너뛴다(발췌 0건)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "노트 없음");

    expect(await collectEnrichExcerpts(db, ENTITY, [p])).toEqual([]);
  });

  it("매칭도 summary도 없으면 그 논문은 발췌가 없다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "빈손", sectionsJson({ background: "관계없는 본문." }));

    expect(await collectEnrichExcerpts(db, ENTITY, [p])).toEqual([]);
  });

  it("논문 한 편당 최대 1건이다", async () => {
    const db = await createTestDb();
    const a = await seedPaper(db, 1, "A", sectionsJson({
      background: "flash attention 하나.", principles: "flash attention 둘.",
      limitations: "flash attention 셋.",
    }));
    const b = await seedPaper(db, 2, "B", sectionsJson({ background: "무관" }, { summary: "요약 B" }));

    const out = await collectEnrichExcerpts(db, ENTITY, [a, b]);
    expect(out).toHaveLength(2);
    expect(out.filter((e) => e.paperId === a)).toHaveLength(1);
  });

  it("발췌는 앞 400자로 자른다(회당 논문 47편까지 가는 프롬프트 예산)", async () => {
    const db = await createTestDb();
    const long = `flash attention ${"가".repeat(600)}`;
    const p = await seedPaper(db, 1, "긴 섹션", sectionsJson({ background: long }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toBe(long.slice(0, 400));
    expect(out[0].text).toHaveLength(400);
  });

  it("summary 폴백도 앞 400자로 자른다", async () => {
    const db = await createTestDb();
    const long = "요".repeat(600);
    const p = await seedPaper(db, 1, "긴 요약", sectionsJson({}, { summary: long }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toHaveLength(400);
  });

  it("결과 순서는 넘겨받은 paperIds 순서다(같은 입력 → 같은 프롬프트)", async () => {
    const db = await createTestDb();
    const a = await seedPaper(db, 1, "A", sectionsJson({}, { summary: "요약 A" }));
    const b = await seedPaper(db, 2, "B", sectionsJson({}, { summary: "요약 B" }));
    const c = await seedPaper(db, 3, "C", sectionsJson({}, { summary: "요약 C" }));

    const out = await collectEnrichExcerpts(db, ENTITY, [c, a, b]);
    expect(out.map((e) => e.paperId)).toEqual([c, a, b]);
  });

  it("paperIds가 비면 조회 없이 0건이다", async () => {
    const db = await createTestDb();
    expect(await collectEnrichExcerpts(db, ENTITY, [])).toEqual([]);
  });
});
