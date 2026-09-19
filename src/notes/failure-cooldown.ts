/**
 * T9 리뷰 R1 ① — 실패한 논문을 잠시 대상에서 빼 두는 **프로세스 내 기억**(순수·시각 주입).
 *
 * 왜 필요한가: 노트 생성이 실패하면 그 논문은 노트가 없는 상태 그대로라 **다음 선별에도 또 뽑힌다**.
 * 회차 = 프로세스였을 땐 OS 60분 틱이 그 사이에 강제 간격을 줬지만, 데몬은 30초 안전망이 곧바로
 * 다시 판정하므로 "결정적으로 실패하는 1편"이 백오프 없는 연속 LLM 호출을 만든다(구독을 태운다).
 *
 * 왜 DB가 아니라 메모리인가: 이건 이력이 아니라 **이 프로세스의 예의**다. 재시작하면 한 번 더 해
 * 보는 것이 맞고(환경 문제였을 수 있다), 스키마는 닫혀 있다(새 컬럼 금지). 사람이 /status에서
 * [지금 실행]·[재개]를 누르면 "지금 다시 해 보라"는 뜻이므로 호출부가 clear()로 전부 비운다.
 *
 * 한도(LimitError)는 여기 오지 않는다 — 그건 논문의 문제가 아니라 공급자의 벽이라 정책 일시정지가
 * 받는다(§8.3). 여기 들어오는 것은 그 밖의 실패(파싱·DB·CLI 고장)뿐이다.
 */
export type FailureCooldown = {
  /** 이 논문이 방금 실패했다. 같은 id를 다시 넣으면 그 시각부터 새로 센다. */
  add(id: string, now: Date): void;
  /** 아직 억제 중인가(경계는 열려 있다 — 정확히 주기가 지나면 다시 시도한다). */
  shouldSkip(id: string, now: Date): boolean;
  /** 아직 억제 중인 id 전부(만료된 것은 빠진다) — 백로그 판정에서 `not in`으로 빼기 위한 창.
   *  이게 없으면 억제 중인 논문이 백로그 수에 계속 잡혀 데몬이 30초마다 비싼 선별을 되살린다. */
  activeIds(now: Date): string[];
  /** 전부 비운다(run_now·resume). */
  clear(): void;
  /** 기억 중인 논문 수 — 테스트·로그용(며칠 사는 프로세스에서 Map이 자라지 않는지 본다). */
  size(): number;
};

export function createFailureCooldown(cooldownMs: number): FailureCooldown {
  const failedAt = new Map<string, number>();
  const expired = (at: number, now: Date) => now.getTime() - at >= cooldownMs;
  return {
    add(id, now) {
      // 새 기록이 들어오는 김에 만료된 것을 치운다 — 별도 청소 타이머를 두지 않기 위한 관례
      // (데몬은 며칠을 사는데 실패 id가 쌓이기만 하면 그 자체가 새는 곳이 된다).
      for (const [key, at] of failedAt) if (expired(at, now)) failedAt.delete(key);
      failedAt.set(id, now.getTime());
    },
    shouldSkip(id, now) {
      const at = failedAt.get(id);
      if (at == null) return false;
      if (expired(at, now)) { failedAt.delete(id); return false; }
      return true;
    },
    activeIds(now) {
      const live: string[] = [];
      // 조회하는 김에 만료분을 치운다(add와 같은 관례 — 청소 타이머를 따로 두지 않는다).
      for (const [key, at] of failedAt) {
        if (expired(at, now)) failedAt.delete(key);
        else live.push(key);
      }
      return live;
    },
    clear() { failedAt.clear(); },
    size() { return failedAt.size; },
  };
}
