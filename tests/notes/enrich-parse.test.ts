import { describe, it, expect } from "vitest";
import { parseEnrichOutput, parseLinks, parseBenchmarkLinks } from "@/notes/types";
import { SECTION_KEYS } from "@/db/schema";

// parseEnrichOutput — Pass D 출력(절별 {text,reason} 또는 "no_change") 읽기.
//
// Pass A/B 파서와 **어긋나는 계약이 하나** 있다: 이쪽은 던지지 않는다. 근거는 인입(Task 7)의 단일 출구
// 원칙이다 — 어떤 경로로 끝나든 entity_revisions에 그 회차의 reviewedPaperIds가 남아야 기준선이
// 갱신되고 게이트가 수렴한다. 파서가 던지면 러너가 인입을 건너뛰고, 그 개념은 매 회차 후보로 돌아온다.
//
// kind 파라미터(벤치마크 엔티티 Task 5): links·hfId는 **benchmark 출력에만** 있는 필드라 파서가
// 대상 kind를 알아야 한다 — 개념·분야 출력에 온 links는 프롬프트가 요구한 적 없는 창작이라 무시(관용).
const EMPTY = { definition: null, history: null, usage: null, related: null, links: null, hfId: null };

describe("parseEnrichOutput", () => {
  it("no_change를 절별로 읽는다", () => {
    const out = parseEnrichOutput('{"definition":"no_change","usage":{"text":"쓰임","reason":"새 논문 2편"}}', "method");
    expect(out.definition).toBe("no_change");
    expect(out.usage).toEqual({ text: "쓰임", reason: "새 논문 2편" });
  });

  it("빈 응답·알 수 없는 키·깨진 JSON은 예외 없이 null로 착지한다", () => {
    expect(parseEnrichOutput("{}", "method")).toEqual(EMPTY);
    expect(parseEnrichOutput('{"definiton":"no_change","note":"오타 키"}', "method")).toEqual(EMPTY);
    expect(parseEnrichOutput("", "method")).toEqual(EMPTY);
    expect(parseEnrichOutput("{ 이건 JSON이 아니다 ", "method")).toEqual(EMPTY);
    expect(parseEnrichOutput("no_change", "method")).toEqual(EMPTY); // JSON이 아예 아님
    expect(parseEnrichOutput('{"definition":["배열은 절 제안이 아니다"]}', "method")).toEqual(EMPTY);
  });

  it("본문이 비었거나 reason이 없는 제안은 버린다(근거 없는 변경 금지)", () => {
    expect(parseEnrichOutput('{"definition":{"text":"   ","reason":"이유"}}', "method").definition).toBeNull();
    expect(parseEnrichOutput('{"definition":{"text":"본문"}}', "method").definition).toBeNull();
    expect(parseEnrichOutput('{"usage":{"text":"본문","reason":"  "}}', "method").usage).toBeNull();
  });

  it("잠긴 절에 값이 와도 파서는 통과시킨다(버리는 책임은 인입에 있다)", () => {
    const out = parseEnrichOutput('{"definition":{"text":"덮어쓰기 시도","reason":"근거"},"usage":"no_change"}', "method");
    expect(out.definition).toEqual({ text: "덮어쓰기 시도", reason: "근거" });
    expect(out.usage).toBe("no_change");
  });

  it("코드펜스·전후 잡담을 관용한다(Pass A/B와 같은 추출 규칙)", () => {
    const raw = '알겠습니다:\n```json\n{"definition":"no_change","usage":"no_change"}\n```\n이상입니다.';
    expect(parseEnrichOutput(raw, "method")).toEqual({ ...EMPTY, definition: "no_change", usage: "no_change" });
  });

  it("text·reason의 앞뒤 공백은 다듬는다", () => {
    expect(parseEnrichOutput('{"usage":{"text":" 본문 ","reason":" 이유 "}}', "method").usage).toEqual({
      text: "본문",
      reason: "이유",
    });
  });

  it("파서는 kind와 무관하게 절 어휘 전량을 읽는다 — 좁히는 일은 인입의 몫이다(키 집합의 '천장')", () => {
    // 이 파일(notes/types.ts)은 클라 번들에 실려 kind 표(entity-kind-tables.ts — drizzle 테이블 실물을
    // 든 서버 모듈)를 값으로 import할 수 없다. 그래서 관용 파서 + 인입의 부분집합 슬라이스라는 조합이
    // 계약이고(T1), EnrichOutput의 Partial은 "물어본 절의 집합"을 **보장하지 않는다**는 표시다.
    // 파서를 kind별로 좁히려는 변경은 여기서 멈춘다 — 좁히려면 이 파일이 서버 전용이 되어야 한다.
    const raw = JSON.stringify({
      definition: "no_change", history: { text: "2022년 제안", reason: "첫 보강" },
      usage: "no_change", related: "no_change",
    });
    for (const kind of ["method", "author"] as const) {
      const out = parseEnrichOutput(raw, kind);
      expect(Object.keys(out).filter((k) => k !== "links" && k !== "hfId").sort()).toEqual([...SECTION_KEYS].sort());
      expect(out.history).toEqual({ text: "2022년 제안", reason: "첫 보강" });
    }
  });
});

