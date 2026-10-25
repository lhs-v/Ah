/**
 * 운영 스케줄 신선도(§10) — 순수 계산. DB·시각 부수효과 없음(now를 주입받는다).
 *
 * 실무 관례: 크론 모니터의 "신선도 경보" · 상태 페이지 3색. 잡별 최소 간격을 진실로 삼아
 * "요일이 지나서 켠" 경우도 신선도가 판정한다(고정 시각은 규칙일 뿐).
 *
 * 실행 구조 리뉴얼(Task 10) — 간격의 원천은 잡 레지스트리 메타(`JOB_META[id].defaults.intervalDays`) 한 벌이다.
 * 예전 이 파일의 잡 간격 표는 주간 러너 가드·데몬 큐레이션 주기·신선도 카드가 함께 읽었는데, 주기 판정이
 * 데몬의 pickNextJob(src/jobs/scheduler.ts — periodic: lastDoneAt(ok ∪ 처리 1건 이상 partial) + intervalDays ≤ now)과 실패 백오프
 * (src/jobs/backoff.ts)로 옮겨 간 뒤에도 표가 여기 따로 있으면 한쪽만 고쳐지는 날이 온다. 그래서 여기 남는 것은
 * **화면의 신선도 판정**뿐이다(주간 러너의 6일 중복 가드는 러너와 함께 은퇴 — 데몬 기동 만회가 대신한다).
 * 카드의 간격은 **유효 정책**이다(audit A35 — 잡별 덮어쓰기 job_policy.interval_days ∪ 메타 기본값, /status/jobs·데몬과
 * 같은 resolveJobPolicy 원천). 이 모듈은 DB를 모르는 순수 계산으로 남는다 — 로더(status-data)가 간격 함수를 주입하고,
 * 주입이 없으면 메타 기본값이다(카드 판정이 표 하나로 테스트된다).
 */
import type { JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";

/** 마지막 성공 이후의 **연속 실패**(job_runs에서 읽어 온 사실) — at은 가장 최근 실패의 startedAt,
 *  n은 그 성공 이후 쌓인 실패 수. 계산은 job-runs.ts의 failureStreakOf 한 곳이고 판정은 src/jobs/backoff.ts다. */
export type RunFailure = { at: Date; n: number };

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

/** 상태 탭 ①에 노출하는 소스 — §10: S2·CWC·GitHub·conferences(전부 수확 잡 id다). */
export const FRESHNESS_SOURCES = ["s2", "cwc", "github", "conferences"] as const satisfies readonly JobId[];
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
  /** 마지막 신선 회차(종결된 ok ∪ partial)의 시작 시각 — 화면 "마지막 수확". */
  lastOk: Date | null;
  /** 마지막 신선 회차가 partial이었나(화면 "마지막 수확(부분)" — partial은 성공이 아니다, audit A35). */
  lastPartial: boolean;
  /** 마지막 수확으로부터 경과일(내림). 없으면 null. */
  daysAgo: number | null;
  /** 다음 예정까지 남은 일(내림, 음수=이미 지남). 로더가 /status/jobs와 같은 다음 시각(view.ts periodicNextAt)을
   *  주면 그것에서, 아니면 마지막 수확 + 간격에서 센다. 마지막 수확 없으면 null. */
  dueInDays: number | null;
  status: Freshness;
};

/** 신선도 소스의 간격(일) — 잡 메타 기본값. 주기 잡인데 값이 없으면 메타 선언 오류라 던진다(조용한 NaN 카드 금지). */
export function freshnessIntervalDays(source: FreshnessSource): number {
  const days = JOB_META[source].defaults.intervalDays;
  if (days == null) throw new Error(`신선도 소스 ${source}의 intervalDays 기본값이 없다 — src/jobs/registry-meta.ts 확인`);
  return days;
}

/** §10 ① 소스별 신선도 카드 — FRESHNESS_SOURCES 순서 고정. lastOkBySource = 소스별 마지막 신선 회차(job-runs
 *  lastFreshBySource — 종결된 ok ∪ partial). intervalOf = 유효 정책 간격(기본: 메타 기본값). extra.partial = 마지막
 *  신선 회차가 partial인 소스, extra.nextAt = /status/jobs와 같은 다음 도래 시각(audit A35). */
export function buildFreshnessCards(
  lastOkBySource: Partial<Record<FreshnessSource, Date>>,
  now: number,
  intervalOf: (source: FreshnessSource) => number = freshnessIntervalDays,
  extra: { partial?: ReadonlySet<FreshnessSource>; nextAt?: Partial<Record<FreshnessSource, Date>> } = {},
): FreshnessCard[] {
  return FRESHNESS_SOURCES.map((source) => {
    const intervalDays = intervalOf(source);
    const lastOk = lastOkBySource[source] ?? null;
    const daysAgo = lastOk == null ? null : Math.floor((now - lastOk.getTime()) / DAY);
    const dueAt = extra.nextAt?.[source]?.getTime() ?? (lastOk == null ? null : lastOk.getTime() + intervalDays * DAY);
    const dueInDays = lastOk == null || dueAt == null ? null : Math.floor((dueAt - now) / DAY);
    return {
      source,
      label: SOURCE_LABEL[source],
      intervalDays,
      lastOk,
      lastPartial: lastOk != null && (extra.partial?.has(source) ?? false),
      daysAgo,
      dueInDays,
      status: freshnessOf(lastOk, intervalDays, now),
    };
  });
}
