// 벤치마크 검증 verdict 파서(검증 라인 스펙 §4 — V-Task 3) — parseEnrichOutput 규율 그대로:
// **던지지 않고 빈손(null) 착지**. 형식 위반·근거 없는 판정은 버린다(다음 회차 재선정이 처방).
// 순수 함수라 DB 불요. ctx의 vocabSlugs는 buildBenchmarkVerifyPrompt가 반환한 목록(같은 원천)이어야 한다.
import { describe, it, expect } from "vitest";
import { parseBenchmarkVerdict } from "@/verify/benchmark/parse";

const ctx = { originalSlug: "wmt-2014-en-de", vocabSlugs: ["mmlu", "wmt-14-en-de"] };

/** 유효한 public 출력 한 벌 — 각 테스트가 한 조각씩 깨뜨린다. */
const valid = {
  verdict: "public",
  name: "WMT 2014 En-De",
  slug: "wmt-2014-en-de",
  aliases: ["WMT14 En-De"],
  foldInto: "wmt-14-en-de",
  links: [{ kind: "github", url: "https://github.com/x/wmt14", reason: "공식 저장소(원문 각주)" }],
  hfId: "wmt/wmt14",
  reason: "원문 각주 URL이 실재한다",
};

describe("parseBenchmarkVerdict — 빈손 착지", () => {
  it("verdict·reason 없는 출력은 빈손(null) — 던지지 않는다", () => {
    expect(parseBenchmarkVerdict("웹검색 결과 요약뿐 JSON 없음", ctx)).toBeNull(); // JSON 부재
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, verdict: undefined }), ctx)).toBeNull();
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, verdict: "maybe" }), ctx)).toBeNull(); // 어휘 밖 verdict
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, reason: "" }), ctx)).toBeNull();
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, reason: undefined }), ctx)).toBeNull();
  });

  it("verdict=public인데 links가 비면 모순 — 빈손", () => {
    // 게이트는 공개 URL 하나뿐(스펙 §2) — URL 없는 public 판정은 근거 없는 판정이다.
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, links: [] }), ctx)).toBeNull();
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, links: undefined }), ctx)).toBeNull();
    // 항목 전부가 links 규율에서 탈락해 []로 줄어든 경우도 같은 모순.
    expect(
      parseBenchmarkVerdict(
        JSON.stringify({ ...valid, links: [{ kind: "github", url: "https://x.com/y" }] }), // reason 없음
        ctx,
      ),
    ).toBeNull();
    // origin_paper·not_found는 links 없이 성립한다(원 논문 예외·탈락 판정 — 모순 아님).
    const origin = parseBenchmarkVerdict(
      JSON.stringify({ verdict: "origin_paper", reason: "이 논문이 곧 실체", links: [] }),
      ctx,
    );
    expect(origin?.verdict).toBe("origin_paper");
    const notFound = parseBenchmarkVerdict(JSON.stringify({ verdict: "not_found", reason: "실체 없음" }), ctx);
    expect(notFound?.verdict).toBe("not_found");
  });

  it("foldInto는 프롬프트에 실린 어휘 slug만 — 밖이면 그 필드만 버림(신규 취급)", () => {
    const inVocab = parseBenchmarkVerdict(JSON.stringify(valid), ctx);
    expect(inVocab?.foldInto).toBe("wmt-14-en-de");
    // 어휘 밖 접기는 존재하지 않는 행으로의 병합 — 판정 전체가 아니라 **그 필드만** 버려 신규 생성 경로로 보낸다.
    const outVocab = parseBenchmarkVerdict(JSON.stringify({ ...valid, foldInto: "wmt-en-de" }), ctx);
    expect(outVocab).not.toBeNull();
    expect(outVocab?.foldInto).toBeNull();
    expect(outVocab?.verdict).toBe("public");
    // 비문자열·빈 문자열도 접기 아님(null 착지).
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, foldInto: 3 }), ctx)?.foldInto).toBeNull();
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, foldInto: "" }), ctx)?.foldInto).toBeNull();
  });

  it("links 판독은 parseBenchmarkLinks 재사용 — SSOT 밖 kind·비http 탈락", () => {
    const raw = JSON.stringify({
      ...valid,
      links: [
        { kind: "github", url: "https://github.com/x/wmt14", reason: "공식 저장소" },
        { kind: "blog", url: "https://blog.example.com/wmt", reason: "SSOT 밖 kind" },
        { kind: "official", url: "ftp://mirror.example.com/wmt", reason: "비http 스킴" },
        { kind: "hf", url: "https://huggingface.co/datasets/wmt/wmt14" }, // reason 없음 → 탈락
      ],
    });
    const out = parseBenchmarkVerdict(raw, ctx);
    expect(out?.links).toEqual([{ kind: "github", url: "https://github.com/x/wmt14", reason: "공식 저장소" }]);
  });

  it("slug 교정값은 kebab 재정규화 — 비거나 형식 위반이면 원 slug 유지", () => {
    // 재정규화: 소문자·비영숫자→대시·앞뒤 대시 제거(harvest-cwc benchmarkSlug 규칙 동형).
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, slug: "GSM 8K." }), ctx)?.slug).toBe("gsm-8k");
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, slug: "wmt-2014-en-de" }), ctx)?.slug).toBe("wmt-2014-en-de");
    // 비거나(정규화 후 빈 문자열 포함) 형식 위반(비문자열)이면 원 slug 유지.
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, slug: "***" }), ctx)?.slug).toBe("wmt-2014-en-de");
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, slug: "" }), ctx)?.slug).toBe("wmt-2014-en-de");
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, slug: 42 }), ctx)?.slug).toBe("wmt-2014-en-de");
    expect(parseBenchmarkVerdict(JSON.stringify({ ...valid, slug: undefined }), ctx)?.slug).toBe("wmt-2014-en-de");
  });

  it("유효 출력 전체 판독 — 코드펜스 관용·name/aliases/hfId 정돈(parseEnrichOutput 동형)", () => {
    const fenced = "판정 결과다.\n```json\n" + JSON.stringify(valid) + "\n```";
    const out = parseBenchmarkVerdict(fenced, ctx);
    expect(out).toEqual({
      verdict: "public",
      name: "WMT 2014 En-De",
      slug: "wmt-2014-en-de",
      aliases: ["WMT14 En-De"],
      foldInto: "wmt-14-en-de",
      links: [{ kind: "github", url: "https://github.com/x/wmt14", reason: "공식 저장소(원문 각주)" }],
      hfId: "wmt/wmt14",
      reason: "원문 각주 URL이 실재한다",
    });
    // name 부재·빈 aliases·빈 hfId는 정돈된 기본값(생성 시 표시명은 apply의 labelFromSlug 폴백).
    const bare = parseBenchmarkVerdict(
      JSON.stringify({ verdict: "not_found", reason: "실체 없음", aliases: ["  ", 7], hfId: "  " }),
      ctx,
    );
    expect(bare).toEqual({
      verdict: "not_found", name: null, slug: "wmt-2014-en-de", aliases: [],
      foldInto: null, links: null, hfId: null, reason: "실체 없음",
    });
  });
});
