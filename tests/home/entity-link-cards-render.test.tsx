/**
 * EntityLinkCards(일반형) + AuthorLinkCards 정적 렌더 — benchmark-link-cards-render.test.tsx와 같은 기법
 * (renderToStaticMarkup, 라우터 스텁 없음 — 카드는 순수 외부 <a>뿐). 여기서 잡는 계약 셋:
 *   ① **바이트 불변** — BenchmarkLinkCards(래퍼)와 EntityLinkCards(labels=벤치마크 4종)의 출력 문자열이
 *      정확히 같다. 일반화가 벤치마크 시각을 1바이트도 바꾸지 않았다는 증명(기존 benchmark 테스트 무변과 짝).
 *   ② 저자 4종 라벨(홈페이지/Scholar/GitHub/소속)이 앵커 본문 위치로 선다 — 라벨↔href 짝 1건 못박기.
 *   ③ null → 블록 생략 · labels 밖 미지 kind 행은 버려진다(벤치마크 계약 계승 — 라벨 없는 "↗" 필 금지).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityLinkCards, type EntityLinkItem } from "@/app/entity-link-cards";
import { BenchmarkLinkCards, type BenchmarkLink } from "@/app/benchmarks/link-cards";
import { AuthorLinkCards, AUTHOR_LINK_KIND_LABEL } from "@/app/authors/author-link-cards";
import type { AuthorLink } from "@/db/schema";

const benchLinks: BenchmarkLink[] = [
  { kind: "official", url: "https://aime.example/site", reason: "정본 사이트" },
  { kind: "hf", url: "https://huggingface.co/datasets/x/aime", reason: "데이터셋 카드" },
  { kind: "github", url: "https://github.com/x/aime-eval", reason: "평가 코드" },
  { kind: "paper", url: "https://arxiv.org/abs/2401.00001", reason: "원 출처" },
];

// reason에 라벨 문자열(홈페이지/Scholar/GitHub/소속)이 겹치지 않게 고른 픽스처 — 라벨 단언이 본문에서만 잡힌다.
const authorLinks: AuthorLink[] = [
  { kind: "homepage", url: "https://ilya.example", reason: "서재 논문 Attention의 저자 표기와 일치" },
  { kind: "scholar", url: "https://scholar.google.com/citations?user=x", reason: "논문 목록이 서재 8편과 대응" },
  { kind: "github", url: "https://github.com/ilya", reason: "저장소 README에 논문 제목" },
  { kind: "affiliation", url: "https://lab.example/people/ilya", reason: "현 소속 페이지" },
];

describe("EntityLinkCards — 일반형", () => {
  it("BenchmarkLinkCards(래퍼)와 EntityLinkCards(벤치마크 라벨)의 출력이 바이트 동일하다", () => {
    const viaWrapper = renderToStaticMarkup(<BenchmarkLinkCards links={benchLinks} />);
    const viaGeneric = renderToStaticMarkup(
      <EntityLinkCards links={benchLinks} labels={{ official: "공식", hf: "HF", github: "GitHub", paper: "논문" }} />,
    );
    expect(viaWrapper).toBe(viaGeneric);
    expect(viaWrapper).toContain(">공식 ↗<"); // 동어반복 방지 — 둘 다 빈 문자열이면 위 toBe가 거짓 초록이다
  });

  it("labels 밖 kind는 버려지고, 전부 미지면 빈 문자열", () => {
    // 미지 kind는 타입 밖 인입(수동 SQL·미래 동기화)의 재현이라 캐스트로 만든다 — benchmark-link-cards-render의
    // `as BenchmarkLink[]`와 같은 기법(K는 links·labels 양쪽에서 추론돼, 캐스트 없이는 labels 전수성이 깨진다).
    const mixed = [
      { kind: "website", url: "https://unknown.example", reason: "미지" },
      { kind: "a", url: "https://a.example", reason: "r" },
    ] as EntityLinkItem<"a">[];
    const allUnknown = [{ kind: "zzz", url: "https://z", reason: "r" }] as unknown as EntityLinkItem<"a">[];
    const html = renderToStaticMarkup(<EntityLinkCards links={mixed} labels={{ a: "A" }} />);
    expect(html).toContain(">A ↗<");
    expect(html).not.toContain("https://unknown.example");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(renderToStaticMarkup(<EntityLinkCards links={allUnknown} labels={{ a: "A" }} />)).toBe("");
    expect(renderToStaticMarkup(<EntityLinkCards links={null} labels={{ a: "A" }} />)).toBe("");
  });
});

describe("AuthorLinkCards", () => {
  it("저자 4종 라벨 앵커가 새 탭으로 선다 — 라벨은 앵커 본문 위치, 라벨↔href 짝 1건", () => {
    const html = renderToStaticMarkup(<AuthorLinkCards links={authorLinks} />);
    expect(html).toContain(">홈페이지 ↗<");
    expect(html).toContain(">Scholar ↗<");
    expect(html).toContain(">GitHub ↗<");
    expect(html).toContain(">소속 ↗<");
    expect(html.match(/target="_blank"/g)).toHaveLength(4);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(4);
    expect(html).toMatch(/<a[^>]*href="https:\/\/ilya\.example"[^>]*>홈페이지 ↗<\/a>/);
    expect(html).toContain('title="현 소속 페이지"');
  });

  it("links null이면 블록째 생략 · 라벨 표는 AUTHOR_LINK_KINDS 전수(4종)", () => {
    expect(renderToStaticMarkup(<AuthorLinkCards links={null} />)).toBe("");
    expect(Object.keys(AUTHOR_LINK_KIND_LABEL).sort()).toEqual(["affiliation", "github", "homepage", "scholar"]);
  });
});
