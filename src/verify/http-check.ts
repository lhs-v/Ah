/**
 * URL 생사 실측 — 검증기 공용 조각. 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)": E-Task 3이
 * "둘째 검증기가 실제로 쓰게 되면 그때 공용 자리로"라고 남긴 그 결정을, 저자 검증기의 links 실측
 * (src/verify/author/apply.ts — T5, benchmark/apply.ts measureLinks 동형)이 둘째 소비자가 되어 집행한다.
 * 본문은 benchmark/factory.ts에서 바이트 그대로 이사했고, factory.ts는 재수출로 옛 import 경로를 살린다
 * (tests/verify/run-verify.test.ts의 계약 테스트가 옛 경로로 바이트 불변을 증명 — 게이트).
 */

/** URL 실측 타임아웃(검증 라인 스펙 §4 "짧은 타임아웃" — 1종 실보강의 수동 curl 검수 감각·플랜 8초 확정). */
export const HTTP_CHECK_TIMEOUT_MS = 8_000;

/**
 * URL 생사 실측의 실전 조립(VerifierDeps.httpCheck의 기본값 — 러너 run-verify가 닫아 넘긴다). Node 전역
 * fetch + AbortSignal.timeout. redirect:"follow"라 최종 응답이 2xx면 true — 3xx가 최종으로 남는 경우
 * (Location 없는 3xx)도 통과다(스펙 §4 "2xx/3xx만 통과"). body는 즉시 닫는다(판독은 생사뿐 — 응답
 * 본문에 연결을 잡아 두지 않는다). **던지지 않는 계약**(타임아웃·네트워크 오류는 false) — apply는 이
 * 계약을 전제로 예외를 안 잡는다(스펙 §4 "실패한 항목만 버린다"). UA 없는 Node fetch라 봇 차단성 403으로
 * 산 링크가 버려질 수 있다(V-Task 5 T6 메모 — 수동 SQL 구제 수용).
 */
export async function defaultHttpCheck(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
    });
    res.body?.cancel().catch(() => {});
    return res.status >= 200 && res.status < 400;
  } catch {
    return false; // 던지지 않는 계약 — 타임아웃(TimeoutError)·DNS·연결 거부 전부 "죽은 URL"로 착지
  }
}
