/**
 * 대화 포착이 Claude에게 돌려주는 서재 주소(src/capture/urls.ts) — 기본값과 PUBLIC_BASE_URL.
 * 2026-12-03 사용자 "진행해주고"(온보딩 점검 1번): 기본값이 저장소 관리자 운영 환경의 도메인이라, 새 설치본이 PUBLIC_BASE_URL을
 * 넣지 않으면 포착 답의 논문 링크가 남의 서재 주소로 나갔다. 기본값은 새 설치본이 그대로 여는 주소(http://localhost:3000)다.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PUBLIC_BASE_URL, paperUrl, publicBaseUrl } from "@/capture/urls";

const saved = process.env.PUBLIC_BASE_URL;
beforeEach(() => { delete process.env.PUBLIC_BASE_URL; });
afterEach(() => {
  if (saved === undefined) delete process.env.PUBLIC_BASE_URL;
  else process.env.PUBLIC_BASE_URL = saved;
});

describe("서재 주소(publicBaseUrl·paperUrl)", () => {
  it("PUBLIC_BASE_URL이 없으면 새 설치본이 그대로 여는 http://localhost:3000이다", () => {
    expect(DEFAULT_PUBLIC_BASE_URL).toBe("http://localhost:3000");
    expect(publicBaseUrl()).toBe("http://localhost:3000");
    expect(paperUrl("abc")).toBe("http://localhost:3000/papers/abc");
  });

  it("PUBLIC_BASE_URL이 있으면 그 값(끝의 / 뗌) · 빈 값이면 기본값", () => {
    process.env.PUBLIC_BASE_URL = "https://library.example.org/";
    expect(paperUrl("abc")).toBe("https://library.example.org/papers/abc");
    process.env.PUBLIC_BASE_URL = "  ";
    expect(publicBaseUrl()).toBe("http://localhost:3000");
  });
});
