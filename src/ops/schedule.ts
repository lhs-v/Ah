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
