// E-Task 3 신규 — **일반화 층만**(목록 순회·예산 목록 순서 소진·검증기 단위 선별 격리·kind 접두).
// 벤치마크 검증기의 동작 바이트 불변은 run-verify.test.ts 기존 전량이 증명하므로(검증기 1개 경로),
// 여기는 검증기 2개가 있어야만 보이는 러너 계약을 스텁 팩토리 주입(runVerify·countVerifyTargets의
// factories 인자 — 테스트 전용)으로 고정한다. 스텁은 db를 안 만진다 — 러너는 db를 통과시킬 뿐이라
// 더미 캐스트로 충분(실DB·실 네트워크 0).
import { describe, it, expect } from "vitest";
import type { Db } from "@/db/client";
import { runVerify, countVerifyTargets } from "@/verify/run-verify";
import type { Verifier, VerifierDeps, VerifierFactory, VerifierSelection } from "@/verify/verifier";

const dummyDb = {} as unknown as Db;

type StubSpec = {
  name: string;
  sel: VerifierSelection<string>;
  /** select가 받은 limit의 기록 — 예산 배분(목록 순서 소진)의 관측 창. */
  selectLimits?: number[];
  failSelect?: boolean;
  /** 팩토리가 받은 deps의 기록 — 러너가 닫은 기본값(s2AuthorExists)의 관측 창(저자 T3). */
  depsSeen?: VerifierDeps[];
  /** parse 빈손(null) 강제 — noteAttempt "unparsed" 경로. */
  parseNull?: boolean;
  /** apply가 던진다 — 종 단위 예외 → noteAttempt "failed" 경로. */
  applyThrows?: boolean;
  /** apply의 던지지 않는 failed 착지(전이 가드 0행 = 사람 우선) — noteAttempt를 **안** 부르는 경로. */
  applyFailed?: boolean;
  /** 옵셔널 훅 2종(저자 스펙 §4.7·§4.8) — 지정한 스텁만 갖는다(미지정 = 벤치마크처럼 훅 없음). */
  targetNote?: (target: string) => string;
  noteAttempt?: (target: string, cause: "unparsed" | "failed") => Promise<void>;
};

/** 대상 = 문자열 슬러그의 최소 스텁 — 컴파일 실험(스펙 §4 검증)의 빈 스텁 검증기와 같은 형상이고,
 *  이 satisfies가 곧 "러너가 계약 멤버만으로 도는가"의 상시 핀이다. 옵셔널 훅은 조건부 전개 —
 *  훅 없는 스텁이 곧 "미구현 = 무동작"의 실측 재료다. */
function stubFactory(spec: StubSpec): VerifierFactory {
  const { targetNote, noteAttempt } = spec;
  return (deps) => {
    spec.depsSeen?.push(deps);
    return {
      name: spec.name,
      allowedTools: undefined,
      async select(_db, limit) {
        spec.selectLimits?.push(limit);
        if (spec.failSelect) throw new Error("선별 폭발");
        // 실물 select 계약 동형: verify 버킷만 limit으로 자른다(auto 버킷은 무제한).
        return { ...spec.sel, verify: spec.sel.verify.slice(0, Math.max(0, limit)) };
      },
      buildPrompt: async (_db, target) => `p-${String(target)}`,
      parse: (raw) => (spec.parseNull ? null : raw),
      async apply(_db, target) {
        if (spec.applyThrows) throw new Error("인입 폭발");
        if (spec.applyFailed) {
          return { outcome: "failed" as const, slug: String(target), cards: 0, failReason: "사람 우선(되돌리기·재검증과 경쟁)" };
        }
        return { outcome: "created" as const, slug: String(target), cards: 1 };
      },
      applyAutoApprove: async (_db, target) => ({ outcome: "autoApproved" as const, slug: String(target), cards: 1 }),
      applyAutoReject: async (_db, target) => ({ outcome: "autoRejected" as const, slug: String(target), cards: 1 }),
      targetLabel: (target) => String(target),
      cardCount: () => 1,
      resultLogParts: () => [],
      ...(targetNote ? { targetNote: (target: unknown) => targetNote(String(target)) } : {}),
      ...(noteAttempt
        ? { noteAttempt: (_db: Db, target: unknown, cause: "unparsed" | "failed") => noteAttempt(String(target), cause) }
        : {}),
    } satisfies Verifier<unknown, unknown>;
  };
}

