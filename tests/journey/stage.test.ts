/**
 * 여정 단계 파생(스펙 §3.1 표) — 첫 번째 참인 단계가 현재 단계다. 순수 함수라 조합표로 못박는다.
 * 이 규칙을 /inbox 큐(T4)·카드 로더(T4)·논문 페이지(T5)·Home(T5)·getPaperNextAction(아래 Step 14~)이
 * 전부 공유하므로 **여기가 규칙의 유일한 핀**이다(화면마다 다른 단계를 말하는 것을 막는다).
 */
import { describe, it, expect } from "vitest";
import { getJourneyStage, isAwaitingNotes, JOURNEY_ACTIVE_STAGES, type JourneyStageInput } from "@/journey/stage";
import { JOURNEY_SUGGEST_KINDS } from "@/db/schema";
import { NOTE_CHANNELS } from "@/notes/note-channels";

/** 기본은 "도착·분류가 끝나고 남은 제안도 없는 논문" = done. 각 it이 한 칸씩만 흔든다. */
const base: JourneyStageInput = {
  status: "ready",
  pdfPath: "/papers/p.pdf",
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
  pendingSuggestionCount: 0,
};

describe("getJourneyStage — 순서 고정(repair → confirm_meta → classify → suggest → done)", () => {
  it("status failed·needs_review 또는 pdf 없음이면 repair", () => {
    expect(getJourneyStage({ ...base, status: "failed" })).toBe("repair");
    expect(getJourneyStage({ ...base, status: "needs_review" })).toBe("repair");
    expect(getJourneyStage({ ...base, pdfPath: null })).toBe("repair");
  });

  it("repair는 나머지 셋을 전부 이긴다", () => {
    expect(getJourneyStage({
      ...base, status: "needs_review", metaSource: "title_match",
      triageConfirmedAt: null, pendingSuggestionCount: 5,
    })).toBe("repair");
  });

  it("제목 검색 경로만 confirm_meta — arxiv_id·manual·null은 무음", () => {
    expect(getJourneyStage({ ...base, metaSource: "title_match" })).toBe("confirm_meta");
    expect(getJourneyStage({ ...base, metaSource: "arxiv_id" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: "manual" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: null })).toBe("done");
  });

  // 폴백 사슬(2026-09-20 사용자 결정): S2 밖 경로로 붙은 논문도 **사람에게 묻지 않는다** —
  // 화면은 배지 하나(display-helpers metaSourceBadge)로 출처를 밝힐 뿐 확인 카드를 세우지 않는다.
  // 여기서 confirm_meta가 나오면 "자동으로 서재에 들어온다"는 결정이 깨진 것이다.
  it("arxiv_api는 카드 없음 — arXiv 서지로 붙어도 도착 확인을 묻지 않는다", () => {
    expect(getJourneyStage({ ...base, metaSource: "arxiv_api" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: "arxiv_api", triageConfirmedAt: null })).toBe("classify");
  });

  it("pdf_only도 카드 없음 — 서지 미확인이어도 복구 카드·확인 카드 대상이 아니다", () => {
    expect(getJourneyStage({ ...base, metaSource: "pdf_only" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: "pdf_only", triageConfirmedAt: null })).toBe("classify");
  });

  it("확인 시각이 찍히면 confirm_meta에서 빠진다", () => {
    expect(getJourneyStage({
      ...base, metaSource: "title_match", metaConfirmedAt: new Date("2026-09-19T01:00:00Z"),
    })).toBe("done");
  });

  it("confirm_meta는 classify·suggest를 이긴다", () => {
    expect(getJourneyStage({
      ...base, metaSource: "title_match", triageConfirmedAt: null, pendingSuggestionCount: 3,
    })).toBe("confirm_meta");
  });

  it("ready ∧ 분류 미확인이면 classify — 수집 중(processing)은 아직 분류 큐에 안 선다", () => {
    expect(getJourneyStage({ ...base, triageConfirmedAt: null })).toBe("classify");
    expect(getJourneyStage({ ...base, status: "processing", triageConfirmedAt: null })).toBe("done");
  });

  it("classify는 suggest를 이긴다", () => {
    expect(getJourneyStage({ ...base, triageConfirmedAt: null, pendingSuggestionCount: 2 })).toBe("classify");
  });

  it("미처리 제안이 남으면 suggest, 0이면 done", () => {
    expect(getJourneyStage({ ...base, pendingSuggestionCount: 1 })).toBe("suggest");
    expect(getJourneyStage(base)).toBe("done");
  });

  it("수집 중 논문도 제안이 남아 있으면 suggest다(단계 표에 status 조건이 없는 행)", () => {
    expect(getJourneyStage({
      ...base, status: "processing", triageConfirmedAt: null, pendingSuggestionCount: 1,
    })).toBe("suggest");
  });
});

