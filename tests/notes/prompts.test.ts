import { describe, it, expect } from "vitest";
import {
  buildNotePrompt, buildSuggestPrompt, buildEnrichPrompt, buildSectionsDigest,
  NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION, ENRICH_PROMPT_VERSION,
  AUTHOR_SECTION_LABEL, INSTITUTION_SECTION_LABEL, ENRICH_NOUN, ENRICH_SECTION_LABELS, LANGUAGE_RULE, LIBRARY_PROSE_RULE_LINES, LIBRARY_PROSE_AVOID_WORDS,
  EMPTY_SECTION_NOTE, sectionAnswerSchema,
} from "@/notes/prompts";
import type { NoteSections } from "@/notes/types";
import { SUGGEST_NEW_CAP } from "@/notes/types";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { EXCERPT_CHARS, type Excerpt } from "@/classify/enrich-excerpts";
import type { NeighborConcept } from "@/classify/enrich-neighbors";
import { BENCHMARK_LINK_KINDS } from "@/db/schema";
import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";

describe("prompts", () => {
  // 세 버전을 **한 테스트**에서 핀한다(S-Task A2① — 위험 대장 ⚪ "A/B↔D 동반 상향이 주석
  // 서사뿐"의 트립와이어). 어느 상수를 올리든 이 테스트가 빨개져 아래 체크리스트를 강제로 읽게
  // 하는 구조다 — D 게이트는 노트 **내용**의 변화에 눈이 없어(기준선 = 논문 집합 + 자기 버전,
  // prompts.ts ENRICH_PROMPT_VERSION 블록) 동반 상향을 어떤 코드도 대신 판단해 주지 않는다.
  //
  // ── 동반 상향 체크리스트(값을 고치기 전에 답하라) ─────────────────────────────
  // 1. NOTE_PROMPT_VERSION 또는 SUGGEST_PROMPT_VERSION을 올리는가? → 그 결과 **노트가 전면 교체**되는가?
  //    교체된 노트가 개념·분야·벤치마크 **페이지 절**에 닿아야 하는가? 그렇다면 ENRICH_PROMPT_VERSION도
  //    함께 올린다 — 안 올리면 링크 집합이 그대로인 엔티티는 D 후보가 되지 않아, 절이 이미
  //    존재하지 않는 옛 노트의 문장을 계속 보여준다(실측: A 상향 → D 큐 0종·절 텍스트 그대로).
  // 2. 동반 상향의 비용을 확인했는가? ENRICH_PROMPT_VERSION↑ = 새 논문이 없어도 개념·분야·벤치마크
  //    **전량**(255+86+α종)이 재검토 큐로 돌아온다(prompts.ts "올릴 때 무슨 일이" 문단).
  // 3. 순서 가드: 소진 안 된 하위 큐가 있으면 먼저 비운다 — B 큐 소진 전 D를 올리면 D가 낡은
  //    발췌로 도장을 받아 개선이 페이지에 영영 안 닿는다(플랜 2026-08-08 Task 4·5).
  it("버전 트립와이어 — 상향은 이 테스트를 의식적으로 고치면서만(우발적 변경·되돌림·D 동반 상향 누락 방지)", () => {
    // A는 h1-4 유지(노트 재생성은 비싸다 — 전 노트가 이 값으로 기록됨).
    // B는 h1-7(인박스 여정 §5 — 새 엔티티 상한 SUGGEST_NEW_CAP·"논문 고유 이름은 개념이 아니다" 규칙
    // 추가 + areaSuggest 출력·내 Area 목록 주입 제거). 상향으로 노트 있는 전편이 B 재실행 큐에 선다 —
    // 의도다: 구 프롬프트가 낸 과잉 개념·논문명 개념을 새 규칙으로 다시 뽑는 것이 이 변경의 목적이다.
    // ⚠ A·D는 **동반 상향하지 않는다**: 노트 본문(A 산출)은 바뀌지 않고, D를 올리면 255+86종 전량이
    // 재검토 큐로 돌아오는데(위 체크리스트 2) 링크 집합이 줄어드는 이 변경의 이득을 넘는 비용이다.
    expect(NOTE_PROMPT_VERSION).toBe("h1-4");
    expect(SUGGEST_PROMPT_VERSION).toBe("h1-7");
    // D는 d2-0(개념 층 사이클 T8 — 절 2개→4개. 절 질문·출력 스키마가 바뀌었으므로 개념·분야
    // 프롬프트의 바이트 불변이 여기서 끝난다). 상향으로 개념 255 + 분야 86 + 벤치마크 전량이
    // 재검토 큐에 선다 — **그것이 목적이다**: 새 논문이 붙지 않은 개념도 history·related 두 절을
    // 받아야 페이지가 위키가 된다. A·B는 동반 상향하지 않는다(노트 본문·분류 제안은 무변).
    expect(ENRICH_PROMPT_VERSION).toBe("d2-0");
  });
  it("Pass A: 용어 보존·JSON-only·섹션 키·원문·이웃이 프롬프트에 들어간다", () => {
    const p = buildNotePrompt({
      title: "Scaling Laws",
      context: "본문본문",
      fact: { neighbors: [{ title: "GPT-3", year: "2020-05", relation: "cited_by" }] },
    });
    for (const s of ["연구 용어", "JSON", "background", "limitations", "본문본문", "GPT-3", "cited_by"])
      expect(p).toContain(s);
    expect(p).toContain("본문에 없으면"); // 날조 금지 지시(§2)
    // 언어(2026-11-26 — codex 노트 69편에 일본어·2편이 중국어): 제목·표 머리까지 한국어, 일본어·중국어 금지(저장 전 검사는 notes/language.ts)
    expect(p).toContain(LANGUAGE_RULE);
    expect(LANGUAGE_RULE).toMatch(/일본어.*중국어/);
  });
  it("Pass A(h1-4): 리드 요약·표 원본번호·화자 구분·데이터셋 정형화 지시가 들어간다", () => {
    const p = buildNotePrompt({ title: "T", context: "c", fact: { neighbors: [] } });
    // A: summary 리드 요약 지시 + 출력 형식에 summary 필드
    expect(p).toContain("summary");
    expect(p).toContain("2~5줄");
    // E: 표 원본 번호 명시 + 캡션 앵커
    expect(p).toContain("Table 5 (원문)");
    // G: 화자 구분(정리자 해석 마커)
    expect(p).toContain("(정리자 해석)");
    // I: 데이터셋·지표 정형화(markdown 표)
    expect(p).toContain("데이터셋");
    expect(p).toContain("지표");
  });
  it("Pass B: 체계 목록·거절 피드·제안 JSON 형식이 들어간다(내 Area 목록·areaSuggest는 없다 — T6 §5)", () => {
    const p = buildSuggestPrompt({
      title: "Scaling Laws",
      signals: { concepts: ["scaling law"], methods: [], problems: [] },
      sectionsDigest: "핵심 문제: 장문 일반화",
      system: {
        taskSlugs: ["language-modelling"],
        conceptSlugs: ["attention"],
        rejectedRecent: [{ kind: "note_concept_link", slug: "vision" }], // 거절 피드
        linkedTaskSlugs: [],
        linkedConceptSlugs: [],
        benchmarks: [],
        linkedBenchmarkSlugs: [],
      },
    });
    for (const s of ["language-modelling", "attention", "vision", "재상정하지"]) expect(p).toContain(s);
    // area 층 주입 폐지 — 문구와 출력 채널 둘 다 사라져야 한다(둘 중 하나만 지우면 LLM이 나머지를 따른다).
    expect(p).not.toContain("areaSuggest");
    expect(p).not.toContain("내 Area 전체 목록");
  });

  // T6(§5) — 상한 숫자는 파서가 실제로 자르는 값에서 와야 한다. 문자열에 3을 손으로 적으면 상수를 고치는
  // 순간 프롬프트가 조용히 거짓말을 한다(ENRICH_EXCERPT_RULE의 EXCERPT_CHARS 주입과 같은 규율).
  it("Pass B(h1-7): 새 엔티티 상한과 '논문 고유 이름은 개념이 아니다' 규칙이 들어간다", () => {
    const p = buildSuggestPrompt({
      title: "T",
      signals: { concepts: [], methods: [], problems: [] },
      sectionsDigest: "d",
      system: {
        taskSlugs: [], conceptSlugs: [], rejectedRecent: [],
        linkedTaskSlugs: [], linkedConceptSlugs: [], benchmarks: [], linkedBenchmarkSlugs: [],
      },
    });
    expect(p).toContain(`최대 ${SUGGEST_NEW_CAP}개`); // 숫자는 상수에서 주입된다
    expect(p).toContain("Titans");
    expect(p).toContain("DeepSeek-V3");
    expect(p).toContain("여러 논문이 공유하는"); // 개념의 정의(방법·현상·관점)
    expect(p).toContain("isNew"); // 상한이 걸리는 대상이 무엇인지 명시
  });
  it("Pass B(A-2·§1): 이미 연결된 task/concept 목록을 '재제안 금지' 문구로 주입한다", () => {
    const p = buildSuggestPrompt({
      title: "Scaling Laws",
      signals: { concepts: [], methods: [], problems: [] },
      sectionsDigest: "d",
      system: {
        taskSlugs: ["t-new"], conceptSlugs: ["c-new"], rejectedRecent: [],
        linkedTaskSlugs: ["t-linked"], linkedConceptSlugs: ["c-linked"],
        benchmarks: [], linkedBenchmarkSlugs: ["b-linked"],
      },
    });
    expect(p).toContain("재제안 금지");
    expect(p).toContain("t-linked");
    expect(p).toContain("c-linked");
    expect(p).toContain("b-linked"); // 벤치마크 linked도 같은 줄에 합류(h1-6)
  });

  // 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6) — 어휘가 프롬프트에 실제로 실리는지. 이 주입이
  // 자동 링크의 전제다: LLM이 기존 slug를 모르면 전부 isNew=true 발명으로 내고 자동 적용이 0이 된다
  // (07-24 wiki_pages 0행 실사고와 같은 무력화 경로 — 어휘가 비면 dedup·자동 링크가 조용히 죽는다).
  it("Pass B(h1-6): 벤치마크 어휘(slug·name)와 benchmarkLinks 출력 형식이 들어간다", () => {
    const p = buildSuggestPrompt({
      title: "T",
      signals: { concepts: [], methods: [], problems: [] },
      sectionsDigest: "d",
      system: {
        taskSlugs: [], conceptSlugs: [], rejectedRecent: [],
        linkedTaskSlugs: [], linkedConceptSlugs: [],
        benchmarks: [{ slug: "aime-2024", name: "AIME 2024" }],
        linkedBenchmarkSlugs: [],
      },
    });
    expect(p).toContain("aime-2024");
    expect(p).toContain("AIME 2024"); // name도 싣는다 — 노트의 원 표기("AIME 2024")를 slug로 접는 재료
    expect(p).toContain("benchmarkLinks"); // 출력 채널이 형식 줄에 요청된다
  });
});

