// E-1 Task 3: /api/classify approve 바디의 slug·name override 파싱(trim·길이 상한·slug 형식 검증).
// route.ts를 얇게 유지하려고 분리(refine-name.ts와 동일 패턴) — override가 dedup 게이트의 우회로가
// 되지 않도록 잘못된 형식은 여기서 차단한다.
import { describe, it, expect } from "vitest";
import { parseApproveOverride } from "@/app/api/classify/parse-approve-override";

describe("parseApproveOverride", () => {
  it("slug·name이 없으면 override undefined(기존 동작 100% 보존)", () => {
    expect(parseApproveOverride({})).toEqual({ ok: true, override: undefined });
    expect(parseApproveOverride(null)).toEqual({ ok: true, override: undefined });
  });

  it("정상 slug·name을 trim해 override로 반환", () => {
    const res = parseApproveOverride({ slug: "  dilated-convolution  ", name: "  Dilated Convolution  " });
    expect(res).toEqual({ ok: true, override: { slug: "dilated-convolution", name: "Dilated Convolution" } });
  });

  it("잘못된 slug 형식(대문자·공백·언더스코어)은 오류(잘못된 slug 생성 차단)", () => {
    expect(parseApproveOverride({ slug: "Dilated_Convolution" }).ok).toBe(false);
    expect(parseApproveOverride({ slug: "has space" }).ok).toBe(false);
  });

  it("길이 100 초과는 100자로 자른다", () => {
    const long = "a".repeat(150);
    const res = parseApproveOverride({ name: long });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.override?.name?.length).toBe(100);
  });

  it("slug가 문자열이 아니면 무시(override 없음)", () => {
    expect(parseApproveOverride({ slug: 123 })).toEqual({ ok: true, override: undefined });
  });

  it("공백뿐인 slug/name은 무시(override 없음)", () => {
    expect(parseApproveOverride({ slug: "   ", name: "  " })).toEqual({ ok: true, override: undefined });
  });
});
