/**
 * 한 회차의 **세 예산** 해석(순수) — argv + 정책 → `{ paperLimit, enrichLimit, verifyLimit, paperId }`.
 *
 * 예산이 셋인 이유는 단위와 비용이 다르기 때문이다: 논문 1편은 `claude -p` 2회(note→suggest),
 * 개념·분야 1종은 1회(enrich), 검증 대상(신규 벤치마크 제안 slug) 1종도 1회(V 큐 — 검증 라인
 * 설계 §3)다. 한 숫자로 합치면 회당 호출 수 예측이 깨진다(설계 §8).
 * 사용자의 심상도 각각이다 — "회당 몇 편"·"회당 몇 종"·"회당 몇 건 검증".
 *
 * **플래그 이름을 여기서 읽는 이유**: 러너 본체(`scripts/note-run.ts`)는 import하면 main()이 돌아
 * 테스트가 못 부르므로, 이름이 거기 문자열로만 있으면 `--enrich-limit`을 `--enrich_limit`으로
 * 오타 내도 전 스위트가 초록이다(그 플래그가 조용히 무시된다). 규칙을 설명하는 모듈이 이름도 갖는다.
 *
 * ## CLI 규칙(note-run.ts 머리말의 사용법과 같은 내용)
 *   --limit N        논문 예산. **`--stage enrich`에서는 개념 예산, `--stage verify`에서는 검증 예산**을 뜻한다
 *                    — 그 모드엔 논문 큐가 없어 `--limit`이 가리킬 대상이 그 큐뿐이기 때문이다
 *                    (수용 명령 `--stage enrich --limit 1` · `--stage verify --limit 1`).
 *   --enrich-limit N 개념 예산(명시). `--stage enrich`에서 `--limit`과 함께 오면 이쪽이 이긴다.
 *   --verify-limit N 검증 예산(명시). `--stage verify`에서 `--limit`과 함께 오면 이쪽이 이긴다.
 *   --paper <id>     논문 1편 지정. 개념·검증 예산은 0이다(논문 지정에 D·V 대상이 딸려 오면 안 된다).
 */
import type { StageMode } from "./stage-mode";