describe("runVerify — 목록 루프 일반화(검증기 2개 경로)", () => {
  it("목록 순회: 두 검증기를 순서대로 — 집계는 한 tally에 합산·로그는 kind 접두·예산은 목록 순서 소진", async () => {
    const aLimits: number[] = [];
    const bLimits: number[] = [];
    const a = stubFactory({ name: "alpha", sel: { autoApprove: ["a1"], autoReject: [], verify: ["a2", "a3"] }, selectLimits: aLimits });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: ["b1"], verify: ["b2"] }, selectLimits: bLimits });
    const calls: string[] = [];
    const logs: string[] = [];

    const tally = await runVerify(
      dummyDb, 5,
      { callLlm: (p) => { calls.push(p); return "v"; }, log: (m) => logs.push(m) },
      [a, b],
    );

    // 예산 배분(스펙 §4⑧): 앞 검증기가 limit 전부를 받고, 소비(verify 선별 수)만큼 뺀 잔여가 뒤로.
    expect(aLimits).toEqual([5]);
    expect(bLimits).toEqual([3]);
    // 집계는 공용 키 한 벌에 합산(§4⑦ — 검증기별 칸 분리는 명시 이월).
    expect(tally.targetsV).toBe(5);
    expect(tally.doneV).toBe(5);
    expect(tally.vAutoApproved).toBe(1);
    expect(tally.vListRejected).toBe(1);
    expect(tally.vCreated).toBe(3);
    // verify 순차 — 목록 순서 그대로.
    expect(calls).toEqual(["p-a2", "p-a3", "p-b2"]);
    // kind 접두(§4⑤) — 러너가 name/targetLabel로 조립하므로 어느 검증기든 같은 문법.
    expect(logs).toContain("Pass V: alpha/a2 — 카드 1장");
    expect(logs).toContain("Pass V: beta/b2 — 카드 1장");
    expect(logs).toContain("완료(Pass V) alpha/a1 → 어휘 일치 승인(호출 0)(a1) — 카드 1장");
    expect(logs).toContain("완료(Pass V) beta/b1 → 명부 일치 거절(호출 0)(b1) — 카드 1장");
    // 선별 로그는 검증기마다 한 줄 — 검증기 이름(저자 T3: 굶김 가시화 — 어느 검증기의 선별인지)과
    // 그 시점 잔여 예산을 말한다.
    expect(logs).toContain("V 큐 선별(alpha) — 어휘 1·명부 0·검증 2종(예산 5)");
    expect(logs).toContain("V 큐 선별(beta) — 어휘 0·명부 1·검증 1종(예산 3)");
  });

  it("예산 소진 시 뒤 검증기는 auto 버킷까지 통째로 건너뛴다 — select도 안 부른다(limit 0 게이트와 같은 논리)", async () => {
    const bLimits: number[] = [];
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1", "a2"] } });
    const b = stubFactory({ name: "beta", sel: { autoApprove: ["b-auto"], autoReject: [], verify: [] }, selectLimits: bLimits });

    const tally = await runVerify(dummyDb, 2, { callLlm: () => "v" }, [a, b]);

    expect(bLimits).toEqual([]); // 선별 자체가 없다 — auto 즉시 처리도 '산출'이라 예산 게이트가 닫는다
    expect(tally.targetsV).toBe(2);
    expect(tally.vAutoApproved).toBe(0);
  });

  it("검증기 단위 선별 격리: 앞 검증기의 선별 실패가 뒤 검증기 진행을 막지 않는다", async () => {
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: [] }, failSelect: true });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const logs: string[] = [];

    const tally = await runVerify(dummyDb, 3, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);

    // E-Task 3 리뷰 minor 1 갱신 근거(의식적 로그 변경): 스킵 범위 문구를 실제 동작("이 검증기만")으로
    // 교정하고 검증기 이름을 실었다 — 어느 선별이 깨졌는지 로그가 식별해야 한다.
    expect(logs.some((l) => l.startsWith("실패 V 큐 선별(alpha):"))).toBe(true); // 조용한 스킵 금지
    expect(tally.targetsV).toBe(1);
    expect(tally.vCreated).toBe(1);
  });

  it("격리 순서 반전: 뒤 검증기의 선별 실패가 앞 검증기의 **쌓인 집계**를 지우지 않는다", async () => {
    // E-Task 3 리뷰 minor 3: 실패 검증기가 목록 첫째면 실패 시점 tally가 항상 빈 상태라 "쌓인 집계
    // 보존" 단언이 공허하게 참이다 — 구 코드 형상 부활 뮤턴트(catch에서 tally = emptyPassVTally(0))가
    // 전량 초록으로 생존함을 리뷰가 실측. 실패를 둘째로 두어 그 뮤턴트를 이 테스트가 죽인다
    // (주입 실측: 해당 뮤턴트에서 이 테스트만 빨강 — 커밋 전 확인·복원).
    const a = stubFactory({ name: "alpha", sel: { autoApprove: ["a0"], autoReject: [], verify: ["a1"] } });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: [] }, failSelect: true });
    const logs: string[] = [];

    const tally = await runVerify(dummyDb, 3, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);

    expect(logs.some((l) => l.startsWith("실패 V 큐 선별(beta):"))).toBe(true);
    expect(tally.targetsV).toBe(2); // alpha 몫 그대로 — beta의 실패가 앞 집계를 못 지운다
    expect(tally.vAutoApproved).toBe(1);
    expect(tally.vCreated).toBe(1);
    expect(tally.doneV).toBe(2);
  });
});

