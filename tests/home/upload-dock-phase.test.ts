/**
 * 업로드 독의 **전이 술어**(리뷰 라운드 1 C1·C2) — 독이 "끝났다"를 잘못 읽으면 사람을 빈 큐로 보낸다.
 *
 * 실사고: 첫 구현은 `status === "ready" || stage !== "repair"`로 넘어갔다. 그런데 `getJourneyStage`의
 * `done`은 "사람이 할 일이 없다"는 뜻이지 "수집이 끝났다"가 아니다 — 방금 업로드한 processing 논문은
 * 3번 규칙(ready)을 못 지나 4·5번으로 흘러 **done**으로 나온다. 그래서 독은 첫 틱에 링크로 바뀌고,
 * 그 링크(/inbox?paper=)는 큐에 없는 논문을 가리켜 빈 화면이 된다.
 *
 * 그래서 술어를 세 값으로 쪼갠다: 아직 기다릴 것(processing) · 큐에 섰다(queued, /inbox) ·
 * 사람 할 일 없이 끝났다(ready, /papers). 판정 재료는 status와 stage 둘 다다 — 하나로는 못 가른다.
 */
import { describe, it, expect } from "vitest";
import { dockPhaseFor, shouldKeepPolling, POLL_MS, POLL_CAP_MS, POLL_MAX_TICKS } from "@/app/home/upload-dock-phase";
import type { JourneyStage } from "@/journey/stage";

type Row = [PaperStatus, JourneyStage, "processing" | "queued" | "ready", string];
type PaperStatus = "processing" | "needs_review" | "ready" | "failed";

const TABLE: Row[] = [
  ["processing", "repair", "processing", "막 올라와 PDF도 없는 상태 — 기다린다"],
  ["processing", "done", "processing", "★ 회귀 자리: done은 '수집 끝'이 아니라 '사람 할 일 없음'이다"],
  ["ready", "confirm_meta", "queued", "도착 확인 카드가 큐에 섰다"],
  ["ready", "classify", "queued", "분류 카드가 큐에 섰다"],
  ["ready", "suggest", "queued", "연결 제안이 큐에 섰다"],
  ["ready", "done", "ready", "사람 할 일 없이 끝남 — 논문 페이지로"],
  ["failed", "repair", "queued", "실패도 큐다(복구 카드가 기다린다)"],
  ["needs_review", "repair", "queued", "검토 대기도 큐다"],
];

describe("dockPhaseFor — 전이 표", () => {
  for (const [status, stage, expected, why] of TABLE) {
    it(`${status} + ${stage} → ${expected} (${why})`, () => {
      expect(dockPhaseFor({ status, stage })).toBe(expected);
    });
  }
});

describe("shouldKeepPolling — 상한", () => {
  it("주기 3초 · 상한 60초 · 최대 20틱(상한/주기)", () => {
    expect(POLL_MS).toBe(3000);
    expect(POLL_CAP_MS).toBe(60_000);
    expect(POLL_MAX_TICKS).toBe(POLL_CAP_MS / POLL_MS);
  });

  it("시작 직후·상한 직전은 계속", () => {
    expect(shouldKeepPolling(0, 0, 0)).toBe(true);
    expect(shouldKeepPolling(0, 59_999, 19)).toBe(true);
  });

  it("경과가 상한에 닿으면 멈춘다 — 틱 수와 무관하게", () => {
    expect(shouldKeepPolling(0, 60_000, 1)).toBe(false);
    expect(shouldKeepPolling(0, 120_000, 0)).toBe(false);
  });

  it("틱 수가 상한에 닿아도 멈춘다 — effect가 재시작돼 시계가 젊어져도 무한히 못 돈다", () => {
    expect(shouldKeepPolling(0, 1000, POLL_MAX_TICKS)).toBe(false);
  });

  it("시계가 뒤로 가도(음수 경과) 멈추지 않는다", () => {
    expect(shouldKeepPolling(1000, 0, 0)).toBe(true);
  });
});
