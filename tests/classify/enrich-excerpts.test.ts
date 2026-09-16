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
import {
  papers, paperNotes, methods, paperMethods, tasks, paperTasks, benchmarks, paperBenchmarks,
} from "@/db/schema";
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

// kind·id는 링크 quotes 조회 좌표다(어느 링크 테이블의 어느 행인가). 링크를 안 심는 기존 테스트에서는
// 조회가 0행이라 이름 매칭 경로 그대로다 — id에 대응하는 methods 행도 필요 없다(조회지 FK가 아니다).
const ENTITY = {
  kind: "method" as const, id: uuid(900),
  name: "Flash Attention", slug: "flash-attention", aliases: [] as string[],
};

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

    const out = await collectEnrichExcerpts(
      db, { kind: "method", id: uuid(901), name: "GAN", slug: "gan", aliases: [] }, [p],
    );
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

/**
 * 링크 quotes 우선(링크 quotes 플랜 Task 3). 이름 재매칭의 실측 한계 — Pass B는 본문에 이름이 있어서가
 * 아니라 signals를 보고 링크를 붙이므로, 이름 표기가 없는 노트에서는 발췌가 summary로 떨어진다(실측 52%).
 * 링크 quotes(paper_methods·paper_tasks의 quotes jsonb)는 Pass B가 **그 노트에서 직접 찍은 문장**이라
 * 이름 표기와 무관하게 원문 좌표가 된다 — 있으면 그것이 우선이고, 실패(LLM 의역·노트 개정)하면
 * 기존 이름 매칭 → summary 순서로 폴백한다. null과 []는 같은 뜻("쓸 인용 없음" — 스키마 주석)이다.
 */