// buildSectionsDigest — 연결 제안 입력 요약(섹션별 첫 200자). 러너가 정리 노트 직후 만들던 것을 순수 함수로
// 뽑아, `--stage suggest`(저장된 노트로 suggest만 재실행)가 **같은 함수**를 쓰게 한다. 아래 테스트는 그 산출 형식을
// 문자열로 못박아, 분리 이전 러너 코드와 바이트 동일함을 회귀로 지킨다.
describe("buildSectionsDigest", () => {
  const sec = (md: string, status: "ok" | "insufficient" | "na" = "ok") => ({ md, anchors: [], status });

  it("`## 라벨\\n첫 200자`를 NOTE_SECTIONS 순서로 \\n 결합한다(분리 이전 러너와 동일 형식)", () => {
    const long = "가".repeat(250);
    const sections = {
      background: sec(long),
      problems: sec("핵심 문제 본문"),
    } as unknown as NoteSections;
    expect(buildSectionsDigest(sections)).toBe(
      `## 연구 배경·동기\n${"가".repeat(200)}\n## 핵심 문제\n핵심 문제 본문`,
    );
  });

  it("status가 na인 섹션은 제외한다(insufficient는 포함)", () => {
    const sections = {
      background: sec("배경", "na"),
      prior_limits: sec("한계", "insufficient"),
    } as unknown as NoteSections;
    expect(buildSectionsDigest(sections)).toBe("## 기존 접근법 한계\n한계");
  });
});

