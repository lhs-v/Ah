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

  it("summary 폴백은 앞부분을 자른다 — 뒤가 잘렸으면 후행 …", async () => {
    const db = await createTestDb();
    const long = "요".repeat(600);
    const p = await seedPaper(db, 1, "긴 요약", sectionsJson({}, { summary: long }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toHaveLength(400);
    expect(out[0].text).toBe(`${"요".repeat(399)}…`);
  });
});

/**
 * 발췌 창(D 실측 후속). 1차 구현은 섹션 **앞 400자**를 잘랐는데, 실 DB 실측에서 그 창이 정작 매칭된
 * 언급을 안 보여주는 경우가 과반이었다(layer-normalization 5/7 · softmax 8/19 — 예: ELMo 논문
 * components 섹션은 "Layer Normalization"이 598자 지점인데 발췌는 앞 400자라 biLM 수식만 나왔다).
 *
 * 그러면 그 발췌는 `section`이라는 **이름값을 못 한다** — LLM에게 "이 논문이 이 개념을 다룬 대목"이라고
 * 소개해 놓고 무관한 앞부분을 주는 셈이라, 딱지가 없는 `summary` 폴백보다 오히려 나쁘다.
 */
describe("collectEnrichExcerpts — 발췌 창은 언급을 중심으로 잡는다", () => {
  it("언급이 앞 400자 밖에 있어도 발췌에 반드시 포함된다(수용 조건)", async () => {
    const db = await createTestDb();
    const md = `${"ㄱ".repeat(900)}\n여기서 flash attention 이 등장한다.`;
    const p = await seedPaper(db, 1, "언급이 뒤에", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].kind).toBe("section");
    expect(out[0].text).toContain("flash attention");
    // 앞 400자를 잘랐다면 "ㄱ"만 나왔을 자리다 — 창이 실제로 옮겨졌는지 못박는다.
    expect(md.slice(0, 400)).not.toContain("flash attention");
  });

  it("창은 언급이 있는 줄의 시작으로 스냅한다(문장 중간에서 시작하지 않게)", async () => {
    const db = await createTestDb();
    const md = `${"ㄱ".repeat(500)}\n이 줄에서 flash attention 을 설명한다.`;
    const p = await seedPaper(db, 1, "줄 스냅", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toBe("…이 줄에서 flash attention 을 설명한다.");
  });

  it("앞이 잘리면 선행 …, 뒤가 잘리면 후행 … — 총 길이는 상한을 넘지 않는다", async () => {
    const db = await createTestDb();
    const md = `${"ㄱ".repeat(500)}\nflash attention\n${"ㄴ".repeat(500)}`;
    const p = await seedPaper(db, 1, "양쪽 잘림", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text.startsWith("…")).toBe(true);
    expect(out[0].text.endsWith("…")).toBe(true);
    expect(out[0].text).toHaveLength(400); // 표시(…) 2자를 **포함해** 400
    expect(out[0].text).toContain("flash attention");
  });

  it("섹션이 상한보다 짧으면 잘림 표시가 붙지 않는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "짧은 섹션", sectionsJson({
      background: "flash attention 을 짧게 쓴 섹션.",
    }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toBe("flash attention 을 짧게 쓴 섹션.");
  });

  it("언급이 여러 번이면 **첫 언급**을 중심으로 잡는다(결정론)", async () => {
    const db = await createTestDb();
    const md = [
      "ㄱ".repeat(500),
      "첫 언급에서 flash attention 을 도입한다.",
      "ㄴ".repeat(900),
      "두 번째로 flash attention 을 또 쓴다.",
    ].join("\n");
    const p = await seedPaper(db, 1, "언급 둘", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toContain("첫 언급에서 flash attention");
    expect(out[0].text).not.toContain("두 번째로");
  });

  it("개행 없는 긴 줄에서도 언급이 담긴다 — 줄 스냅이 못 구하는 자리를 MAX_LEAD가 받는다", async () => {
    const db = await createTestDb();
    // 줄 경계가 **없는** 모양. 창 테스트가 전부 `filler\n언급줄`이면 줄 스냅만으로 통과해 버려
    // MAX_LEAD 클램프가 무검증으로 남는다. 그런데 이 모양이야말로 코드 주석이 줄 스냅의 근거로 든
    // "매칭 섹션 상당수가 LaTeX 블록"의 실제 형태다(수식 블록은 개행 없이 길게 이어진다).
    const md = `${"ㄱ".repeat(1000)} flash attention 이 나온다.`;
    const p = await seedPaper(db, 1, "긴 한 줄", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].kind).toBe("section");
    expect(out[0].text).toContain("flash attention");
    expect(out[0].text.startsWith("…")).toBe(true);
  });

  it("바늘이 여럿이면 배열 순서가 아니라 **위치가 앞선** 언급이 창을 잡는다", async () => {
    const db = await createTestDb();
    // name은 뒤쪽, alias는 앞쪽에 둔다. 바늘 배열은 [name, slug, ...aliases] 순이라, 배열 순서에
    // 기대는 구현은 뒤쪽 name을 잡는다. 주석이 "별칭 하나 추가로 창이 조용히 옮겨간다"고 지목한 속성.
    const md = [
      "ㄱ".repeat(600),
      "먼저 IO-aware attention 을 도입한다.",
      "ㄴ".repeat(900),
      "그 다음 Flash Attention 이라 부른다.",
    ].join("\n");
    const p = await seedPaper(db, 1, "바늘 둘", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(
      db, { ...ENTITY, aliases: ["io-aware-attention"] }, [p],
    );
    expect(out[0].text).toContain("IO-aware attention");
    expect(out[0].text).not.toContain("Flash Attention");
  });

  it("창 이동은 표기 변형에도 걸린다 — slug로 매칭된 언급의 위치를 원문에서 찾는다", async () => {
    const db = await createTestDb();
    // 매칭은 정규화본에서 나지만 창은 **원문**을 잘라야 한다. 원문 표기가 슬러그와 다른 이 경우가
    // 두 좌표계가 어긋나는 자리다(오프셋이 안 맞으면 언급이 창 밖으로 밀린다).
    const md = `${"ㄱ".repeat(700)}\n저자들은 Flash-Attention 이라 부른다.`;
    const p = await seedPaper(db, 1, "표기 변형 + 뒤쪽", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].text).toContain("Flash-Attention");
  });

  it("유니코드 대시 표기도 원문에서 찾는다(정규화가 대시를 접으므로 판정은 이미 통과한다)", async () => {
    const db = await createTestDb();
    // normalizeQuotes가 −–—를 -로 접어서 **판정**은 통과한다. 로케이터가 원문의 en dash를 못 물면
    // 판정과 위치가 갈려 이 섹션이 통째로 버려진다(summary도 없으니 발췌 0건).
    const md = `${"ㄱ".repeat(700)}\n저자들은 flash–attention 이라 쓴다.`;
    const p = await seedPaper(db, 1, "en dash", sectionsJson({ background: md }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe("section");
    expect(out[0].text).toContain("flash–attention");
  });
});

