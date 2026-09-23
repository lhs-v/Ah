/**
 * 시간당 상한(잡별)과 일일 총량(전역) — 데몬의 예산 두 가지(실행 구조 리뉴얼 스펙 §3·J4). 순수·시각 주입.
 *
 * 왜 "회차 예산"이 아니라 시간 창인가(J4): 회차(한 번 깨어나 N편) 단위는 깨우는 리듬이 바뀌면 호출 수가
 * 같이 바뀐다 — 30초 안전망이 있는 데몬에서 "회당 10편"이 시간당 몇 편인지 아무도 모른다. "지난 60분
 * 동안 몇 단위를 끝냈나"는 깨우는 방식과 무관하게 같은 뜻이다.
 *
 * 왜 메모리인가: 이력(job_runs)은 틱 단위 묶음 행이라(§5) 60분 창의 경계를 행에서 다시 읽을 수 없고,
 * 60분짜리 기억을 DB에 두면 판정마다 질의가 는다. 재시작하면 창이 비는 대가는 최대 한 시간치 상한 1회분이고
 * 그 바깥 울타리가 일일 총량이다(기동 시 오늘치 이력으로 `add(now, n)` 시드 — T6).
 *
 * 링인 이유: 상한이 N이면 "창 안 기록 수"를 N까지만 셀 수 있으면 된다. 가장 최근 N개만 들고 있어도 답이
 * 같다 — 창 안 실제 건수가 N 이상이면 최근 N개가 전부 창 안이라 N으로 세고, N 미만이면 창 안 기록이 전부
 * 최근 N개 안에 있다. 그래서 수동 실행(상한 무시)이 링을 넘쳐도 답이 틀리지 않고, 며칠 사는 프로세스에서
 * 배열이 자라지 않는다(failure-cooldown이 Map 상한을 두는 것과 같은 걱정).
 */

const HOUR_MS = 60 * 60_000;

/** 상한 정규화 — 비유한값·음수는 0(= 끔), 소수는 내림. 링 길이가 곧 상한이라 정수여야 한다. */
function normLimit(perHour: number): number {
  return Number.isFinite(perHour) ? Math.max(0, Math.floor(perHour)) : 0;
}

export class RateWindow {
  /** 완료 시각(ms). 길이 = 상한. */
  private ring: number[];
  /** 다음 기록이 들어갈 자리 = 링이 찼을 때 가장 오래된 기록의 자리. */
  private head = 0;
  /** 채워진 칸 수(≤ 길이). 안 찬 동안은 0..filled-1이 기록이다. */
  private filled = 0;

  constructor(perHour: number) {
    this.ring = new Array<number>(normLimit(perHour)).fill(0);
  }

  get perHour(): number {
    return this.ring.length;
  }

  /** 한 단위를 끝냈다(완료 시각). 상한 0이면 기억할 자리가 없다 — 그 잡은 어차피 안 뽑힌다. */
  record(now: Date): void {
    const cap = this.ring.length;
    if (cap === 0) return;
    this.ring[this.head] = now.getTime();
    this.head = (this.head + 1) % cap;
    this.filled = Math.min(this.filled + 1, cap);
  }

  /** 지금 더 할 수 있는 단위 수. 창은 (now-60분, now] — 정확히 60분 전 기록은 이미 빠졌다
   *  (failure-cooldown의 "경계에서 풀린다"와 같은 규칙). */
  remaining(now: Date): number {
    const t = now.getTime();
    let used = 0;
    for (let i = 0; i < this.filled; i++) if (t - this.ring[i] < HOUR_MS) used += 1;
    return this.ring.length - used;
  }

  /** 정책에서 상한이 바뀌었다 — 가장 최근 기록을 새 길이만큼 보존해 링을 다시 만든다. 링을 새로
   *  만들기만 하면 [저장] 한 번으로 한 시간치 상한을 새로 얻는 구멍이 생긴다. */
  resize(perHour: number): void {
    const cap = normLimit(perHour);
    if (cap === this.ring.length) return;
    const chrono = this.chronological();
    const keep = chrono.slice(Math.max(0, chrono.length - cap));
    this.ring = new Array<number>(cap).fill(0);
    this.head = 0;
    this.filled = 0;
    for (const t of keep) this.record(new Date(t));
  }

  /** 기록을 오래된 것부터. 안 찬 동안 head = filled라 0..filled-1, 찬 뒤엔 head부터 한 바퀴다. */
  private chronological(): number[] {
    const cap = this.ring.length;
    const out: number[] = [];
    for (let i = 0; i < this.filled; i++) out.push(this.ring[(this.head - this.filled + i + cap) % cap]);
    return out;
  }
}

/** 로컬 날짜 열쇠 — 창 판정(inWindow가 now.getHours())과 같은 시계를 쓴다: 데몬 프로세스의 로컬 시간대. */
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export type DailyCounter = {
  /** 호출(단위) n개를 셌다. 기동 시엔 오늘치 이력 합으로 한 번 시드한다. */
  add(now: Date, n?: number): void;
  /** 오늘(로컬) 센 수. 날짜가 바뀌었으면 0부터. */
  count(now: Date): number;
  /** 총량까지 남은 양. cap null = 총량 없음(null). 0 아래로 내려가지 않는다. */
  remaining(now: Date, cap: number | null): number | null;
};

/**
 * 전역 일일 총량 카운터(usesProvider 잡 합 — 무엇을 1로 셀지는 호출부 T6이 정한다). 자정 리셋은
 * 타이머가 아니라 **읽을 때** 날짜 열쇠를 비교해서 한다 — 데몬이 자정에 잠들어 있어도 어긋나지 않는다.
 */
export function dailyCounter(): DailyCounter {
  let key = "";
  let n = 0;
  const roll = (now: Date) => {
    const k = dayKey(now);
    if (k !== key) { key = k; n = 0; }
  };
  return {
    add(now, k = 1) { roll(now); n += k; },
    count(now) { roll(now); return n; },
    remaining(now, cap) {
      if (cap == null) return null;
      roll(now);
      return Math.max(0, cap - n);
    },
  };
}