// buildEnrichPrompt — 개념·분야 절 보강(Pass D). 이 프롬프트 하나가 LLM에게 "절별로 바꿀 게 있나,
// 없으면 no_change"를 묻는다. 아래 계약들은 그 판단이 성립하기 위한 최소 조건이다.
describe("buildEnrichPrompt", () => {
  // ⚠ 타입을 EnrichTarget으로 못박는다 — 게이트(selectEnrichTargetsWithStats)의 산출을 러너가 **중간 변환 없이**
  // 그대로 넘길 수 있어야 한다는 계약이다. 필드가 하나라도 안 맞으면 여기서 tsc가 빨개진다.
  const target = (over: Partial<EnrichTarget> = {}): EnrichTarget => ({
    kind: "method",
    id: "11111111-1111-1111-1111-111111111111",
    slug: "flash-attention",
    name: "Flash Attention",
    cwcDescription: "FlashAttention is an IO-aware exact attention algorithm.",
    aliases: [],
    sections: {},
    newPaperIds: [],
    baselinePaperIds: [],
    ...over,
  });
  const row = (text: string, lockedAt: Date | null = null) =>
    ({ text, actor: "llm" as const, lockedAt, updatedAt: new Date("2026-08-05") });

  const sectionEx: Excerpt = {
    kind: "section", paperId: "p1", paperTitle: "Attention Is All You Need",
    sectionKey: "components", text: "…Flash Attention을 각 블록에 두어 IO를 줄인다…",
  };
  const summaryEx: Excerpt = {
    kind: "summary", paperId: "p2", paperTitle: "GPT-3",
    text: "이 논문은 175B 파라미터 언어모델의 few-shot 능력을 보인다.",
  };
  /** 출력 형식 한 줄만 떼어 본다 — "무엇을 답하라고 요청했는가"는 이 줄이 전부다. */
  const formatLine = (p: string) => p.split("\n").find((l) => l.startsWith("출력 형식(JSON):")) ?? "";

  it("잠긴 절은 맥락으로 주되 출력 대상에서 뺀다", () => {
    const p = buildEnrichPrompt({
      target: target({ sections: { definition: row("내가 직접 쓴 정의", new Date("2026-08-01")) } }),
      excerpts: [sectionEx],
    });
    expect(p).toContain("내가 직접 쓴 정의"); // 맥락으로는 준다(나머지를 일관되게 쓰려면 알아야 한다)
    expect(p).toMatch(/\[잠김\][\s\S]*출력에 포함하지 마라/);
    expect(formatLine(p)).toContain('"usage"');
    expect(formatLine(p)).not.toContain("definition"); // 수정 대상에서 제외
  });

  it("아직 없는 절은 '새로 만드는 자리'임이 드러난다", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [] });
    expect(p).toContain("(아직 없음");
    for (const k of ENRICH_SECTION_KEYS) expect(formatLine(p)).toContain(`"${k}"`);
  });

  it("발췌의 두 층을 다르게 소개한다 — 요약을 언급처럼 믿지 않게", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [sectionEx, summaryEx] });
    expect(p).toContain("[1] 언급");
    expect(p).toContain("[2] 요약");
    expect(p).toContain("주요 구성요소"); // 노트 절 라벨(NOTE_SECTIONS)로 어느 대목인지 밝힌다
    expect(p).toContain("요약 발췌만 보고"); // 후자를 전자처럼 쓰지 말라는 명시 지시
    expect(p).toContain("Attention Is All You Need");
    expect(p).toContain("GPT-3");
  });

  // 실 DB 실측(2026-08-05)에서 나온 계약. `agent-skills`의 발췌 3건이 DPO·Gemini 2.5·TÜLU 3의 노트
  // 요약이었는데 **셋 다 agent skills를 한 글자도 다루지 않는다** — 링크는 Pass B의 signals로 붙지
  // 본문 언급으로 붙지 않으니 정상 경로다. 그걸 말해 주지 않으면 LLM은 건네받은 발췌를 전부 관련 있는
  // 것으로 읽고, usage 절이 "이 개념에 이런 논문들이 걸려 있다"는 무의미한 논문 나열이 된다(설계 §9 위험).
  it("이 항목과 이어지지 않는 요약 발췌는 빼라고 알려 준다", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [summaryEx] });
    expect(p).toContain("이 항목을 전혀 다루지 않는");
    expect(p).toContain("근거로 쓰지 말고 빼라");
  });

  // 프롬프트가 LLM에게 말해 주는 발췌 상한은 **수집 쪽 상수에서 온다**. 이 단언은 오늘 자명하게
  // 통과하지만(둘이 같으므로) 그게 정확히 지켜야 할 상태다 — EXCERPT_CHARS를 500으로 바꿨는데
  // 프롬프트가 400이라고 말하고 있으면 빨개진다. 드리프트를 조용한 거짓말에서 빨간 테스트로 바꾼다.
  it("발췌 상한을 수집 쪽 상수에서 가져와 말한다(숫자를 복제하지 않는다)", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [] });
    expect(p).toContain(`발췌는 ${EXCERPT_CHARS}자에서 잘리고`);
  });

  it("본문 길이를 채우라고 압박하지 않는다", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [] });
    expect(p).toContain("길이를 채우려 하지 마라");
  });

  it("cwcDescription이 없어도 프롬프트가 깨지지 않는다", () => {
    expect(buildEnrichPrompt({ target: target(), excerpts: [] })).toContain("IO-aware exact attention");
    const p = buildEnrichPrompt({ target: target({ cwcDescription: null }), excerpts: [] });
    expect(p).toContain("CWC");
    expect(p).not.toContain("undefined");
    expect(p).not.toContain("null");
  });

  it("no_change를 명시적으로 허용하고 억지 수정을 금지한다(글이 있는 절 — 빈 절은 아래 '빈 절' 묶음)", () => {
    const filledAll = { definition: row("정의"), history: row("역사"), usage: row("쓰임"), related: row("관련") };
    const p = buildEnrichPrompt({ target: target({ sections: filledAll }), excerpts: [sectionEx] });
    // ⚠ 허가는 **두 벌**이라 둘 다 단언한다. 산문(아래 셋)만 잠그면 출력 스키마에서 `| "no_change"`를
    // 떼어내도 초록으로 남는다 — 이 산문 자체가 문자열 `"no_change"`를 담고 있어 전문 단언을
    // 만족시키기 때문이다(스펙 리뷰가 뮤테이션으로 실증). 그 상태의 프롬프트는 산문은 허용하고
    // 스키마는 금지하는 자기모순이고, LLM이 실제로 형식을 따르는 쪽은 스키마 줄이다.
    expect(formatLine(p)).toContain('| "no_change"'); // 기계가 읽는 절반
    expect(p).toContain("정상적이고 흔한 답이다"); // 사람이 읽는 절반
    expect(p).toContain("고쳐 쓰지 마라");
    expect(p).toContain("전부 no_change여도 된다");
  });

  it("TERM_RULE을 그대로 재사용하고 날조 금지 취지를 싣는다", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [] });
    // TERM_RULE 원문 — 새로 쓰지 않고 Pass A/B와 같은 문장을 쓴다(용어 규칙이 갈리면 페이지 어투가 갈린다)
    expect(p).toContain("연구 용어(모델명·기법·지표");
    expect(p).toContain("설명 문장은 한국어로 쓴다");
    expect(p).toContain("지어내지 마라");
  });

  it("제목이 빈 논문은 (제목 없음)으로 세우되 발췌를 버리지 않는다", () => {
    const p = buildEnrichPrompt({ target: target(), excerpts: [{ ...summaryEx, paperTitle: "" }] });
    expect(p).toContain("(제목 없음)");
    expect(p).toContain("175B"); // 본문은 살아 있다
    expect(p).toContain("[1]"); // 번호가 항목을 구분한다(제목이 없어도 섞이지 않는다)
  });

  it("분야(task)면 '개념'이 아니라 '분야'로 말한다", () => {
    const p = buildEnrichPrompt({
      target: target({ kind: "task", slug: "image-classification", name: "Image Classification" }),
      excerpts: [],
    });
    expect(p).toContain("# 분야: Image Classification");
    expect(p).not.toContain("# 개념:");
  });

  // ── 절 4개(개념 층 사이클 T8 · 스펙 §4) ──────────────────────────────────────
  // definition·usage 두 절이던 페이지를 위키로 넓힌다. 묻는 절의 원천은 이 파일이 아니라 kind 표다
  // (classify/entity-kind-tables.ts ENRICH_SECTION_KEYS → PROMPT_SECTION_KEYS[kind]) — 그래서 아래
  // 단언도 표를 돈다. 새 두 절의 **규칙**(history의 근거 예외·related의 slug 폐쇄)은 다음 커밋이다.
  describe("절 4개", () => {
    it("네 절을 다 보여주고 다 묻는다(잠기지 않은 한)", () => {
      const p = buildEnrichPrompt({ target: target(), excerpts: [] });
      for (const k of ENRICH_SECTION_KEYS) {
        expect(p).toContain(`## ${k} — ${ENRICH_SECTION_LABELS.method[k]}`);
        expect(formatLine(p)).toContain(sectionAnswerSchema(k, true)); // 처음 쓰는 절 — 본문 | not_found(아래 '빈 절' 묶음)
      }
    });

    it("🔴 잠긴 절만 출력에서 빠진다 — 넷 중 하나를 잠가도 나머지 셋은 그대로 묻는다", () => {
      const p = buildEnrichPrompt({
        target: target({ sections: { history: row("내가 쓴 역사", new Date("2026-08-01")) } }),
        excerpts: [],
      });
      expect(formatLine(p)).not.toContain('"history"');
      for (const k of ENRICH_SECTION_KEYS.filter((x) => x !== "history"))
        expect(formatLine(p)).toContain(`"${k}"`);
      expect(p).toContain("내가 쓴 역사"); // 맥락으로는 준다
    });

    it("🔴 history만 '근거는 셋뿐'의 예외이고, 예외에는 출처 표기가 붙는다", () => {
      const p = buildEnrichPrompt({ target: target(), excerpts: [] });
      expect(p).toContain("근거는 셋뿐이다"); // 기존 규칙은 그대로 산다
      expect(p).toContain("history 절만은");
      expect(p).toContain("출처를 못 적겠으면 그 문장은 쓰지 마라");
      expect(p).toContain("나머지 절은 예외 없이 셋뿐이다");
    });

    it("related는 후보 목록의 slug만 쓰게 하고, 후보를 목록으로 싣는다", () => {
      const related: NeighborConcept[] = [
        { slug: "paged-attention", name: "PagedAttention", sharedPapers: 3 },
        { slug: "rope", name: "RoPE", sharedPapers: 1 },
      ];
      const p = buildEnrichPrompt({ target: target(), excerpts: [], related });
      expect(p).toContain("# 관련 개념 후보");
      expect(p).toContain("- paged-attention (PagedAttention) — 논문 3편 공유");
      expect(p).toContain("- rope (RoPE) — 논문 1편 공유");
      expect(p).toContain("목록에 있는 slug만");
      expect(p).toContain("새로 만들어 붙이지 마라");
    });

    it("후보가 없으면 그 사실을 말하고 답을 알려 준다(빈손을 감추지 않는다 — 빈 related면 not_found)", () => {
      const p = buildEnrichPrompt({ target: target(), excerpts: [] });
      expect(p).toContain("(없음 — 같은 논문을 공유하는 개념이 없다");
      expect(p).toContain("related 절은 not_found가 맞는 답이다");
    });

    it("후보 목록은 프롬프트 재료일 뿐 — 발췌 규칙·no_change 허가는 그대로다", () => {
      const p = buildEnrichPrompt({
        target: target(), excerpts: [], related: [{ slug: "x", name: "X", sharedPapers: 1 }],
      });
      expect(p).toContain("정상적이고 흔한 답이다");
      expect(p).toContain("길이를 채우려 하지 마라");
    });

    // 🔴 수정 라운드 1 m — 규칙·후보 블록의 게이트는 askKeys가 아니라 **openKeys**다. 잠근 절의
    // 규칙과 재료만 남으면, 출력 형식에서 뺀 절을 두고 "이것도 답하라"는 신호를 되돌려 준다
    // (잠긴 절을 출력에서 빼는 규율의 나머지 반쪽).
    it("🔴 잠긴 절의 규칙·후보 블록은 아예 빠진다 — 출력에서 뺀 절을 규칙으로 되부르지 않는다", () => {
      const locked = {
        history: row("내가 쓴 역사", new Date("2026-08-01")),
        related: row("내가 쓴 관련 개념", new Date("2026-08-01")),
      };
      const p = buildEnrichPrompt({
        target: target({ sections: locked }),
        excerpts: [],
        related: [{ slug: "paged-attention", name: "PagedAttention", sharedPapers: 3 }],
      });
      expect(p).not.toContain("history 절만은");
      expect(p).not.toContain("# 관련 개념 후보");
      expect(p).not.toContain("paged-attention");
      // 열린 두 절의 규칙·문구는 그대로다.
      expect(p).toContain("근거는 셋뿐이다");
      expect(formatLine(p)).toContain('"definition"');
      expect(formatLine(p)).toContain('"usage"');
    });
  });

  // 2026-12-02 사용자 "1, 2번 개선해주고" — 검토했는데 정의가 빈 388개(개념 222 · 분야 35 · 벤치마크 131): 388개 모두 마지막 회차에 모델이
  // 정의 칸에 직접 no_change로 답했다(파싱실패 0). 빈 칸을 "재료가 없으면 만들지 않아도 된다"로 보이고 모든 칸에 no_change를 허락한 탓 —
  // 저자·기관 프로필에서 고친 것과 같은 결함이라 같은 안내·같은 출력 꼴 한 벌(EMPTY_SECTION_NOTE · sectionAnswerSchema)을 쓴다.
  describe("빈 절 — 본문 또는 not_found(프로필 회차와 한 벌)", () => {
    const filled = { definition: row("정의 본문"), usage: row("쓰임 본문") };

    it("빈 절은 공용 빈 칸 안내 · 출력 꼴 `본문 | not_found` — 글이 있는 절만 `본문 | no_change`", () => {
      const p = buildEnrichPrompt({ target: target({ sections: filled }), excerpts: [sectionEx] });
      expect(p).toContain(`## history — ${ENRICH_SECTION_LABELS.method.history}\n${EMPTY_SECTION_NOTE}`);
      expect(p).toContain(`## related — ${ENRICH_SECTION_LABELS.method.related}\n${EMPTY_SECTION_NOTE}`);
      expect(p).not.toContain("만들지 않아도 된다");
      for (const k of ["definition", "usage"]) expect(formatLine(p)).toContain(sectionAnswerSchema(k, false));
      for (const k of ["history", "related"]) expect(formatLine(p)).toContain(sectionAnswerSchema(k, true));
      expect(sectionAnswerSchema("history", true)).toBe('"history": {"text": string, "reason": string} | {"not_found": string}');
      expect(sectionAnswerSchema("usage", false)).toBe('"usage": {"text": string, "reason": string} | "no_change"');
    });

    it("규칙 문장이 빈 절의 예외를 말한다 — 빈 절에 no_change를 받지 않는다 · 마지막 줄도", () => {
      const p = buildEnrichPrompt({ target: target(), excerpts: [sectionEx] });
      expect(p).toContain("아직 비어 있는 절은 바꿀 글이 없으니 no_change가 아니다");
      expect(p).toContain("글이 있는 절은 전부 no_change여도 된다");
      expect(p.trim().split("\n").at(-1)).toBe('이제 위 출력 형식의 JSON만 출력하라. 바꿀 것이 없는 절은 "no_change"다 — 빈 절은 본문 또는 not_found.');
    });

    it("관련 개념 후보가 없을 때 related의 답 — 빈 칸이면 not_found · 글이 있으면 no_change", () => {
      expect(buildEnrichPrompt({ target: target(), excerpts: [] })).toContain("related 절은 not_found가 맞는 답이다");
      const p = buildEnrichPrompt({ target: target({ sections: { related: row("관련 본문") } }), excerpts: [] });
      expect(p).toContain("related 절은 no_change가 맞는 답이다");
    });
  });

  // 벤치마크 변형(벤치마크 엔티티 Task 5). kind가 benchmark면 명사·절 질문이 바뀌고 links·hfId 수집
  // 지시(웹 검색)가 붙는다. 개념·분야 프롬프트는 **바이트 불변**이어야 한다 — 위 기존 단언 전부가 그
  // 절반이고, 마지막 부정 단언이 나머지 절반이다(벤치마크 재료가 그쪽 프롬프트로 새면 빨개진다).
  describe("벤치마크 변형", () => {
    const bench = (over: Partial<EnrichTarget> = {}): EnrichTarget =>
      target({ kind: "benchmark", slug: "humaneval", name: "HumanEval", cwcDescription: null, ...over });

    it("명사가 '벤치마크'다", () => {
      const p = buildEnrichPrompt({ target: bench(), excerpts: [] });
      expect(p).toContain("# 벤치마크: HumanEval");
      expect(p).not.toContain("# 분야:");
      expect(p).not.toContain("# 개념:");
    });

    it("절 질문이 측정(definition)·용도와 성적(usage)을 묻는다", () => {
      const p = buildEnrichPrompt({ target: bench(), excerpts: [] });
      expect(p).toContain("무엇을 어떻게 측정하는가");
      expect(p).toContain("어느 논문이 어떤 용도·성적으로");
    });

    // 🔴 수정 라운드 1 M1 — related만은 kind 변형을 따라가지 않는다. 후보 목록(collectRelatedConcepts)이
    // methods만 모으므로 라벨이 "가까운 벤치마크"를 물으면 프롬프트가 자기 재료와 모순되고, LLM은
    // 목록에 없는 벤치마크 slug를 지어낼 수밖에 없다(스펙 §4 related = "관련 개념과 차이").
    it("🔴 related 절만은 벤치마크에서도 **개념**을 묻는다 — 후보 목록과 어휘가 같아야 한다", () => {
      const p = buildEnrichPrompt({ target: bench(), excerpts: [] });
      expect(p).toContain(`## related — ${ENRICH_SECTION_LABELS.benchmark.related}`);
      expect(ENRICH_SECTION_LABELS.benchmark.related).toContain("가까운 개념과 무엇이 다른가");
      expect(ENRICH_SECTION_LABELS.benchmark.related).toContain("서재 개념 slug만");
      expect(ENRICH_SECTION_LABELS.benchmark.related).not.toContain("가까운 벤치마크");
      // 그래도 두 표는 별개 객체다 — 개념 쪽 문구를 고쳐도 벤치마크가 따라가지 않는다(층 분리).
      expect(ENRICH_SECTION_LABELS.benchmark).not.toBe(ENRICH_SECTION_LABELS.method);
    });

    it("웹 검색 links 지시 — SSOT kind 전부·reason 필수·추측 URL 금지·빈 배열 허용·hfId 예시", () => {
      const p = buildEnrichPrompt({ target: bench(), excerpts: [] });
      expect(p).toContain("WebSearch");
      // kind(라벨) 나열이 SSOT에서 파생됨 — schema에 kind가 늘면 여기서 빨개진다(어휘 두 벌 방지).
      for (const k of BENCHMARK_LINK_KINDS) expect(p).toContain(`${k}(`);
      expect(p).toContain("추측 URL 금지");
      expect(p).toContain("reason 없는 항목은 버려진다");
      expect(p).toContain("links는 빈 배열");
      expect(p).toContain("openai/humaneval"); // hfId 형식 예시
    });

    it("출력 형식에 links·hfId 스키마가 실린다(kind 어휘도 SSOT에서)", () => {
      const line = formatLine(buildEnrichPrompt({ target: bench(), excerpts: [] }));
      expect(line).toContain('"links"');
      expect(line).toContain('"hfId"');
      for (const k of BENCHMARK_LINK_KINDS) expect(line).toContain(`"${k}"`);
    });

    // 10-04 — 인입은 비어 있을 때만 채우므로, links·hfId가 이미 찬 벤치마크에게 검색을 시키면 결과가 버려진다.
    // 호출자(runEnrich)가 benchmarkLinkSearch: false를 주면 지시 문단과 출력 스키마 두 칸이 **함께** 빠진다 — 절은 그대로 묻는다.
    it("benchmarkLinkSearch: false면 links 지시·출력 스키마가 빠지고 절 질문·명사·CWC 문구는 그대로다", () => {
      const p = buildEnrichPrompt({ target: bench(), excerpts: [], benchmarkLinkSearch: false });
      expect(p).not.toContain("WebSearch");
      expect(p).not.toContain("추측 URL 금지");
      expect(p).not.toContain("hfId");
      const line = formatLine(p);
      expect(line).not.toContain('"links"');
      for (const k of ENRICH_SECTION_KEYS) expect(line).toContain(`"${k}"`);
      expect(p).toContain("# 벤치마크: HumanEval");
      expect(p).toContain("무엇을 어떻게 측정하는가");
      expect(p).toContain("벤치마크에는 CWC 원문 층이 없다");
      // 기본값(미지정)과 true는 같은 프롬프트다 — 기존 호출자는 한 글자도 안 바뀐다.
      expect(buildEnrichPrompt({ target: bench(), excerpts: [], benchmarkLinkSearch: true }))
        .toBe(buildEnrichPrompt({ target: bench(), excerpts: [] }));
    });

    it("benchmarkLinkSearch는 개념·분야 프롬프트를 바꾸지 않는다(무시된다)", () => {
      for (const flag of [true, false]) {
        expect(buildEnrichPrompt({ target: target(), excerpts: [], benchmarkLinkSearch: flag }))
          .toBe(buildEnrichPrompt({ target: target(), excerpts: [] }));
      }
    });

    it("벤치마크에는 CWC 원문 층이 없다고 정직하게 말한다(분야의 '설명이 없다' 문구를 빌리지 않는다)", () => {
      const p = buildEnrichPrompt({ target: bench(), excerpts: [] });
      expect(p).toContain("벤치마크에는 CWC 원문 층이 없다");
    });

    it("🔴 개념·분야 프롬프트에는 벤치마크 재료가 한 글자도 없다(바이트 불변의 부정+긍정 단언)", () => {
      // cwcDescription: null 변형이 있는 이유: cwc 폴백 갈래가 kind 삼항을 품고 있어(벤치마크는
      // "CWC 원문 층이 없다"로 갈린다) 그 갈래를 개념·분야에서도 실행시켜야 문구 미유입이 단언된다.
      const conceptish = [
        target(),
        target({ cwcDescription: null }),
        target({ kind: "task", slug: "s", name: "S" }),
        target({ kind: "task", slug: "s", name: "S", cwcDescription: null }),
      ];
      for (const t of conceptish) {
        const p = buildEnrichPrompt({ target: t, excerpts: [] });
        // 긍정 단언 — 개념·분야의 절 질문 원문이 그대로 산다. 부정 단언만으로는 절 라벨이 벤치마크
        // 질문으로 통째로 바뀌는 뮤턴트를 못 잡는다(금지어 4종이 그 라벨 원문과 한 글자도 안 겹친다).
        // 절이 넷이 된 뒤(T8)로는 라벨 표에서 파생한다 — 문구의 단일 원천은 ENRICH_SECTION_LABELS이고
        // 여기서 리터럴을 다시 적으면 어휘가 두 벌이 된다. 동결되는 것은 이제 "프롬프트 바이트"가 아니라
        // **벤치마크 재료의 미유입**이다(d2-0은 절 확장으로 올렸다 — 위 버전 핀 주석).
        for (const k of ENRICH_SECTION_KEYS) expect(p).toContain(ENRICH_SECTION_LABELS.method[k]);
        expect(p).not.toContain("links");
        expect(p).not.toContain("WebSearch");
        expect(p).not.toContain("hfId");
        expect(p).not.toContain("벤치마크");
      }
    });
  });
});