// links·hfId(벤치마크 엔티티 Task 5) — benchmark 출력 전용. reason 없는 링크를 버리는 것은
// Pass B의 quotes 근거 강제(toProposal)와 동형이고, kind는 schema의 BENCHMARK_LINK_KINDS(SSOT) 밖이면
// 버린다. url은 http(s)만 — LLM이 상대경로·프로토콜 생략·비웹 스킴을 지어내는 것을 여기서 막는다.
describe("parseEnrichOutput — benchmark links·hfId", () => {
  const BASE = '"definition":"no_change","usage":"no_change"';

  it("kind가 benchmark면 links·hfId를 읽는다", () => {
    const out = parseEnrichOutput(
      `{${BASE},"links":[{"kind":"hf","url":"https://huggingface.co/datasets/openai/humaneval","reason":"HF 공식 dataset"}],"hfId":"openai/humaneval"}`,
      "benchmark",
    );
    expect(out.links).toEqual([
      { kind: "hf", url: "https://huggingface.co/datasets/openai/humaneval", reason: "HF 공식 dataset" },
    ]);
    expect(out.hfId).toBe("openai/humaneval");
  });

  it("🔴 reason 없는 링크 항목은 버린다(근거 없는 링크 금지 — quotes 강제와 동형)", () => {
    const out = parseEnrichOutput(
      `{${BASE},"links":[` +
        '{"kind":"github","url":"https://github.com/openai/human-eval"},' +
        '{"kind":"official","url":"https://example.com","reason":"  "},' +
        '{"kind":"paper","url":"https://arxiv.org/abs/2107.03374","reason":"원 논문 arXiv"}]}',
      "benchmark",
    );
    expect(out.links).toEqual([{ kind: "paper", url: "https://arxiv.org/abs/2107.03374", reason: "원 논문 arXiv" }]);
  });

  it("url이 http(s)가 아니면 버린다(상대경로·프로토콜 생략·비웹 스킴 차단)", () => {
    const mk = (url: string) => `{${BASE},"links":[{"kind":"official","url":${JSON.stringify(url)},"reason":"r"}]}`;
    expect(parseEnrichOutput(mk("ftp://example.com"), "benchmark").links).toEqual([]);
    expect(parseEnrichOutput(mk("huggingface.co/datasets/x"), "benchmark").links).toEqual([]);
    expect(parseEnrichOutput(mk("javascript:alert(1)"), "benchmark").links).toEqual([]);
    expect(parseEnrichOutput(mk(" https://example.com/x "), "benchmark").links).toEqual([
      { kind: "official", url: "https://example.com/x", reason: "r" }, // 공백은 다듬는다
    ]);
  });

  it("kind가 SSOT(BENCHMARK_LINK_KINDS) 밖이면 버린다 — 프로토타입 키도 통과 못 한다", () => {
    const out = parseEnrichOutput(
      `{${BASE},"links":[` +
        '{"kind":"leaderboard","url":"https://example.com","reason":"r"},' +
        '{"kind":"toString","url":"https://example.com","reason":"r"}]}',
      "benchmark",
    );
    expect(out.links).toEqual([]);
  });

  it("links 키가 없거나 배열이 아니면 null — []('탐색했는데 못 찾음')와 갈린다", () => {
    expect(parseEnrichOutput(`{${BASE}}`, "benchmark").links).toBeNull();
    expect(parseEnrichOutput(`{${BASE},"links":"none"}`, "benchmark").links).toBeNull();
    expect(parseEnrichOutput(`{${BASE},"links":[]}`, "benchmark").links).toEqual([]);
  });

  it("hfId는 공백을 다듬고, 빈 문자열·비문자열은 null", () => {
    expect(parseEnrichOutput(`{${BASE},"hfId":" openai/humaneval "}`, "benchmark").hfId).toBe("openai/humaneval");
    expect(parseEnrichOutput(`{${BASE},"hfId":"  "}`, "benchmark").hfId).toBeNull();
    expect(parseEnrichOutput(`{${BASE},"hfId":42}`, "benchmark").hfId).toBeNull();
  });

  it("개념·분야 출력에 온 links·hfId는 무시한다(관용 — 절 판독은 그대로 산다)", () => {
    const raw = `{${BASE},"links":[{"kind":"hf","url":"https://huggingface.co/x","reason":"r"}],"hfId":"x/y"}`;
    for (const kind of ["method", "task"] as const) {
      const out = parseEnrichOutput(raw, kind);
      expect(out.links).toBeNull();
      expect(out.hfId).toBeNull();
      expect(out.definition).toBe("no_change");
    }
  });
});

