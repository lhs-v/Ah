// 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)" — 둘째 소비자(저자 검증기 links 실측, T5)가 생겨
// benchmark/factory.ts에서 src/verify/http-check.ts로 이사. 계약(2xx/3xx·던지지 않음·GET·redirect·8초)은
// tests/verify/run-verify.test.ts의 기존 describe가 **옛 경로(benchmark/factory 재수출)로** 바이트 불변을
// 증명한다(그 테스트 무변이 게이트). 여기는 이사 사실만 핀한다: 새 자리가 원본이고 옛 경로는 같은
// 함수 객체(복제가 아니라 재수출 — 두 벌이면 타임아웃·판독 규칙 드리프트).
import { describe, it, expect } from "vitest";
import { defaultHttpCheck, HTTP_CHECK_TIMEOUT_MS } from "@/verify/http-check";
import * as factory from "@/verify/benchmark/factory";

describe("http-check — 공용 승격(이사)", () => {
  it("benchmark/factory의 defaultHttpCheck·HTTP_CHECK_TIMEOUT_MS는 http-check의 재수출(같은 참조)", () => {
    expect(factory.defaultHttpCheck).toBe(defaultHttpCheck);
    expect(factory.HTTP_CHECK_TIMEOUT_MS).toBe(HTTP_CHECK_TIMEOUT_MS);
    expect(HTTP_CHECK_TIMEOUT_MS).toBe(8_000);
  });
});