describe("countVerifyTargets — 목록 합산", () => {
  it("전 검증기 3버킷 합산 — runVerify와 같은 예산 셈(순서 소진·소진되면 뒤는 세지도 않는다)", async () => {
    const aLimits: number[] = [];
    const bLimits: number[] = [];
    const a = stubFactory({ name: "alpha", sel: { autoApprove: ["x"], autoReject: [], verify: ["a1"] }, selectLimits: aLimits });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: ["y"], verify: ["b1", "b2"] }, selectLimits: bLimits });

    expect(await countVerifyTargets(dummyDb, 3, [a, b])).toBe(5); // (어휘1+검증1) + (명부1+검증2)
    expect(aLimits).toEqual([3]);
    expect(bLimits).toEqual([2]); // 앞의 verify 1종 소비 후 잔여

    // 소진: 예산 1이면 앞 검증기의 verify 1종이 다 쓴다 → 뒤는 선별도 안 한다(runVerify와 같은 게이트 —
    // 여기가 어긋나면 note-run의 "대상 0건" 판정과 본 실행 수가 어긋난다).
    aLimits.length = 0; bLimits.length = 0;
    expect(await countVerifyTargets(dummyDb, 1, [a, b])).toBe(2); // 어휘 1 + 검증 1 — beta 몫 없음
    expect(bLimits).toEqual([]);
  });
});