// parseLinks(저자 스펙 §4.4) — parseBenchmarkLinks의 kind 집합 인자화. 저자 검증기 파서(T5)가
// AUTHOR_LINK_KINDS로 같은 규율(reason 필수·kinds 밖 탈락·http(s)만·null/[] 구분)을 쓴다.
// parseBenchmarkLinks는 래퍼 — 위 "benchmark links·hfId" describe 전량이 바이트 불변의 증명이고, 여기는
// 일반화 층(임의 kind 집합·래퍼 동치)만 본다.
describe("parseLinks — kind 집합 인자화", () => {
  const KINDS = ["homepage", "scholar"] as const;

  it("kinds 밖 kind·reason 없음·비http는 버리고, 비배열은 null·전부 탈락은 []·공백은 다듬는다", () => {
    expect(parseLinks("none", KINDS)).toBeNull();
    expect(parseLinks(undefined, KINDS)).toBeNull();
    expect(parseLinks([{ kind: "github", url: "https://github.com/x", reason: "r" }], KINDS)).toEqual([]); // 벤치마크 kind는 저자 집합 밖
    expect(parseLinks([{ kind: "homepage", url: "https://x.org" }], KINDS)).toEqual([]); // reason 없음
    expect(parseLinks([{ kind: "homepage", url: "x.org", reason: "r" }], KINDS)).toEqual([]); // 프로토콜 생략
    expect(parseLinks([{ kind: "toString", url: "https://x.org", reason: "r" }], KINDS)).toEqual([]); // 프로토타입 키
    expect(parseLinks([null, 42, { kind: "scholar", url: " https://scholar.google.com/citations?user=abc ", reason: " 프로필 " }], KINDS))
      .toEqual([{ kind: "scholar", url: "https://scholar.google.com/citations?user=abc", reason: "프로필" }]);
  });

  it("parseBenchmarkLinks는 parseLinks(v, 벤치마크 4종)의 래퍼 — 같은 입력에 같은 출력(바이트 동일 동작)", () => {
    const raw = [
      { kind: "hf", url: "https://huggingface.co/datasets/x", reason: "HF" },
      { kind: "homepage", url: "https://x.org", reason: "저자 kind는 벤치마크 밖" },
      { kind: "toString", url: "https://x.org", reason: "프로토타입 키" },
    ];
    expect(parseBenchmarkLinks(raw)).toEqual(parseLinks(raw, ["official", "hf", "github", "paper"]));
    expect(parseBenchmarkLinks(raw)).toEqual([{ kind: "hf", url: "https://huggingface.co/datasets/x", reason: "HF" }]);
    expect(parseBenchmarkLinks("none")).toBeNull();
  });
});