/**
 * 판정(정규화본)과 위치(원문)가 갈리는 경로. 두 좌표계를 쓰는 대가로 "맞다고는 하는데 원문 어디인지는
 * 모르는" 상태가 원리적으로 존재한다 — `dehyphenate`는 길이를 바꾸는 정규화라 로케이터가 원문 위에서
 * 재현할 수 없기 때문이다(`"atten- tion"`).
 *
 * 그때 앞 400자를 `section` 딱지로 내보내면 **직전 커밋이 고친 결함이 그대로 되돌아온다**("이 논문이 이
 * 개념을 다룬 대목"이라 소개해 놓고 언급을 안 보여주는 것). 그래서 못 찾은 섹션은 쓰지 않는다.
 */
describe("collectEnrichExcerpts — 위치를 못 찾은 섹션은 section 딱지를 달지 않는다", () => {
  // 판정만 통과하고 위치는 못 찾는 본문: dehyphenate가 "atten- tion"을 "attention"으로 접어 매칭시키지만
  // 원문에는 그 형태가 없다. 이 파일에서 두 좌표계가 실제로 갈리는 유일한 재료다.
  const DEHYPHEN_ONLY = "저자들은 Flash atten- tion 을 쓴다.";

  it("위치를 못 찾으면 그 섹션을 건너뛰고 **다음 매칭 섹션**을 쓴다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "건너뛰기", sectionsJson({
      background: DEHYPHEN_ONLY, // 정의 순서상 먼저지만 위치를 못 찾는다
      principles: "flash attention 의 원리를 여기서 설명한다.",
    }));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "principles" });
    expect(out[0].text).toContain("flash attention");
  });

  it("어느 섹션에서도 위치를 못 찾으면 summary로 강등한다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "강등", sectionsJson(
      { background: DEHYPHEN_ONLY },
      { summary: "이 논문이 무엇인지에 대한 요약." },
    ));

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toEqual({
      kind: "summary", paperId: p, paperTitle: "강등",
      text: "이 논문이 무엇인지에 대한 요약.",
    });
  });

  it("강등할 summary조차 없으면 그 논문은 빠진다(빈손이 거짓 딱지보다 낫다)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "빈손", sectionsJson({ background: DEHYPHEN_ONLY }));

    expect(await collectEnrichExcerpts(db, ENTITY, [p])).toEqual([]);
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
