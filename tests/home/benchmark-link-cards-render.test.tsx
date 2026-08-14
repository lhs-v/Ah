/**
 * 벤치마크 링크 카드(BenchmarkLinkCards) 정적 렌더 — entity-feed-render.test.tsx와 같은 기법
 * (renderToStaticMarkup). 라우터 스텁이 없는 이유: 카드가 순수 외부 <a>뿐이라 next/link가 트리에 없다.
 *
 * 계약(벤치마크 플랜 Task 6 Step 2 + 리뷰 확정 1·minor 5):
 *   ① links가 있으면 kind 4종이 각각 화면 라벨(공식/HF/GitHub/논문)의 앵커로 선다 — 새 탭
 *      (target=_blank + rel=noopener noreferrer, 4개 전부).
 *      라벨 단언은 **앵커 본문 위치**(`>공식 ↗<`)로 잡고 픽스처 reason에 라벨 문자열을 넣지 않는다 —
 *      reason이 title 속성으로 렌더되므로 느슨한 toContain("공식")은 라벨이 죽어도 초록이었다
 *      (리뷰 확정 1: 동어반복). 라벨↔href 짝도 1건 못박는다(라벨 맞교환 뮤턴트 킬).
 *   ② reason은 title 툴팁으로 실린다(본문에 세우지 않는다 — 근거는 툴팁 한 마디).
 *   ③ links가 null이면 블록째 생략. DB 계약이 null | 비어 있지 않은 배열 뿐이라(schema.ts links 주석 —
 *      인입이 []를 저장하지 않는다) 이 두 상태가 정상 경로의 전부다.
 *   ④ SSOT(4종) 밖 미지 kind 행은 렌더 전에 버려진다 — 수동 SQL·미래 동기화 대비(리뷰 minor 5).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BenchmarkLinkCards, type BenchmarkLink } from "@/app/benchmarks/link-cards";

// reason에 라벨 문자열(공식/HF/GitHub/논문)이 겹치지 않게 고른 픽스처 — 라벨 단언이 본문에서만 잡힌다.
const links = [
  { kind: "official" as const, url: "https://aime.example/site", reason: "정본 사이트" },
  { kind: "hf" as const, url: "https://huggingface.co/datasets/x/aime", reason: "데이터셋 카드" },
  { kind: "github" as const, url: "https://github.com/x/aime-eval", reason: "평가 코드" },
  { kind: "paper" as const, url: "https://arxiv.org/abs/2401.00001", reason: "원 출처" },
];

describe("BenchmarkLinkCards", () => {
  it("links가 있으면 kind 4종 라벨 앵커가 새 탭으로 선다 — 라벨은 앵커 본문 위치로 단언", () => {
    const html = renderToStaticMarkup(<BenchmarkLinkCards links={links} />);
    expect(html).toContain(">공식 ↗<");
    expect(html).toContain(">HF ↗<");
    expect(html).toContain(">GitHub ↗<");
    expect(html).toContain(">논문 ↗<");
    expect(html.match(/target="_blank"/g)).toHaveLength(4);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(4);
  });

  it("라벨↔href 짝 — '공식' 라벨 앵커의 href가 공식 URL이다(라벨 맞교환이면 여기서 빨강)", () => {
    const html = renderToStaticMarkup(<BenchmarkLinkCards links={links} />);
    expect(html).toMatch(/<a[^>]*href="https:\/\/aime\.example\/site"[^>]*>공식 ↗<\/a>/);
    expect(html).toMatch(/<a[^>]*href="https:\/\/arxiv\.org\/abs\/2401\.00001"[^>]*>논문 ↗<\/a>/);
  });

  it("reason은 title 툴팁으로 실린다", () => {
    const html = renderToStaticMarkup(<BenchmarkLinkCards links={links} />);
    expect(html).toContain('title="평가 코드"');
    expect(html).toContain('title="정본 사이트"');
  });

  it("links가 null이면 블록째 생략 — 빈 틀이 없다", () => {
    expect(renderToStaticMarkup(<BenchmarkLinkCards links={null} />)).toBe("");
  });

  it("SSOT 밖 미지 kind는 버려진다 — 라벨 없는 '↗' 필이 조용히 서지 않는다", () => {
    // DB jsonb에 CHECK가 없어 수동 SQL·미래 동기화가 미지 kind를 실을 수 있다 — 타입 우회 캐스트로 재현.
    const withUnknown = [
      { kind: "website", url: "https://unknown.example", reason: "미지 kind" },
      links[0],
    ] as BenchmarkLink[];
    const html = renderToStaticMarkup(<BenchmarkLinkCards links={withUnknown} />);
    expect(html).toContain(">공식 ↗<");
    expect(html).not.toContain("https://unknown.example");
    expect(html.match(/<a /g)).toHaveLength(1); // 유효 1건만 — 미지 행의 앵커 자체가 없다
    // 전부 미지 kind면 null과 같은 결말(빈 틀 금지).
    const allUnknown = [{ kind: "website", url: "https://unknown.example", reason: "미지" }] as unknown as BenchmarkLink[];
    expect(renderToStaticMarkup(<BenchmarkLinkCards links={allUnknown} />)).toBe("");
  });
});
