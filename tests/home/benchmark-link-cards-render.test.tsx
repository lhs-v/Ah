/**
 * 벤치마크 링크 카드(BenchmarkLinkCards) 정적 렌더 — entity-feed-render.test.tsx와 같은 기법
 * (renderToStaticMarkup). 라우터 스텁이 없는 이유: 카드가 순수 외부 <a>뿐이라 next/link가 트리에 없다.
 *
 * 계약(벤치마크 플랜 Task 6 Step 2):
 *   ① links가 있으면 kind 4종이 각각 화면 라벨(공식/HF/GitHub/논문)의 앵커로 선다 — 새 탭
 *      (target=_blank + rel=noopener noreferrer, 4개 전부).
 *   ② reason은 title 툴팁으로 실린다(본문에 세우지 않는다 — 근거는 툴팁 한 마디).
 *   ③ links가 null이면 블록째 생략. DB 계약이 null | 비어 있지 않은 배열 뿐이라(schema.ts links 주석 —
 *      인입이 []를 저장하지 않는다) 이 두 상태가 렌더가 상대할 전부다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BenchmarkLinkCards } from "@/app/benchmarks/link-cards";

const links = [
  { kind: "official" as const, url: "https://aime.example/official", reason: "공식 페이지" },
  { kind: "hf" as const, url: "https://huggingface.co/datasets/x/aime", reason: "HF 데이터셋" },
  { kind: "github" as const, url: "https://github.com/x/aime-eval", reason: "평가 코드" },
  { kind: "paper" as const, url: "https://arxiv.org/abs/2401.00001", reason: "원 논문" },
];

describe("BenchmarkLinkCards", () => {
  it("links가 있으면 kind 4종 라벨 앵커가 새 탭으로 선다", () => {
    const html = renderToStaticMarkup(<BenchmarkLinkCards links={links} />);
    expect(html).toContain("공식");
    expect(html).toContain("HF");
    expect(html).toContain("GitHub");
    expect(html).toContain("논문");
    expect(html).toContain('href="https://huggingface.co/datasets/x/aime"');
    expect(html.match(/target="_blank"/g)).toHaveLength(4);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(4);
  });

  it("reason은 title 툴팁으로 실린다", () => {
    const html = renderToStaticMarkup(<BenchmarkLinkCards links={links} />);
    expect(html).toContain('title="평가 코드"');
    expect(html).toContain('title="공식 페이지"');
  });

  it("links가 null이면 블록째 생략 — 빈 틀이 없다", () => {
    expect(renderToStaticMarkup(<BenchmarkLinkCards links={null} />)).toBe("");
  });
});
