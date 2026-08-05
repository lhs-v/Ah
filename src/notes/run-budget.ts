/**
 * 한 회차의 **두 예산** 해석(순수) — CLI 인자 + 정책 → `{ paperLimit, enrichLimit }`.
 *
 * 예산이 둘인 이유는 단위와 비용이 다르기 때문이다: 논문 1편은 `claude -p` 2회(Pass A→B),
 * 개념·분야 1종은 1회(Pass D)다. 한 숫자로 합치면 회당 호출 수 예측이 깨진다(설계 §8).
 * 사용자의 심상도 둘이다 — "회당 몇 편"과 "회당 몇 종".
 *
 * 러너 본체(`scripts/note-run.ts`)는 import하면 main()이 도는 데다 `claudeP`가 `execFileSync`
 * 직결이라 테스트가 못 부른다. 그래서 검증이 필요한 판단만 여기로 뺀다(pass-mode.ts·claude-args.ts·
 * note-run-guard.ts와 같은 관례).
 *
 * ## CLI 규칙(note-run.ts 머리말의 사용법과 같은 내용)
 *   --limit N        논문 예산. **`--pass d`에서는 개념 예산**을 뜻한다 — 그 모드엔 논문 큐가 없어
 *                    `--limit`이 가리킬 대상이 개념뿐이기 때문이다. Task 9의 수용 명령
 *                    (`--pass d --limit 1` = 개념 정확히 1종)이 이 규칙 위에 선다.
 *   --enrich-limit N 개념 예산(명시). `--pass d`에서 `--limit`과 함께 오면 이쪽이 이긴다.
 *   --paper <id>     논문 1편 지정. 개념 예산은 0이다(논문 지정에 D 대상이 딸려 오면 안 된다).
 */
import type { PassMode } from "./pass-mode";

export type RunBudget = {
  /** 그 회차에 손대는 논문 총수(A 큐가 먼저 쓰고 남은 만큼 B 큐). */
  paperLimit: number;
  /** 그 회차에 손대는 개념·분야 총수. 0이면 Pass D를 아예 돌지 않는다. */
  enrichLimit: number;
};

export type RunBudgetInput = {
  mode: PassMode;
  limitArg: string | null;
  enrichLimitArg: string | null;
  paperArg: string | null;
  policy: { limitPerRun: number; enrichLimitPerRun: number };
};

export function resolveRunBudget(input: RunBudgetInput): RunBudget {
  const { mode, limitArg, enrichLimitArg, paperArg, policy } = input;

  // 논문 id는 D 대상이 될 수 없다(D의 단위는 개념·분야다). 조용히 A→B로 흘리면 `--pass d`를 친
  // 사용자가 예상하지 못한 구독을 쓴다 — parsePassMode가 오타를 throw로 막는 것과 같은 판단이다.
  if (paperArg != null && mode === "d") {
    throw new Error("--paper는 논문 지정이라 --pass d와 함께 쓸 수 없다(D의 단위는 개념·분야다)");
  }

  // mode d엔 논문 큐가 없다. 0으로 두면 로그가 "논문 0편"을 정직하게 말한다(쓰이지 않는 숫자를
  // 예산처럼 찍으면 이력을 읽는 사람이 그만큼 돌았다고 오해한다).
  const paperLimit = mode === "d" ? 0 : paperArg ? 1 : Number(limitArg ?? policy.limitPerRun);

  const enrichLimit =
    paperArg != null || mode === "a" || mode === "b"
      ? 0 // pass 선택·논문 지정이 예산보다 상위 판단이다(--enrich-limit을 명시해도 마찬가지)
      : Number(enrichLimitArg ?? (mode === "d" ? limitArg : null) ?? policy.enrichLimitPerRun);

  return { paperLimit, enrichLimit };
}
