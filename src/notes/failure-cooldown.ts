/**
 * T9 리뷰 R1 ① — 실패한 논문을 잠시 대상에서 빼 두는 **프로세스 내 기억**(순수·시각 주입).
 *
 * 왜 필요한가: 노트 생성이 실패하면 그 논문은 노트가 없는 상태 그대로라 **다음 선별에도 또 뽑힌다**.
 * 회차 = 프로세스였을 땐 작업 스케줄러의 매시 재기동이 그 사이에 강제 간격을 줬지만, 데몬은 30초 안전망이 곧바로
 * 다시 판정하므로 "결정적으로 실패하는 1편"이 백오프 없는 연속 LLM 호출을 만든다(구독을 태운다).
 *
 * 이 모듈은 메모리 책(대기 곡선의 계산 자리)이다. 처음엔 이것뿐이었는데("재시작하면 한 번 더 해 보는 것이 맞다"), 데몬 재시작이
 * 잦아(로그상 44회) 결정적으로 실패하는 단위가 재시작마다 다시 시도됐다 — 10-05부터 연속 실패 수를 `job_unit_failures`에 남기고
 * 재시작 뒤 restore()로 이 책을 시드한다(src/jobs/runners/cooldown.ts — 곡선·상한은 여기 것 그대로). 사람이 /status에서
 * [지금 실행]·[재개]를 누르면 "지금 다시 해 보라"는 뜻이므로 호출부가 clear()로 전부 비운다.
 *
 * 한도(LimitError)는 여기 오지 않는다 — 그건 논문의 문제가 아니라 공급자의 벽이라 정책 일시정지가
 * 받는다(§8.3). 여기 들어오는 것은 그 밖의 실패(파싱·DB·CLI 고장)뿐이다.
 *
 * **지수 백오프**(최종 리뷰 I-4): 평탄한 60분이면 결정적으로 고장난 논문 1편이 하루 24번 같은 실패를
 * 반복한다(구독을 태우고 이력을 실패로 채운다). 그래서 대기는 `base * 2^(n-1)`로 늘고 상한은
 * NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS(24시간)다 — 일시 장애는 종전과 같은 리듬(첫 실패 = base)으로
 * 곧 재시도되고, 영구 고장만 점점 조용해진다. 횟수는 clear()(run_now·resume)로만 0이 된다:
 * 억제가 만료돼 다시 시도했다가 또 실패하면 **그다음 대기가 두 배**여야 백오프가 의미를 갖는다.
 */
import { NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS } from "@/db/schema";

export type FailureCooldown = {
  /** 이 논문이 방금 실패했다. 같은 id를 다시 넣으면 **횟수가 1 오르고** 그 시각부터 새로 센다. */
  add(id: string, now: Date): void;
  /** 저장된 실패 기억을 되살린다(데몬 재시작 뒤 시드 — src/jobs/runners/cooldown.ts). 횟수를 올리지 않고 그대로 놓는다 —
   *  이미 더 새로운 기록이 있으면 건드리지 않는다. 대기·만료는 add로 쌓인 기록과 같은 규칙(failureWaitMs·상한)이다. */
  restore(id: string, lastFailedAt: Date, failures: number): void;
  /** 아직 억제 중인가(경계는 열려 있다 — 정확히 주기가 지나면 다시 시도한다). */
  shouldSkip(id: string, now: Date): boolean;
  /** 아직 억제 중인 id 전부(만료된 것은 빠진다) — 백로그 판정에서 `not in`으로 빼기 위한 창.
   *  이게 없으면 억제 중인 논문이 백로그 수에 계속 잡혀 데몬이 30초마다 비싼 선별을 되살린다. */
  activeIds(now: Date): string[];
  /** 전부 비운다(run_now·resume) — **실패 횟수도 0으로**(사람이 "지금 다시"라고 했다). */
  clear(): void;
  /** 기억 중인 논문 수 — 테스트·로그용(며칠 사는 프로세스에서 Map이 자라지 않는지 본다). */
  size(): number;
};

/** n번째 실패(1부터) 뒤의 대기. `base * 2^(n-1)`, 상한 maxMs. 상한에 닿은 뒤로는 계속 상한이다.
 *  지수는 2^30에서 잘라 Infinity·정밀도 손실을 막는다(1시간 기준 2^30시간이면 이미 상한의 수백만 배). */
export function failureWaitMs(attempt: number, baseMs: number, maxMs: number): number {
  const steps = Math.min(Math.max(attempt, 1) - 1, 30);
  return Math.min(baseMs * 2 ** steps, maxMs);
}

export function createFailureCooldown(
  cooldownMs: number,
  maxMs: number = NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS,
): FailureCooldown {
  /** id → { at: 마지막 실패 시각, n: 누적 실패 횟수 }. */
  const failed = new Map<string, { at: number; n: number }>();
  const waitOf = (n: number) => failureWaitMs(n, cooldownMs, maxMs);
  /** 지금 건너뛸 대상인가 — 대기가 아직 안 끝났나(경계는 열려 있다). */
  const waiting = (e: { at: number; n: number }, now: Date) => now.getTime() - e.at < waitOf(e.n);
  /**
   * 기억을 놓을 때 — 마지막 실패로부터 **상한(maxMs)이 지났을 때**다. 대기 만료(waiting=false)로
   * 지우면 안 된다: 억제가 풀려 다시 시도했다가 또 실패했을 때 횟수가 0에서 다시 시작해
   * 백오프가 영원히 1단계에 묶인다(그게 고치려던 고장이다). 상한까지 조용했던 논문은 하루 넘게
   * 손대지 않은 것이니 새 논문처럼 대해도 된다 — 이 규칙이 Map의 상한도 함께 준다.
   */
  const stale = (e: { at: number; n: number }, now: Date) => now.getTime() - e.at >= maxMs;
  return {
    add(id, now) {
      // 새 기록이 들어오는 김에 오래된 것을 치운다 — 별도 청소 타이머를 두지 않기 위한 관례
      // (데몬은 며칠을 사는데 실패 id가 쌓이기만 하면 그 자체가 새는 곳이 된다).
      for (const [key, e] of failed) if (key !== id && stale(e, now)) failed.delete(key);
      const prev = failed.get(id);
      // 상한까지 조용했던 기록은 잇지 않는다(위 stale 논증 — 자기 자신도 같은 규칙).
      const n = prev && !stale(prev, now) ? prev.n + 1 : 1;
      failed.set(id, { at: now.getTime(), n });
    },
    restore(id, lastFailedAt, failures) {
      const prev = failed.get(id);
      if (prev != null && prev.at >= lastFailedAt.getTime()) return;
      failed.set(id, { at: lastFailedAt.getTime(), n: Math.max(1, failures) });
    },
    shouldSkip(id, now) {
      const e = failed.get(id);
      if (e == null) return false;
      if (stale(e, now)) { failed.delete(id); return false; }
      return waiting(e, now);
    },
    activeIds(now) {
      const live: string[] = [];
      for (const [key, e] of failed) {
        if (stale(e, now)) failed.delete(key);
        else if (waiting(e, now)) live.push(key);
      }
      return live;
    },
    clear() { failed.clear(); },
    size() { return failed.size; },
  };
}
