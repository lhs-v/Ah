import { describe, it, expect } from "vitest";
import { buildPassAPrompt, buildPassBPrompt, buildSectionsDigest, PASS_A_VERSION, PASS_B_VERSION } from "@/notes/prompts";
import type { NoteSections } from "@/notes/types";

describe("prompts", () => {
  it("PASS_A_VERSION·PASS_B_VERSION은 둘 다 h1-4에서 출발한다(기존 노트가 그 값으로 기록됨)", () => {
    expect(PASS_A_VERSION).toBe("h1-4");
    expect(PASS_B_VERSION).toBe("h1-4");
  });
  it("Pass A: 용어 보존·JSON-only·섹션 키·원문·이웃이 프롬프트에 들어간다", () => {
    const p = buildPassAPrompt({
      title: "Scaling Laws",
      context: "본문본문",
      fact: { neighbors: [{ title: "GPT-3", year: "2020-05", relation: "cited_by" }] },
    });
    for (const s of ["연구 용어", "JSON", "background", "limitations", "본문본문", "GPT-3", "cited_by"])
      expect(p).toContain(s);
    expect(p).toContain("본문에 없으면"); // 날조 금지 지시(§2)
  });
  it("Pass A(h1-4): 리드 요약·표 원본번호·화자 구분·데이터셋 정형화 지시가 들어간다", () => {
    const p = buildPassAPrompt({ title: "T", context: "c", fact: { neighbors: [] } });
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
  it("Pass B: 체계 목록·거절 피드·제안 JSON 형식이 들어간다", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: ["scaling law"], methods: [], problems: [] },
      sectionsDigest: "핵심 문제: 장문 일반화",
      system: {
        areas: [{ slug: "lm", name: "NLP·LLM" }],
        taskSlugs: ["language-modelling"],
        conceptSlugs: ["attention"],
        rejectedRecent: [{ kind: "note_area_suggest", slug: "vision" }],
        linkedTaskSlugs: [],
        linkedConceptSlugs: [],
      },
    });
    for (const s of ["lm", "language-modelling", "attention", "vision", "재상정하지", "areaSuggest"]) expect(p).toContain(s);
  });
  it("Pass B(A-2·§1): 이미 연결된 task/concept 목록을 '재제안 금지' 문구로 주입한다", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: [], methods: [], problems: [] },
      sectionsDigest: "d",
      system: {
        areas: [], taskSlugs: ["t-new"], conceptSlugs: ["c-new"], rejectedRecent: [],
        linkedTaskSlugs: ["t-linked"], linkedConceptSlugs: ["c-linked"],
      },
    });
    expect(p).toContain("재제안 금지");
    expect(p).toContain("t-linked");
    expect(p).toContain("c-linked");
  });
});

// buildSectionsDigest — Pass B 입력 요약(섹션별 첫 200자). 러너가 Pass A 직후 만들던 것을 순수 함수로
// 뽑아, `--pass b`(저장된 노트로 B만 재실행)가 **같은 함수**를 쓰게 한다. 아래 테스트는 그 산출 형식을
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