describe("JOURNEY_ACTIVE_STAGES", () => {
  it("done만 빠진 4단계·순서 고정(큐 정렬·뱃지 집계가 이 순서를 쓴다 — §6.1)", () => {
    expect([...JOURNEY_ACTIVE_STAGES]).toEqual(["repair", "confirm_meta", "classify", "suggest"]);
  });
});

describe("isAwaitingNotes — 표시 전용 보조 상태(§3.1 말미)", () => {
  // 러너가 실제로 집을 수 있는 논문의 기본형(ready·본문 있음·지도에서 뺀 것 아님 — M-1).
  const done = {
    stage: "done" as const, currentSuggestVersion: "h1-6",
    status: "ready" as const, hasFullText: true, mapStatus: "active",
  };

  it("done ∧ (노트 없음 ∨ suggest 버전이 낡음)일 때만 참", () => {
    expect(isAwaitingNotes({ ...done, hasNote: false, suggestVersion: null })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true, suggestVersion: null })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true, suggestVersion: "h1-5" })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true, suggestVersion: "h1-6" })).toBe(false);
  });

  it("아직 큐에 선 논문은 '노트 대기'가 아니다(남은 N에 이미 세어진다)", () => {
    for (const stage of JOURNEY_ACTIVE_STAGES) {
      expect(isAwaitingNotes({ ...done, stage, hasNote: false, suggestVersion: null })).toBe(false);
    }
  });

  /**
   * 최종 리뷰 M-1 — getJourneyStage의 3번 규칙(분류)은 `status='ready'`를 요구하므로, 아직 수집 중인
   * 논문은 그 규칙을 못 지나 4번·5번으로 흘러 **done**이 된다. 09-20 실측: 그래서 처리 중 97편이
   * "노트 대기" 절에 통째로 나열됐다. 술어를 러너(select-targets)와 맞춰 닫는다.
   */
  it("러너가 집지 못할 논문은 '노트 대기'가 아니다(processing·본문 없음·shelved)", () => {
    const base = { ...done, hasNote: false, suggestVersion: null };
    expect(isAwaitingNotes({ ...base, status: "processing" })).toBe(false);
    expect(isAwaitingNotes({ ...base, status: "needs_review" })).toBe(false);
    expect(isAwaitingNotes({ ...base, hasFullText: false })).toBe(false);
    expect(isAwaitingNotes({ ...base, mapStatus: "shelved" })).toBe(false);
    expect(isAwaitingNotes(base)).toBe(true); // 대조군
  });
});

describe("JOURNEY_SUGGEST_KINDS 동기 트립와이어", () => {
  // schema는 note-channels.ts를 import할 수 없다(순환) — 리터럴이 채널 기술자와 어긋나면 suggest
  // 단계가 한 채널의 카드를 통째로 못 센다. 값 import가 무해한 테스트에서 둘을 맞댄다.
  it("NOTE_CHANNELS의 inboxKind 셋과 같다(note_area_suggest 제외)", () => {
    expect([...JOURNEY_SUGGEST_KINDS].sort()).toEqual(NOTE_CHANNELS.map((ch) => ch.inboxKind).sort());
  });
});