describe("runVerify — 러너 로그 2줄·옵셔널 훅 2·deps 1(저자 스펙 §4.7·§4.8 — T3)", () => {
  it("예산 소진 break 직전에 남은 검증기 이름 목록을 로그한다(굶김 가시화) — 소진 없이 끝나면 그 줄이 없다", async () => {
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1", "a2"] } });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const c = stubFactory({ name: "gamma", sel: { autoApprove: [], autoReject: [], verify: [] } });
    const logs: string[] = [];
    await runVerify(dummyDb, 2, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b, c]);
    expect(logs).toContain("예산 소진 — beta·gamma 건너뜀"); // alpha가 2를 다 썼다 — 뒤 둘은 select도 안 한다
    // 예산이 남아 목록이 자연히 끝나면 소진 로그가 없다(벤치마크 1개 회차의 로그 바이트 불변).
    const logs2: string[] = [];
    await runVerify(dummyDb, 5, { callLlm: () => "v", log: (m) => logs2.push(m) }, [a, b, c]);
    expect(logs2.some((l) => l.startsWith("예산 소진"))).toBe(false);
  });

  it("진행 로그: targetNote 훅이 있으면 그 설명, 없으면 '카드 N장'(벤치마크 바이트 불변)", async () => {
    const a = stubFactory({
      name: "author", sel: { autoApprove: [], autoReject: [], verify: ["ilya"] },
      targetNote: (t) => `initial · 서재 8편 · 겹침 8/8 (${t})`,
    });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const logs: string[] = [];
    await runVerify(dummyDb, 5, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);
    expect(logs).toContain("Pass V: author/ilya — initial · 서재 8편 · 겹침 8/8 (ilya)");
    expect(logs).toContain("Pass V: beta/b1 — 카드 1장");
  });

  it("noteAttempt 훅: 파싱 실패(unparsed)·종 단위 예외(failed) 두 경로에서 불리고, 던지지 않는 failed 착지(사람 우선)에는 안 불린다", async () => {
    const seen: [string, string][] = [];
    const note = async (t: string, cause: "unparsed" | "failed") => { seen.push([t, cause]); };
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true, noteAttempt: note });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] }, applyThrows: true, noteAttempt: note });
    const c = stubFactory({ name: "gamma", sel: { autoApprove: [], autoReject: [], verify: ["c1"] }, applyFailed: true, noteAttempt: note });
    const tally = await runVerify(dummyDb, 9, { callLlm: () => "v" }, [a, b, c]);
    expect(seen).toEqual([["a1", "unparsed"], ["b1", "failed"]]); // c1(가드 0행 = 사람 우선)은 재시도가 아니다
    expect(tally.vUnparsed).toBe(1);
    expect(tally.failedV).toBe(2); // 예외 1 + failed 착지 1 — 합산 한 칸(기존 계약 불변)
  });

  it("noteAttempt 미구현(벤치마크형 빈 스텁)이면 무동작 — 파싱 실패·예외 경로 집계가 전과 같다", async () => {
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] }, applyThrows: true });
    const logs: string[] = [];
    const tally = await runVerify(dummyDb, 9, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);
    expect(tally.vUnparsed).toBe(1);
    expect(tally.failedV).toBe(1);
    expect(logs.some((l) => l.startsWith("재시도 기록 실패"))).toBe(false);
  });

  it("noteAttempt 훅이 던져도 집계·회차는 산다 — 삼키고 '재시도 기록 실패 <ref>' 로그만(실패를 두 번 세지 않는다)", async () => {
    const a = stubFactory({
      name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true,
      noteAttempt: async () => { throw new Error("verify_attempts UPDATE 실패"); },
    });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const logs: string[] = [];
    const tally = await runVerify(dummyDb, 9, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);
    expect(tally.vUnparsed).toBe(1);
    expect(tally.failedV).toBe(0); // 훅 실패는 실패 칸이 아니다 — 대상은 이미 파싱 실패로 셌다
    expect(tally.vCreated).toBe(1); // 뒤 검증기 진행(회차 생존)
    expect(logs.some((l) => l.startsWith("재시도 기록 실패 alpha/a1:"))).toBe(true);
  });

  it("VerifierDeps.s2AuthorExists: 주입값이 그대로 흐르고, 미주입이면 러너가 기본값(함수)을 닫는다 — countVerifyTargets도 같은 닫기", async () => {
    const seen: VerifierDeps[] = [];
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: [] }, depsSeen: seen });
    const injected = async () => true;
    await runVerify(dummyDb, 1, { callLlm: () => "v", s2AuthorExists: injected }, [a]);
    expect(seen[0].s2AuthorExists).toBe(injected);
    await runVerify(dummyDb, 1, { callLlm: () => "v" }, [a]);
    expect(typeof seen[1].s2AuthorExists).toBe("function"); // 기본값(s2AuthorDetails 기반) — **호출하지 않는다**(실 네트워크 0)
    await countVerifyTargets(dummyDb, 1, [a]);
    expect(typeof seen[2].s2AuthorExists).toBe("function"); // "대상 0건" 셈과 본 실행이 같은 deps를 닫는다
  });
});