// ── 저자 사이클 §6 — ENRICH_NOUN·ENRICH_SECTION_LABELS export 승격(V 저자 검증기 프롬프트가 같은 표를 쓴다)
describe("ENRICH_SECTION_LABELS.author — 단일 원천·기존 3종 바이트 불변", () => {
  it("author 표는 AUTHOR_SECTION_LABEL 그 객체이고, method·task는 여전히 한 벌·문구 그대로", () => {
    expect(ENRICH_SECTION_LABELS.author).toBe(AUTHOR_SECTION_LABEL);
    expect(AUTHOR_SECTION_LABEL.definition).toBe("누구인가(소속·직위·연구 분야·경력 — 공개 학술 프로필 범위, 사생활 배제)");
    // usage 질문(2026-11-27 — 머리 끝 칸에 그대로 선다): 옛 "내 서재에서의 궤적(어느 논문에 어떤 위치로, 시기·주제 흐름)"은 논문을 해마다 늘어놓게 했다.
    expect(AUTHOR_SECTION_LABEL.usage).toBe("내 서재에서 — 서재 논문으로 본 이 사람의 연구 줄기와 대표 논문, 그 안에서 맡은 자리");
    expect(ENRICH_SECTION_LABELS.method).toBe(ENRICH_SECTION_LABELS.task);
    expect(ENRICH_SECTION_LABELS.method.definition).toBe("무엇인가(화면에서 CWC 원문을 대체하는 자리)");
    expect(ENRICH_NOUN.author).toBe("저자");
    expect(ENRICH_NOUN.method).toBe("개념");
  });
});

