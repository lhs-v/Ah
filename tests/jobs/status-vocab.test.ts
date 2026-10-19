// 실행 구조 리뉴얼 §5 — 상태 5어휘의 화면 라벨·색 한 벌. 종전 이력 화면은 ok 불리언만 보고 blocked·aborted를
// "실패"로 칠했다(스펙 §1) — 여기서 "막힘·중단·부분은 실패가 아니다"를 표로 못박는다.
import { describe, it, expect } from "vitest";
import { STATUS_VOCAB, IN_PROGRESS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";

describe("STATUS_VOCAB", () => {
  it("5어휘 전부(ok·partial·failed·blocked·aborted)", () => {
    expect(Object.keys(STATUS_VOCAB).sort()).toEqual(["aborted", "blocked", "failed", "ok", "partial"]);
  });

  it("실패 색(bad)은 failed 하나뿐 — blocked(한도)·aborted(좌초)·partial은 실패로 칠하지 않는다", () => {
    const bad = Object.entries(STATUS_VOCAB).filter(([, v]) => v.tone === "bad").map(([k]) => k);
    expect(bad).toEqual(["failed"]);
    expect(STATUS_VOCAB.blocked.label).not.toContain("실패");
    expect(STATUS_VOCAB.aborted.label).not.toContain("실패");
  });

  it("라벨 표", () => {
    expect(Object.fromEntries(Object.entries(STATUS_VOCAB).map(([k, v]) => [k, `${v.label}/${v.tone}`]))).toEqual({
      ok: "성공/ok", partial: "부분/warn", failed: "실패/bad", blocked: "막힘(한도)/warn", aborted: "중단(프로세스 종료)/muted", // 2026-10-19 — 좌초 = 회차 도중 프로세스가 죽은 것
    });
  });

  it("진행 중 행(finished_at null)과 톤 색 표", () => {
    expect(IN_PROGRESS_VOCAB).toEqual({ label: "진행 중", tone: "warn" });
    expect(TONE_COLOR).toEqual({ ok: "var(--ok)", warn: "var(--accent-gold)", bad: "var(--err)", muted: "var(--muted)" });
  });
});
