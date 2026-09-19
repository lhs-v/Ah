import { describe, it, expect } from "vitest";
import { NOTE_SECTIONS, parsePassAOutput, parsePassBOutput, getNoteSummary, noteSectionElementId, type NoteSections } from "@/notes/types";

describe("notes/types", () => {
  it("섹션 키 11종·한국어 라벨·그룹을 노출한다", () => {
    expect(NOTE_SECTIONS).toHaveLength(11);
    // H-1e C+D: group 필드 추가(서사 4단계). background는 motivation(왜) 그룹.
    expect(NOTE_SECTIONS[0]).toEqual({ key: "background", label: "연구 배경·동기", group: "motivation" });
  });

  it("parsePassAOutput: 정상 JSON을 NoteSections+NoteSignals로 파싱한다", () => {
    const raw = JSON.stringify({
      sections: {
        background: { md: "GPT 이후 **scaling law** 탐구.", anchors: [{ quote: "scaling laws" }], status: "ok" },
      },
      signals: { concepts: ["scaling law"], methods: ["transformer"], problems: ["장문 일반화"] },
    });
    const out = parsePassAOutput(raw);
    expect(out.sections.background.status).toBe("ok");
    expect(out.signals.concepts).toEqual(["scaling law"]);
    // 미제출 섹션은 na로 채워진다(§2 정직 표기 — 누락≠오류)
    expect(out.sections.limitations.status).toBe("na");
  });

  it("parsePassAOutput: 최상위 summary(md+anchors)를 파싱한다(h1-4 리드 요약)", () => {
    const raw = JSON.stringify({
      summary: { md: "이 논문은 **scaling law**를 실증한다.", anchors: [{ quote: "scaling laws" }, { quote: "" }] },
      sections: { background: { md: "본문.", anchors: [], status: "ok" } },
      signals: {},
    });
    const out = parsePassAOutput(raw);
    expect(out.summary.md).toBe("이 논문은 **scaling law**를 실증한다.");
    // 앵커는 quote만 파싱(page/verified는 검증 단계에서), 빈 quote는 걸러진다
    expect(out.summary.anchors).toEqual([{ quote: "scaling laws", page: null, verified: false }]);
  });

  it("parsePassAOutput: summary 없으면 빈 md·빈 anchors로 안전 파싱한다(구 노트 하위호환)", () => {
    const raw = JSON.stringify({ sections: {}, signals: {} });
    const out = parsePassAOutput(raw);
    // D-1 Task 3: status도 기본 ok로 채워진다(폴백이라도 12키 균일 순회를 위해 shape은 갖춘다).
    expect(out.summary).toEqual({ md: "", anchors: [], status: "ok" });
  });

  it("parsePassAOutput: summary가 문자열 등 이상형이면 빈값으로 폴백한다(LLM 출력 불신)", () => {
    const raw = JSON.stringify({ summary: "그냥 문자열", sections: {}, signals: {} });
    const out = parsePassAOutput(raw);
    expect(out.summary).toEqual({ md: "", anchors: [], status: "ok" });
  });

  it("parsePassAOutput: 코드펜스 감싼 JSON도 허용, 깨진 JSON은 throw", () => {
    expect(parsePassAOutput("```json\n{\"sections\":{},\"signals\":{}}\n```").sections.background.status).toBe("na");
    expect(() => parsePassAOutput("not json")).toThrow();
  });

  it("parsePassAOutput: 명시적 na는 md가 있어도 존중한다(정직 표기 우회 방지 — 최종 리뷰 Issue 3)", () => {
    const raw = JSON.stringify({
      sections: { use_cases: { md: "본문에 해당 서술 없음", anchors: [], status: "na" } },
      signals: {},
    });
    expect(parsePassAOutput(raw).sections.use_cases.status).toBe("na");
  });

  it("getNoteSummary: 저장된 sections._summary를 꺼낸다", () => {
    const sections = { _summary: { md: "리드.", anchors: [{ quote: "q", page: 1, verified: true }] } } as unknown as NoteSections;
    expect(getNoteSummary(sections)).toEqual({ md: "리드.", anchors: [{ quote: "q", page: 1, verified: true }], status: "ok" });
  });

  it("getNoteSummary: 구 노트(_summary 없음)·빈 md는 null 반환(하위호환 — 리드 블록 미표시)", () => {
    // 구 노트: sections에 _summary 키 자체가 없다
    expect(getNoteSummary({ background: { md: "x", anchors: [], status: "ok" } } as unknown as NoteSections)).toBeNull();
    // 빈 md는 그릴 게 없으니 null
    expect(getNoteSummary({ _summary: { md: "", anchors: [] } } as unknown as NoteSections)).toBeNull();
  });

  // D-1 Task 3: _summary 스키마 대칭 — 11섹션의 status(ok/insufficient/na)와 어휘 통일(na는 요약에 부적합해 제외).
  it("parsePassAOutput: summary에도 status를 부여한다(기본 ok — 5편 리뷰 지적: 정직 표기 경로 부재)", () => {
    const raw = JSON.stringify({
      summary: { md: "이 논문은 **scaling law**를 실증한다.", anchors: [{ quote: "scaling laws" }] },
      sections: { background: { md: "본문.", anchors: [], status: "ok" } },
      signals: {},
    });
    expect(parsePassAOutput(raw).summary.status).toBe("ok");
  });

  it("parsePassAOutput: summary status가 명시적으로 insufficient면 존중한다(본문 근거 부족 정직 표기)", () => {
    const raw = JSON.stringify({
      summary: { md: "근거가 부족한 요약.", anchors: [], status: "insufficient" },
      sections: { background: { md: "본문.", anchors: [], status: "ok" } },
      signals: {},
    });
    expect(parsePassAOutput(raw).summary.status).toBe("insufficient");
  });

  it("getNoteSummary: status를 통과시킨다(기본값 ok — status 없는 구 노트 하위호환)", () => {
    const withStatus = { _summary: { md: "리드.", anchors: [], status: "insufficient" } } as unknown as NoteSections;
    expect(getNoteSummary(withStatus)?.status).toBe("insufficient");
    // 구 노트: _summary는 있으나 status 필드 자체가 없다 → ok로 간주(12키 균일 순회를 위한 기본값)
    const noStatus = { _summary: { md: "리드.", anchors: [] } } as unknown as NoteSections;
    expect(getNoteSummary(noStatus)?.status).toBe("ok");
  });

  it("noteSectionElementId: 개요 섹션 DOM id 계약(note-sec-{key})", () => {
    // note-view의 부여 규칙과 PDF→개요 역점프의 대상이 이 함수를 공유해 드리프트를 막는다.
    expect(noteSectionElementId("framework")).toBe("note-sec-framework");
    expect(noteSectionElementId("background")).toBe("note-sec-background");
  });

  it("parsePassBOutput: 제안 배열을 파싱하고 빈 근거는 걸러낸다", () => {
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "LLM 사전학습", quotes: ["language model pretraining"] }, // 구 키 — 무시된다(T6·§5)
      taskLinks: [{ slug: "language-modelling", reason: "", quotes: [] }],
      conceptLinks: [{ slug: "scaling-law", isNew: false, reason: "핵심 주제", quotes: ["scaling laws"] }],
    });
    const out = parsePassBOutput(raw);
    expect(out.taskLinks).toHaveLength(0); // 근거 없는 제안은 버린다(블랙박스 금지)
    expect(out.conceptLinks[0].slug).toBe("scaling-law");
    expect(out.droppedOverCap).toBe(0);
  });

  // 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6) — conceptLinks와 완전 동형: 같은 toProposal 판정이라
  // quotes가 없어도 reason이 있으면 생존하고(근거=reason), 둘 다 없으면 드롭된다.
  it("parsePassBOutput: benchmarkLinks 채널 — 개념과 동형(근거 판정·키 부재는 [] 하위호환)", () => {
    const raw = JSON.stringify({
      areaSuggest: null, taskLinks: [], conceptLinks: [],
      benchmarkLinks: [
        { slug: "aime-2024", reason: "수학 벤치마크로 평가", quotes: ["evaluated on AIME 2024"], isNew: false },
        { slug: "quote-less", reason: "근거 한 줄만", quotes: [] }, // quotes 없어도 reason으로 생존(개념 동형)
        { slug: "no-evidence", reason: "", quotes: [] }, // 근거 전무 — 드롭
      ],
    });
    const out = parsePassBOutput(raw);
    expect(out.benchmarkLinks.map((b) => b.slug)).toEqual(["aime-2024", "quote-less"]);
    expect(out.benchmarkLinks[0].isNew).toBe(false);
    expect(out.benchmarkLinks[1].quotes).toEqual([]);
    // 구 출력(h1-5 이전)엔 benchmarkLinks 키 자체가 없다 — 빈 배열 착지(하위호환·재파싱 안전)
    const old = parsePassBOutput(JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [] }));
    expect(old.benchmarkLinks).toEqual([]);
  });
});

import { sanitizeJsonEscapes } from "@/notes/types";
describe("LLM JSON 관용 파싱(H-1e 실사고)", () => {
  it("유효하지 않은 이스케이프(\에·\_)가 든 md도 파싱된다", () => {
    const raw = '{"sections":{"background":{"md":"Appendix B\에 제공","anchors":[],"status":"ok"}},"signals":{}}';
    const out = parsePassAOutput(raw);
    expect(out.sections.background.md).toBe("Appendix B에 제공");
  });
  it("sanitizeJsonEscapes: 유효 이스케이프는 보존, 비허용은 백슬래시 제거", () => {
    expect(sanitizeJsonEscapes('a\nb')).toBe('a\nb'); // \n 보존
    expect(sanitizeJsonEscapes('a\에b')).toBe('a에b'); // \에 → 에
    expect(sanitizeJsonEscapes('x\alpha')).toBe('xalpha'); // \a 비허용
  });
  it("정상 JSON은 정리 없이 그대로 파싱(회귀 없음)", () => {
    expect(parsePassAOutput('{"sections":{},"signals":{}}').sections.background.status).toBe("na");
  });
});