/** argv에서 `--name <value>`를 읽는다(값이 없으면 null). 러너의 나머지 플래그도 이 규약을 쓴다. */
export function readFlag(argv: readonly string[], name: string): string | null {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

export type RunBudget = {
  /** 그 회차에 손대는 논문 총수(A 큐가 먼저 쓰고 남은 만큼 B 큐). */
  paperLimit: number;
  /** 그 회차에 손대는 개념·분야 총수. 0이면 enrich를 아예 돌지 않는다. */
  enrichLimit: number;
  /** 그 회차에 손대는 검증 대상(신규 벤치마크 제안 slug) 총수. 0이면 V 큐를 아예 돌지 않는다. */
  verifyLimit: number;
  /** `--paper`로 지정된 논문 id(없으면 null) — 러너가 큐 대신 이 1편을 쓴다. */
  paperId: string | null;
  /**
   * 개념 예산이 0인 까닭. 러너의 "대상 0건" 안내가 **이 값에서 유도된다** — 0을 강제하는 규칙이
   * 여기 있으므로 안내가 그 규칙을 두 번째로 적으면 한쪽이 조용히 거짓말한다.
   *   null   = 0이 아니다
   *   "mode" = 이 stage가 enrich를 안 돈다(note·suggest·verify)
   *   "paper"= `--paper` 지정(단위가 논문이다)
   *   "off"  = 예산 자체가 0(정책의 '회당 개념 수'가 0이거나 인자로 0을 줬다) — 켜는 법을 안내한다
   */
  enrichZeroReason: "mode" | "paper" | "off" | null;
  /** 검증 예산이 0인 까닭 — enrichZeroReason과 같은 계약("mode" = note·suggest·enrich가 verify를 안 돈다). */
  verifyZeroReason: "mode" | "paper" | "off" | null;
};

export type RunBudgetInput = {
  mode: StageMode;
  argv: readonly string[];
  policy: { limitPerRun: number; enrichLimitPerRun: number; verifyLimitPerRun: number };
};

/**
 * 회차 수(0 이상의 정수)로 읽는다. 못 읽으면 **throw** — 이 모듈이 `--paper`+`--stage enrich`를 막는
 * 근거와 같다("조용히 흘리면 예상 못 한 일이 벌어진다"). 구체적으로: `--enrich-limit e3` 오타를
 * NaN으로 통과시키면 `NaN <= 0`이 false라 "개념 수 0(끔)" 안내조차 안 뜨고, /status는 "개념 보강
 * 대기 251종"이라 말하는데 러너는 `대상 0건`으로 조용히 끝난다.
 *
 * 상한은 안 둔다(API의 0~50과 다른 점). 이쪽은 수동 디버깅 경로라 `--limit 100`으로 밀린 백로그를
 * 한 번에 태우는 것이 정당한 사용이고, 예약 러너가 읽는 정책 값은 API가 이미 막는다.
 */
function parseCount(raw: string | null, flag: string, fallback: number): number {
  if (raw == null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${flag} 값이 잘못됐다: "${raw}" (0 이상의 정수여야 한다)`);
  }
  return n;
}

export function resolveRunBudget(input: RunBudgetInput): RunBudget {
  const { mode, argv, policy } = input;
  const paperId = readFlag(argv, "paper");
  const limitArg = readFlag(argv, "limit");
  const enrichLimitArg = readFlag(argv, "enrich-limit");
  const verifyLimitArg = readFlag(argv, "verify-limit");

  // 논문 id는 D·V 대상이 될 수 없다(D의 단위는 개념·분야, V의 단위는 제안 slug다). 조용히 A→B로
  // 흘리면 `--stage enrich`를 친 사용자가 예상하지 못한 구독을 쓴다 — parseStageMode의 throw와 같은 판단이다.
  if (paperId != null && mode === "enrich") {
    throw new Error("--paper는 논문 지정이라 --stage enrich와 함께 쓸 수 없다(D의 단위는 개념·분야다)");
  }
  if (paperId != null && mode === "verify") {
    throw new Error("--paper는 논문 지정이라 --stage verify와 함께 쓸 수 없다(V의 단위는 신규 벤치마크 제안이다)");
  }

  // mode enrich·verify엔 논문 큐가 없다. 0으로 두면 로그가 "논문 0편"을 정직하게 말한다(쓰이지 않는 숫자를
  // 예산처럼 찍으면 이력을 읽는 사람이 그만큼 돌았다고 오해한다).
  const paperLimit =
    mode === "enrich" || mode === "verify" ? 0 : paperId ? 1 : parseCount(limitArg, "--limit", policy.limitPerRun);

  // 검증 예산 — 개념 예산과 같은 층위의 규칙(enrich 동형): stage 선택·논문 지정이 예산보다 상위 판단이라
  // note·suggest·enrich와 --paper에선 --verify-limit을 명시해도 0이고, `--stage verify`에선 --limit이 검증 예산 자리에
  // 선다(그 모드엔 논문 큐가 없다). 명시 플래그(--verify-limit)가 오면 그쪽이 이긴다.
  const verifyLimit =
    mode === "note" || mode === "suggest" || mode === "enrich" || paperId != null
      ? 0
      : verifyLimitArg != null
        ? parseCount(verifyLimitArg, "--verify-limit", 0)
        : mode === "verify" && limitArg != null
          ? parseCount(limitArg, "--limit", 0)
          : policy.verifyLimitPerRun;
  const verifyZeroReason =
    mode === "note" || mode === "suggest" || mode === "enrich"
      ? ("mode" as const)
      : paperId != null
        ? ("paper" as const)
        : verifyLimit <= 0
          ? ("off" as const)
          : null;

  // stage 선택·논문 지정이 예산보다 상위 판단이다 — 아래 두 갈래는 --enrich-limit을 명시해도 0이다.
  // verify도 D를 안 돈다(V 큐 전용 모드) — 개념 예산은 mode 사유로 0.
  if (mode === "note" || mode === "suggest" || mode === "verify")
    return { paperLimit, enrichLimit: 0, verifyLimit, paperId, enrichZeroReason: "mode", verifyZeroReason };
  if (paperId != null)
    return { paperLimit, enrichLimit: 0, verifyLimit, paperId, enrichZeroReason: "paper", verifyZeroReason };

  const enrichLimit =
    enrichLimitArg != null
      ? parseCount(enrichLimitArg, "--enrich-limit", 0)
      : mode === "enrich" && limitArg != null
        ? parseCount(limitArg, "--limit", 0)
        : policy.enrichLimitPerRun;

  return {
    paperLimit, enrichLimit, verifyLimit, paperId,
    enrichZeroReason: enrichLimit <= 0 ? "off" : null, verifyZeroReason,
  };
}