describe("collectEnrichExcerpts — 링크 quotes 우선", () => {
  /** ENTITY 몫의 methods 행(FK 대상) + quotes를 단 링크 한 줄. 논문 여러 편이 같은 엔티티에 붙도록 멱등. */
  async function seedLink(db: TestDb, paperId: string, quotes: string[] | null): Promise<void> {
    await db.insert(methods)
      .values({ id: ENTITY.id, name: ENTITY.name, slug: ENTITY.slug })
      .onConflictDoNothing();
    await db.insert(paperMethods).values({ paperId, methodId: ENTITY.id, source: "note_auto", quotes });
  }

  it("링크에 quotes가 있으면 그 문장 위치의 창이 발췌가 된다 — 이름이 본문에 없어도", async () => {
    const db = await createTestDb();
    const quote = "타일 단위 재계산이 HBM 왕복을 줄인다는 것이 핵심 관찰이다.";
    // 본문 어디에도 개념 이름 표기가 없다 — 이름 매칭이었다면 summary 폴백이었을 상황.
    const p = await seedPaper(db, 1, "이름 없는 논문", sectionsJson(
      { principles: `개념 이름 표기가 전혀 없는 본문. ${quote} 그 뒤 설명.` },
      { summary: "이름 매칭이면 이 폴백이 나왔을 것" },
    ));
    await seedLink(db, p, [quote]);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "principles" });
    expect(out[0].text).toContain(quote);
  });

  it("quote가 노트에 없으면(LLM 의역·노트 개정) 기존 이름 매칭으로 폴백한다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "의역 논문", sectionsJson(
      { background: "본문에는 flash attention 이 이름으로 등장한다." },
      { summary: "여기까지 떨어지면 폴백 사슬이 끊긴 것" },
    ));
    await seedLink(db, p, ["노트 어디에도 없는 의역 문장이다."]);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "background" });
    expect(out[0].text).toContain("flash attention");
  });

  it("quotes 여러 개면 첫 성공 quote에서 멈춘다 — 발췌는 논문당 1개(기존 계약)", async () => {
    const db = await createTestDb();
    const hit2 = "두 번째 근거 문장은 실험 절에 실재한다.";
    const hit3 = "세 번째 근거 문장은 배경 절에 실재한다.";
    // 세 번째 quote가 정의 순서상 **앞** 섹션(background)에 있어도, 성공한 첫 quote(두 번째)가 이긴다 —
    // quote 순서(Pass B가 찍은 순서)가 섹션 순서보다 먼저다. 전 quote를 모아 섹션 순서로 고르는 구현이면
    // background가 나와 빨개진다.
    const p = await seedPaper(db, 1, "quotes 셋", sectionsJson({
      background: `무관한 서두. ${hit3}`,
      experiments: `실험 절 서두. ${hit2}`,
    }));
    await seedLink(db, p, ["노트에 없는 첫 quote 문장.", hit2, hit3]);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "experiments" });
    expect(out[0].text).toContain(hit2);
  });

  it("quotes 없는 링크(null)는 기존 경로 그대로다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "저장 전 링크", sectionsJson(
      { background: "본문에 flash attention 이 있다." },
    ));
    await seedLink(db, p, null);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "background" });
  });

  it("task 엔티티는 paper_tasks의 quotes를 쓴다(kind 분기 동형)", async () => {
    const db = await createTestDb();
    const quote = "이 분야의 표준 벤치마크가 여기서 정의된다.";
    const p = await seedPaper(db, 1, "분야 논문", sectionsJson(
      { background: `분야 이름 표기가 없는 본문. ${quote}` },
      { summary: "task 갈래가 빠지면 이 폴백이 나온다" },
    ));
    const taskId = uuid(902);
    await db.insert(tasks).values({ id: taskId, name: "Language Modeling", slug: "language-modeling" });
    await db.insert(paperTasks).values({ paperId: p, taskId, source: "note_auto", quotes: [quote] });

    const out = await collectEnrichExcerpts(
      db,
      { kind: "task", id: taskId, name: "Language Modeling", slug: "language-modeling", aliases: [] },
      [p],
    );
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "background" });
    expect(out[0].text).toContain(quote);
  });

  it("benchmark 엔티티는 paper_benchmarks의 quotes를 쓴다(kind 분기 동형)", async () => {
    const db = await createTestDb();
    const quote = "이 벤치마크가 무엇을 측정하는지가 여기서 정의된다.";
    // 본문에 벤치마크 이름 표기가 없다 — benchmark 갈래가 없으면 quotes 조회가 0행이라 summary로 떨어진다.
    const p = await seedPaper(db, 1, "벤치마크 논문", sectionsJson(
      { background: `벤치마크 이름 표기가 없는 본문. ${quote}` },
      { summary: "benchmark 갈래가 빠지면 이 폴백이 나온다" },
    ));
    const benchmarkId = uuid(903);
    await db.insert(benchmarks).values({ id: benchmarkId, name: "AIME 2024", slug: "aime-2024", origin: "cwc" });
    await db.insert(paperBenchmarks).values({ paperId: p, benchmarkId, source: "note_auto", quotes: [quote] });

    const out = await collectEnrichExcerpts(
      db,
      { kind: "benchmark", id: benchmarkId, name: "AIME 2024", slug: "aime-2024", aliases: [] },
      [p],
    );
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "background" });
    expect(out[0].text).toContain(quote);
  });

  it("quote가 여러 섹션에 있으면 NOTE_SECTIONS 정의 순서 첫 섹션이다(결정론)", async () => {
    const db = await createTestDb();
    const quote = "같은 문장이 두 절에 나란히 있다.";
    const p = await seedPaper(db, 1, "중복 문장", sectionsJson({
      limitations: `한계 절에서도: ${quote}`,
      background: `배경 절에서 먼저: ${quote}`,
    }));
    await seedLink(db, p, [quote]);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toMatchObject({ kind: "section", sectionKey: "background" });
  });

  it("quote가 앞 400자 밖에 있어도 창이 quote 위치로 옮겨져 문장을 담는다", async () => {
    const db = await createTestDb();
    const quote = "구백 자 뒤에서 시작하는 근거 문장을 창이 반드시 담아야 한다.";
    const md = `${"ㄱ".repeat(900)}\n${quote}`;
    const p = await seedPaper(db, 1, "quote가 뒤에", sectionsJson({ background: md }));
    await seedLink(db, p, [quote]);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0].kind).toBe("section");
    expect(out[0].text).toContain(quote);
    // 앞 400자를 잘랐다면 "ㄱ"만 나왔을 자리다 — 창 이동이 quote 경로에서도 걸리는지 못박는다.
    expect(md.slice(0, 400)).not.toContain(quote);
  });

  it("status='na' 섹션의 문장은 quote 좌표로도 쓰지 않는다(이름 매칭과 같은 판단)", async () => {
    const db = await createTestDb();
    const quote = "해당 없음 서술 속에 든 문장이다.";
    const p = await seedPaper(db, 1, "na 속 quote", sectionsJson(
      { background: `이 절은 na다. ${quote}` },
      { na: ["background"], summary: "na를 건너뛰면 여기로 온다" },
    ));
    await seedLink(db, p, [quote]);

    const out = await collectEnrichExcerpts(db, ENTITY, [p]);
    expect(out[0]).toMatchObject({ kind: "summary" });
  });

  it("quotes는 링크(논문) 단위다 — 다른 논문의 quotes가 새지 않는다", async () => {
    const db = await createTestDb();
    const qa = "논문 A의 링크에만 실린 근거 문장.";
    // B의 노트에도 같은 문장이 있지만 B의 링크에는 quotes가 없다(null) — A의 quotes로 B를 뜨면 안 된다.
    const a = await seedPaper(db, 1, "A", sectionsJson({ principles: `A: ${qa}` }, { summary: "요약 A" }));
    const b = await seedPaper(db, 2, "B", sectionsJson({ principles: `B에도 ${qa}` }, { summary: "요약 B" }));
    await seedLink(db, a, [qa]);
    await seedLink(db, b, null);

    const out = await collectEnrichExcerpts(db, ENTITY, [a, b]);
    expect(out).toEqual([
      expect.objectContaining({ paperId: a, kind: "section", sectionKey: "principles" }),
      expect.objectContaining({ paperId: b, kind: "summary" }),
    ]);
  });
});

// ── author — quotes 좌표가 없는 kind(저자 사이클 §3.4: paper_authors에 quotes 컬럼을 두지 않았다) ─────
// ENTITY_KIND_TABLES.author.link.quotes === null. 생산 경로로는 도달하지 않지만(author는 ENRICH_SCHEDULE
// on_demand) loadLinkQuotes가 null 컬럼을 select에 세우면 던지므로, "null이면 조회 없이 빈 맵"을 여기서 핀한다.
describe("collectEnrichExcerpts — author kind는 링크 quotes 조회 없이 이름 재매칭만", () => {
  it("quotes 좌표가 null이라 조회를 건너뛰고(빈 맵) 이름 매칭·요약 폴백이 그대로 선다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "저자 논문", sectionsJson(
      { background: "이 접근은 Ilya Sutskever 가 제안했다." },
      { summary: "요약 폴백" },
    ));

    const out = await collectEnrichExcerpts(db, {
      kind: "author", id: uuid(901), name: "Ilya Sutskever", slug: "ilya-sutskever", aliases: [],
    }, [p]);
    expect(out).toEqual([{
      kind: "section", paperId: p, paperTitle: "저자 논문", sectionKey: "background",
      text: "이 접근은 Ilya Sutskever 가 제안했다.",
    }]);
  });
});
