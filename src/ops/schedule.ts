/**
 * 운영 스케줄 신선도(§10) — 순수 계산. DB·시각 부수효과 없음(now를 주입받는다).
 *
 * 실무 관례: 크론 모니터의 "신선도 경보" · 상태 페이지 3색. 잡별 최소 간격을 진실로 삼아
 * "요일이 지나서 켠" 경우도 신선도가 실행 여부를 결정한다(고정 시각은 규칙일 뿐).
 */

/** 잡별 최소 간격(일) — §10 사용자 확정: conferences 14, 나머지 7. */
export const JOB_INTERVAL_DAYS = {
  weekly: 7,
  cwc: 7,
  github: 7,
  conferences: 14,
  s2: 7,
  authors: 7,
  rebuild: 7,
  judge: 7,
  evolution: 7,
  curate: 7, // 개념 큐레이션(개념 층 §3.1) — 데몬이 배치 틱에서 스스로 잰다(주간 스텝 없음 · R5). 신선도 카드 밖.
  notes: 1, // H-5 노트 러너 — 야간 매일 배치(신선도 카드엔 미노출, FRESHNESS_SOURCES 밖).
} as const;

export type JobName = keyof typeof JOB_INTERVAL_DAYS;

/** 러너 자체의 신선도 가드(일) — 마지막 weekly 성공이 이 안이면 중복 실행 skip. */
export const RUNNER_GUARD_DAYS = 6;

const DAY = 86_400_000;

export type Freshness = "fresh" | "warn" | "stale";

/**
 * 마지막 성공 시각과 잡 간격으로 3색 판정.
 *  - 마지막 성공 없음 → stale(한 번도 안 돔).
 *  - 경과 ≤ 간격 → fresh, 간격 ~ 2×간격 → warn, 2×간격 초과 → stale.
 */
export function freshnessOf(lastOk: Date | null, intervalDays: number, now: number): Freshness {
  if (lastOk == null) return "stale";
  const days = (now - lastOk.getTime()) / DAY;
  if (days <= intervalDays) return "fresh";
  if (days <= intervalDays * 2) return "warn";
  return "stale";
}

/** 상태 탭 ①에 노출하는 소스 — §10: S2·CWC·GitHub·conferences. */
export const FRESHNESS_SOURCES = ["s2", "cwc", "github", "conferences"] as const;
export type FreshnessSource = (typeof FRESHNESS_SOURCES)[number];

export const SOURCE_LABEL: Record<FreshnessSource, string> = {
  s2: "S2 계량",
  cwc: "CWC 리더보드",
  github: "GitHub 속도",
  conferences: "학회 라벨",
};

export type FreshnessCard = {
  source: FreshnessSource;
  label: string;
  intervalDays: number;
  lastOk: Date | null;
  /** 마지막 성공으로부터 경과일(내림). 없으면 null. */
  daysAgo: number | null;
  /** 다음 예정까지 남은 일(내림, 음수=이미 지남). 마지막 성공 없으면 null. */
  dueInDays: number | null;
  status: Freshness;
};

/** §10 ① 소스별 신선도 카드 — FRESHNESS_SOURCES 순서 고정. */
export function buildFreshnessCards(
  lastOkBySource: Partial<Record<FreshnessSource, Date>>,
  now: number,
): FreshnessCard[] {
  return FRESHNESS_SOURCES.map((source) => {
    const intervalDays = JOB_INTERVAL_DAYS[source];
    const lastOk = lastOkBySource[source] ?? null;
    const daysAgo = lastOk == null ? null : Math.floor((now - lastOk.getTime()) / DAY);
    const dueInDays =
      lastOk == null ? null : Math.floor((lastOk.getTime() + intervalDays * DAY - now) / DAY);
    return {
      source,
      label: SOURCE_LABEL[source],
      intervalDays,
      lastOk,
      daysAgo,
      dueInDays,
      status: freshnessOf(lastOk, intervalDays, now),
    };
  });
}

/** 러너 신선도 가드 — 마지막 weekly 성공이 RUNNER_GUARD_DAYS 이내면 skip(중복 방지). */
export function runnerShouldSkip(lastWeeklyOk: Date | null, now: number): boolean {
  if (lastWeeklyOk == null) return false;
  return (now - lastWeeklyOk.getTime()) / DAY < RUNNER_GUARD_DAYS;
}

/**
 * 개념 큐레이션 주기가 됐나(개념 층 §3.1 · R5) — 데몬의 배치 틱이 이 답을 planNextWork에 싣는다.
 *
 * 주간 러너가 아니라 데몬이 주기를 재는 이유: NOTIFY만 보내는 주간 스텝은 데몬이 꺼져 있던 주에
 * 통째로 유실되고(신호엔 run_now 같은 플래그가 없다), 그렇다고 주간 쪽에서 job_runs 'curate' ok 행을
 * 남기면 **일하기도 전에** runCurate의 since가 앞당겨져 그 사이 생긴 개념이 영영 후보에서 빠진다.
 * 그래서 'curate' 행의 주인은 실제로 돈 데몬 하나이고, 주기는 그 행에서 직접 읽는다.
 * 경계(정확히 간격일)를 도래로 치는 것은 freshnessOf(`days <= intervalDays` = fresh)와 반대인데,
 * 의도한 것이다 — 저쪽은 "아직 신선한가"(관대하게)이고 이쪽은 "이제 돌릴까"(제때)다.
 */
export function curateDue(lastOk: Date | null, now: number): boolean {
  if (lastOk == null) return true;
  return now - lastOk.getTime() >= JOB_INTERVAL_DAYS.curate * DAY;
}