// ── 기관 사이클 §9 — ENRICH_SECTION_LABELS.institution 단일 원천(V 기관 검증기 프롬프트가 같은 표를 쓴다 — T4).
// 화면용 짧은 형(SECTION_LABEL_BY_KIND.institution)은 층이 달라 별개 객체다 — 저자 AUTHOR_SECTION_LABEL 관례(D15).
describe("ENRICH_SECTION_LABELS.institution — 단일 원천·기존 4종 무변", () => {
  it("institution 표는 INSTITUTION_SECTION_LABEL 그 객체 · 명사 '기관' · author·method 칸은 그대로", () => {
    expect(ENRICH_SECTION_LABELS.institution).toBe(INSTITUTION_SECTION_LABEL);
    expect(INSTITUTION_SECTION_LABEL.definition).toBe("어떤 곳인가(설립·상위 조직·연구 분야·대표 그룹 — 공개 정보 범위)");
    // 옛 "내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)" — 해마다 편수·영역 분류명(잔여)을 늘어놓게 했다(2026-11-27 실측 기관 글 92편 중 88편에 내부 말).
    expect(INSTITUTION_SECTION_LABEL.usage).toBe("내 서재에서 — 서재 논문으로 본 이 기관의 연구 줄기와 대표 논문·사람");
    expect(ENRICH_NOUN.institution).toBe("기관");
    expect(ENRICH_SECTION_LABELS.author).toBe(AUTHOR_SECTION_LABEL);
    expect(ENRICH_SECTION_LABELS.method).toBe(ENRICH_SECTION_LABELS.task);
  });
});

