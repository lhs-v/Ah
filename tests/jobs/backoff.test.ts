/**
 * 잡 백오프(스펙 §3 "실패") — 주기 잡 회차 실패 → 1h×2ⁿ⁻¹(상한 24h). 산식은 failureWaitMs, 연속 실패는
 * failureStreakOf와 **같은 함수**여야 한다(규칙 두 벌 금지). partial은 연속을 끊고 1단계(1시간)만 기다린다.
 * 입력 행은 startedAt 내림차순(T6의 질의가 그렇게 준다 — runFailureStreak와 같은 모양).
 */
import { describe, it, expect } from "vitest";
import { NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS } from "@/db/schema";
import { failureWaitMs } from "@/notes/failure-cooldown";
import { backoffUntil, jobBackoffUntil, type RunRowLite } from "@/jobs/backoff";

const HOUR = 3_600_000;
const at = (h: number) => new Date(`2026-09-20T${String(h).padStart(2, "0")}:00:00Z`);
const plus = (d: Date, hours: number) => new Date(d.getTime() + hours * HOUR);
// 성공 판정은 status + finished_at(isOkRun — audit A33). 종결된 회차만 쓴다.
const run = (h: number, status: RunRowLite["status"]): RunRowLite =>
  ({ startedAt: at(h), finishedAt: at(h), status });

describe("backoffUntil — 마지막 실패 + 1h×2ⁿ⁻¹(상한 24h)", () => {
  it("실패가 없으면 null(백오프 없음)", () => {
    expect(backoffUntil(null)).toBeNull();
  });

  const rows: Array<[n: number, hours: number]> = [[1, 1], [2, 2], [3, 4], [5, 16], [6, 24], [12, 24]];
  for (const [n, hours] of rows) {
    it(`연속 ${n}회 → 마지막 실패 + ${hours}시간`, () => {
      expect(backoffUntil({ at: at(0), n })).toEqual(plus(at(0), hours));
    });
  }

  it("산식은 failureWaitMs 한 벌이다(논문 실패 억제·큐레이션 백오프와 같은 규칙)", () => {
    for (const n of [1, 2, 3, 4, 7, 30]) {
      expect(backoffUntil({ at: at(0), n })!.getTime() - at(0).getTime())
        .toBe(failureWaitMs(n, NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS));
    }
  });
});

describe("jobBackoffUntil — job_runs 최근 행(내림차순) → 백오프 만료", () => {
  const table: Array<[string, RunRowLite[], Date | null]> = [
    ["이력 없음 → null", [], null],
    ["최신이 성공 → null(그 앞 실패는 갚은 빚)", [run(9, "ok"), run(8, "failed")], null],
    ["실패 1회 → +1h", [run(9, "failed"), run(8, "ok")], plus(at(9), 1)],
    ["실패 2회 연속 → 가장 최근 실패 +2h", [run(9, "failed"), run(8, "failed"), run(7, "ok")], plus(at(9), 2)],
    ["blocked는 세지도 끊지도 않는다(한도는 잡의 고장이 아니다)", [run(9, "blocked"), run(8, "failed")], plus(at(8), 1)],
    ["blocked만 → null", [run(9, "blocked")], null],
    ["aborted는 센다(재기동 증폭 방지)", [run(9, "aborted"), run(8, "aborted"), run(7, "ok")], plus(at(9), 2)],
    ["최신이 partial → 다음 틱(+1h)까지만", [run(9, "partial"), run(8, "failed"), run(7, "failed")], plus(at(9), 1)],
    ["partial이 이어져도 대기는 늘지 않는다", [run(9, "partial"), run(8, "partial"), run(7, "partial")], plus(at(9), 1)],
    ["blocked 뒤의 partial도 partial 규칙", [run(9, "blocked"), run(8, "partial")], plus(at(8), 1)],
    ["partial이 연속 실패를 끊는다(한 걸음은 나아갔다)", [run(9, "failed"), run(8, "partial"), run(7, "failed"), run(6, "failed")], plus(at(9), 1)],
    ["성공 뒤의 과거 partial은 무관", [run(9, "ok"), run(8, "partial")], null],
  ];
  for (const [name, rows, expected] of table) {
    it(name, () => { expect(jobBackoffUntil(rows)).toEqual(expected); });
  }

  // 2026-10-19 B4 — 공급자 아닌 막힘(임베딩 서버 Ollama 연결 안 됨, summary.blockedReason "embed:ollama")은 정지할 공급자가 없어
  // 대기 0이면 서버가 뜰 때까지 30초마다 회차를 다시 연다 — partial과 같은 1단계 대기, 연속 실패는 늘리지 않는다.
  it("임베딩 막힘(embed:ollama)은 partial처럼 +1h(늘지 않음) · 한도 막힘(limit:*·요약 없음)은 종전대로 세지도 끊지도 않는다", () => {
    const embed = (h: number): RunRowLite => ({ ...run(h, "blocked"), summary: { blockedReason: "embed:ollama", error: "임베딩 서버(Ollama) 연결 안 됨 — fetch failed" } });
    expect(jobBackoffUntil([embed(9)])).toEqual(plus(at(9), 1));
    expect(jobBackoffUntil([embed(9), embed(8), embed(7)])).toEqual(plus(at(9), 1));
    expect(jobBackoffUntil([embed(9), run(8, "failed"), run(7, "failed")])).toEqual(plus(at(9), 1)); // 연속 실패를 끊는다
    expect(jobBackoffUntil([{ ...run(9, "blocked"), summary: { blockedReason: "limit:claude", resetAt: null } }])).toBeNull();
  });

  it("partial은 status만으로 판정한다(구 ok 칸을 읽지 않는다 — audit A33)", () => {
    expect(jobBackoffUntil([run(9, "partial"), run(8, "failed")])).toEqual(plus(at(9), 1));
    expect(jobBackoffUntil([run(9, "failed"), run(8, "partial"), run(7, "failed")])).toEqual(plus(at(9), 1));
  });
});
