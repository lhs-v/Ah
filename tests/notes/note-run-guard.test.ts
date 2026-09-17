import { describe, it, expect } from "vitest";
import {
  isNoteRunLocked, noteRunStaleMsFor, NOTE_RUN_STALE_MS, NOTE_RUN_STALE_CAP_MS, CLAUDE_CALL_TIMEOUT_MS,
} from "@/notes/note-run-guard";

const HOUR = 60 * 60 * 1000;

describe("note-run-guard/isNoteRunLocked", () => {
  const now = new Date("2026-07-25T12:00:00Z");
  it("미완 실행이 2시간 내면 잠김(중복 실행 방지·구독 한도 보호)", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T11:00:00Z"), finishedAt: null }, now)).toBe(true);
  });
  it("미완이지만 2시간 초과면 좌초(크래시)로 보고 통과", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T09:00:00Z"), finishedAt: null }, now)).toBe(false);
  });
  it("완료된 실행은 잠그지 않는다", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T11:59:00Z"), finishedAt: new Date("2026-07-25T11:59:30Z") }, now)).toBe(false);
  });
  it("이력 없음(null)이면 통과", () => {
    expect(isNoteRunLocked(null, now)).toBe(false);
  });

  // S-Task A3(위험 대장 S6-K): staleMs 인자화. 기본 2h는 "편당 ~2분·회당 3편" 시절의 값이라
  // 기본 limitPerRun 10 + V·D 큐가 붙은 지금은 정상 회차가 2h를 넘길 수 있고, 그러면 다음 틱이
  // 좌초로 오판해 병행 실행(가드가 막으려던 바로 그것)이 난다 — 호출부가 정책 예산에서 산출한
  // staleMs를 넘긴다(noteRunStaleMsFor).
  it("staleMs를 넘기면 그 값이 기준이다 — 2h를 넘긴 정상 회차를 좌초로 오판하지 않는다", () => {
    const last = { startedAt: new Date("2026-07-25T09:00:00Z"), finishedAt: null }; // 3h 경과
    expect(isNoteRunLocked(last, now)).toBe(false); // 기본 2h면 좌초 판정(병행 실행 위험)
    expect(isNoteRunLocked(last, now, 5 * HOUR)).toBe(true); // 예산 기반 5h면 아직 실행 중으로 본다
  });
  it("경계: 경과가 staleMs와 정확히 같으면 좌초다(미만만 잠금 — 기본 2h와 같은 부등호)", () => {
    const last = { startedAt: new Date("2026-07-25T09:00:00Z"), finishedAt: null }; // 정확히 3h 경과
    expect(isNoteRunLocked(last, now, 3 * HOUR)).toBe(false);
    expect(isNoteRunLocked(last, now, 3 * HOUR + 1)).toBe(true);
  });
  it("인자 미전달 기본값은 기존 2h 그대로다(NOTE_RUN_STALE_MS)", () => {
    expect(NOTE_RUN_STALE_MS).toBe(2 * HOUR);
  });
});

// 산식: (논문 예산×2 + 개념 예산 + 검증 예산) = 그 회차의 최대 claude -p 호출 수(논문 1편 = A+B
// 2회, 개념·검증 1종 = 1회 — run-budget.ts의 예산 단위와 같은 산수). 호출당 상한은 execCommand의
// execFileSync timeout(15분)이 실측 근거다 — 그 상수(CLAUDE_CALL_TIMEOUT_MS)를 러너도 import해
// 두 값이 한 원천에서 나온다.
describe("note-run-guard/noteRunStaleMsFor — 예산 → stale 판정 창", () => {
  it("기본 정책 예산(논문 10·개념 0·검증 0) = 20호출 × 15분 = 5h", () => {
    expect(noteRunStaleMsFor({ paperLimit: 10, enrichLimit: 0, verifyLimit: 0 })).toBe(5 * HOUR);
  });
  it("개념·검증 예산도 호출 수에 든다 — (10×2 + 4 + 6) × 15분 = 7.5h", () => {
    expect(noteRunStaleMsFor({ paperLimit: 10, enrichLimit: 4, verifyLimit: 6 })).toBe(7.5 * HOUR);
  });
  it("하한: 작은 예산이 가드를 예민하게 만들지 않는다 — 기존 2h 밑으로 안 내려간다", () => {
    // 논문 1편 = 2호출 × 15분 = 30분 < 2h → 2h. DB·선별 오버헤드까지 15분 산식이 다 담지는
    // 않으므로, 기존 기본(2h)이 언제나 최소 여유다(기존 테스트·동작 무손).
    expect(noteRunStaleMsFor({ paperLimit: 1, enrichLimit: 0, verifyLimit: 0 })).toBe(NOTE_RUN_STALE_MS);
    expect(noteRunStaleMsFor({ paperLimit: 0, enrichLimit: 0, verifyLimit: 0 })).toBe(NOTE_RUN_STALE_MS);
  });
  it("상한 캡: 예산을 아무리 키워도 캡(24h)에서 멈춘다 — 좌초 감지가 무력화되지 않게", () => {
    // API 상한 50편이면 100호출 × 15분 = 25h > 24h — 캡이 정확히 이 언저리에서 문다.
    expect(noteRunStaleMsFor({ paperLimit: 50, enrichLimit: 0, verifyLimit: 0 })).toBe(NOTE_RUN_STALE_CAP_MS);
    expect(noteRunStaleMsFor({ paperLimit: 50, enrichLimit: 50, verifyLimit: 50 })).toBe(NOTE_RUN_STALE_CAP_MS);
    expect(NOTE_RUN_STALE_CAP_MS).toBe(24 * HOUR);
  });
  it("캡 직전 경계: 96호출 × 15분 = 24h는 캡과 같아 그대로 나온다", () => {
    expect(noteRunStaleMsFor({ paperLimit: 48, enrichLimit: 0, verifyLimit: 0 })).toBe(24 * HOUR);
  });
  it("호출당 상한 상수는 execCommand timeout과 같은 15분이다(SSOT — 러너가 이 값을 timeout에 쓴다)", () => {
    expect(CLAUDE_CALL_TIMEOUT_MS).toBe(15 * 60_000);
  });
  // 공급자 이중화(§5): 폴백이 켜진 회차는 한 호출이 주 timeout + 보조 timeout까지 갈 수 있다 —
  // 호출당 최악 소요가 ×2가 되므로 창도 ×2. 하한·캡은 그대로 물린다.
  it("fallback이면 호출당 최악 소요 ×2 — 10편 = 10h, 캡 24h·하한 2h 유지", () => {
    expect(noteRunStaleMsFor({ paperLimit: 10, enrichLimit: 0, verifyLimit: 0 }, { fallback: true })).toBe(10 * HOUR);
    expect(noteRunStaleMsFor({ paperLimit: 50, enrichLimit: 50, verifyLimit: 50 }, { fallback: true })).toBe(NOTE_RUN_STALE_CAP_MS);
    expect(noteRunStaleMsFor({ paperLimit: 1, enrichLimit: 0, verifyLimit: 0 }, { fallback: true })).toBe(NOTE_RUN_STALE_MS);
  });
});