// 내 서재에서 글의 규율 한 자리(2026-11-27 — 사용자 "업데이트 되어도 파편화되지 않게" · 저자·기관 페이지 머리 끝 칸에 그대로 선다).
// 실측: 기관 글 92편 중 88편에 내부 말(유입 71 · 유출 73 · 잔여 64 · 로컬 53 …) · 보통 650자 · 머리와 다른 범위의 수(Harvard 글 "논문 6편" ↔ 머리 "8편").
describe("LIBRARY_PROSE_RULE_LINES — 내 서재에서 글 규율(저자·기관 검증기 프로필 프롬프트 둘이 같은 줄)", () => {
  it("짧게(3~5문장) · 수와 해마다 목록을 늘어놓지 않는다(블록이 보인다) · 화면에 쓰지 않는 말 목록", () => {
    const all = LIBRARY_PROSE_RULE_LINES.join("\n");
    expect(all).toContain("3~5문장");
    expect(all).toContain("페이지의 막대·목록·표가 보인다");
    // 서재 재료만(2026-11-27 — 저자 첫 프로필 회차엔 이 줄이 없어 437편 중 18편이 홈페이지·S2·소속 페이지를 함께 달았다. 기관은 92편 전부 서재 논문만).
    expect(all).toContain("출처 괄호는 (서재 논문)뿐이다");
    expect(all).toContain("소개(definition)의 몫이다");
    for (const w of ["로컬", "궤적", "유입", "유출", "잔여", "영역 분류", "첫 쪽", "바이라인"]) expect(LIBRARY_PROSE_AVOID_WORDS).toContain(w);
    for (const w of LIBRARY_PROSE_AVOID_WORDS) expect(all).toContain(w);
  });
});

// 짧은 회차(내 서재에서만 다시 쓰기)가 쓰던 판정·문구 기호는 걷었다(2026-12-06 멈춤 — 호출 종류 설계 §4). 규율 줄(LIBRARY_PROSE_RULE_LINES)은 프로필 프롬프트가 쓴다.
describe("내 서재에서 짧은 회차 기호 — 더 내보내지 않는다", () => {
  it("libraryProseProblems · libraryRoundWhy · libraryRoundNoChangeLine · libraryRoundSchema가 없다", async () => {
    const m = await import("@/notes/prompts");
    for (const k of ["libraryProseProblems", "libraryRoundWhy", "libraryRoundNoChangeLine", "libraryRoundSchema"]) expect(m).not.toHaveProperty(k);
  });
});
