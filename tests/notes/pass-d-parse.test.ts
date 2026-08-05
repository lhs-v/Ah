import { describe, it, expect } from "vitest";
import { parsePassDOutput } from "@/notes/types";

// parsePassDOutput — Pass D 출력(절별 {text,reason} 또는 "no_change") 읽기.
//
// Pass A/B 파서와 **어긋나는 계약이 하나** 있다: 이쪽은 던지지 않는다. 근거는 인입(Task 7)의 단일 출구
// 원칙이다 — 어떤 경로로 끝나든 entity_revisions에 그 회차의 reviewedPaperIds가 남아야 기준선이
// 갱신되고 게이트가 수렴한다. 파서가 던지면 러너가 인입을 건너뛰고, 그 개념은 매 회차 후보로 돌아온다.
describe("parsePassDOutput", () => {
  it("no_change를 절별로 읽는다", () => {
    const out = parsePassDOutput('{"definition":"no_change","usage":{"text":"쓰임","reason":"새 논문 2편"}}');
    expect(out.definition).toBe("no_change");
    expect(out.usage).toEqual({ text: "쓰임", reason: "새 논문 2편" });
  });

  it("빈 응답·알 수 없는 키·깨진 JSON은 예외 없이 null로 착지한다", () => {
    expect(parsePassDOutput("{}")).toEqual({ definition: null, usage: null });
    expect(parsePassDOutput('{"definiton":"no_change","note":"오타 키"}')).toEqual({ definition: null, usage: null });
    expect(parsePassDOutput("")).toEqual({ definition: null, usage: null });
    expect(parsePassDOutput("{ 이건 JSON이 아니다 ")).toEqual({ definition: null, usage: null });
    expect(parsePassDOutput("no_change")).toEqual({ definition: null, usage: null }); // JSON이 아예 아님
    expect(parsePassDOutput('{"definition":["배열은 절 제안이 아니다"]}')).toEqual({ definition: null, usage: null });
  });

  it("본문이 비었거나 reason이 없는 제안은 버린다(근거 없는 변경 금지)", () => {
    expect(parsePassDOutput('{"definition":{"text":"   ","reason":"이유"}}').definition).toBeNull();
    expect(parsePassDOutput('{"definition":{"text":"본문"}}').definition).toBeNull();
    expect(parsePassDOutput('{"usage":{"text":"본문","reason":"  "}}').usage).toBeNull();
  });

  it("잠긴 절에 값이 와도 파서는 통과시킨다(버리는 책임은 인입에 있다)", () => {
    const out = parsePassDOutput('{"definition":{"text":"덮어쓰기 시도","reason":"근거"},"usage":"no_change"}');
    expect(out.definition).toEqual({ text: "덮어쓰기 시도", reason: "근거" });
    expect(out.usage).toBe("no_change");
  });

  it("코드펜스·전후 잡담을 관용한다(Pass A/B와 같은 추출 규칙)", () => {
    const raw = '알겠습니다:\n```json\n{"definition":"no_change","usage":"no_change"}\n```\n이상입니다.';
    expect(parsePassDOutput(raw)).toEqual({ definition: "no_change", usage: "no_change" });
  });

  it("text·reason의 앞뒤 공백은 다듬는다", () => {
    expect(parsePassDOutput('{"usage":{"text":" 본문 ","reason":" 이유 "}}').usage).toEqual({
      text: "본문",
      reason: "이유",
    });
  });
});
