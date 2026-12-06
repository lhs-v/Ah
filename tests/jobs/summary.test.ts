/**
 * 요약 한 벌(실행 구조 리뉴얼 §5 · Task 8) — summarizeRun(job, summary, unitCount)의 잡×상태 표.
 *
 * 구 summarizeRun(src/ops/job-runs.ts)의 트립와이어를 옮겨 온 자리다: 라벨 한 줄을 지우는 무력화는 tsc가
 * 못 잡으므로(키 개명만 잡는다 — 표가 keyof로 묶여 있어서) 여기 단언이 킬 스위치다.
 * 픽스처 두 갈래: **새 행**은 러너 Produces 모양 그대로(Task 4·5 counters — 전부 숫자, R36 · 버킷 행은 Task 7
 * 고정 칸 동반), **과거 행**(0051 이전 recordRun)은 생산자 타입으로 묶는다(satisfies · 타입 주석 — 무타입
 * 리터럴이면 생산자·표 동반 개명 때도 초록이라 헛돈다). 같은 잡 이름에 두 형상이 섞여 쌓이므로 둘 다 읽혀야 한다.
 * 단위 머리("논문 3")의 단위 문자열은 메타(Task 2)가 정본이라 여기서 다시 적지 않는다(lead 헬퍼).
 * 잡 이름 라벨은 여기서 보지 않는다 — Task 2 registry-meta의 jobLabelOf 한 벌(R27)이고 그 테스트는 Task 2 몫이다.
 */
import { describe, it, expect } from "vitest";
import { OUTCOME_RULES, summarizeRun, SUMMARY_RULES } from "@/jobs/summary";
import { JOB_META } from "@/jobs/registry-meta";
import { CALL_KINDS } from "@/jobs/call-kinds";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { KindTally } from "@/jobs/kind-tally";
import { JOB_IDS, JOB_RUN_NAMES, LEGACY_JOB_NAMES, type JobId } from "@/jobs/ids";
import {
  ABORTED_RUN_SUMMARY,
  type BlockedRunSummary, type ErrorRunSummary, type NoteRunSummary, type ValueRunSummary, type WeeklyRunSummary,
} from "@/ops/job-runs";
import type { BucketRunSummary } from "@/jobs/run-record";
import type { EnrichTally } from "@/notes/run-enrich";
import type { PassVTally } from "@/verify/run-verify";
import type { CurateRunSummary } from "@/curate/run";
import type { BuildReport } from "@/citations/build";
import type { HarvestReport } from "@/ingest/harvest";
import type { CwcHarvestReport } from "@/ingest/harvest-cwc";
import type { ConfReport } from "@/ingest/conferences";
import type { SpotlightRunSummary } from "@/spotlight/run";
import type { AffiliationsCounters } from "@/jobs/runners/affiliations";

const lead = (job: JobId, n: number) => `${JOB_META[job].unit} ${n}`;

describe("summarizeRun — 잡별 라벨 표", () => {
  it("note·suggest: 단위 머리 + 논문 큐 칸 — note 단위는 doneA, suggest 단위는 doneB(Task 4 러너 counters)", () => {
    // 버킷 행 모양 그대로 — 인입 칸(deposited…)·호출 칸(llm*)·버킷 고정 칸(units*·lastUnitId)은 표 밖이라 안 보인다
    const bucket = {
      doneA: 2, deposited: 5, autoApplied: 1, skippedRejected: 0, skippedUnknown: 0,
      llmClaude: 4, llmCodex: 0, llmFallbacks: 0, unitsOk: 2, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p2",
    };
    expect(summarizeRun("note", bucket, 2)).toBe(`${lead("note", 2)} · 정리 노트 2`);
    // 부분 실패 묶음 — 실패가 머리 뒤에 따로 선다(합치지 않는다)
    expect(summarizeRun("note", { doneA: 1, failed: 1 } satisfies Partial<NoteRunSummary>, 2))
      .toBe(`${lead("note", 2)} · 정리 노트 1 · 실패 1`);
    expect(summarizeRun("suggest", { doneB: 3, deposited: 7 } satisfies Partial<NoteRunSummary>, 3))
      .toBe(`${lead("suggest", 3)} · 연결 제안 3`);
  });

  // 어려우면 큰 모델로 다시(2026-11-26 — runners/common.ts trackLlm callStrong): 빠른 모델로 돌리는 잡이 몇 번 큰 모델에 다시 물었나.
  it("큰 모델로 다시(llmEscalated)는 다시 묻는 잡 아홉의 줄 끝에 선다 · 0이면 싣지 않는다 · 다른 LLM 칸(llm*)은 여전히 표 밖", () => {
    const DOING = ["note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution", "verify.citation", "verify.venue", "affiliations"] as const;
    for (const job of DOING) {
      expect(summarizeRun(job, { llmCodex: 3, llmEscalated: 2 }, 1), job).toMatch(/큰 모델로 다시 2$/);
      expect(summarizeRun(job, { llmCodex: 3, llmEscalated: 0 }, 1), job).not.toContain("큰 모델로 다시");
    }
    expect(summarizeRun("note", { doneA: 2, llmCodex: 5, llmEscalated: 1 } satisfies Partial<NoteRunSummary>, 2))
      .toBe(`${lead("note", 2)} · 정리 노트 2 · 큰 모델로 다시 1`);
  });

  it("enrich: 절 보강·실패·절 집계 불일치(도달 불가여야 정상이지만 뜨면 반드시 보인다)", () => {
    expect(summarizeRun("enrich", { doneD: 1, failedD: 1, dSectionSumMismatch: 1, dCreated: 4 } satisfies Partial<EnrichTally>, 2))
      .toBe(`${lead("enrich", 2)} · 절 보강 1 · 절 보강 실패 1 · ⚠ 절 집계 불일치 1`);
  });

  // 2026-12-02 — 빈 칸을 비운 답(기록하지 않음 · 그 종을 잠시 건너뜀)은 회차가 ok여도 이력에 떠야 한다(검증 파싱실패와 같은 자리) · 성공/실패 쌍에서는 실패 쪽.
  it("enrich: 빈 칸을 비운 답 — 이력 줄에 뜨고 성공/실패 쌍의 실패 쪽에 든다", () => {
    expect(summarizeRun("enrich", { doneD: 0, dUnanswered: 1 } satisfies Partial<EnrichTally>, 1)).toBe(`${lead("enrich", 1)} · 빈 칸을 비운 답 1`);
    expect(OUTCOME_RULES.enrich).toEqual({ ok: ["doneD"], failed: ["failedD", "dUnanswered"] });
  });

  it("verify 3종은 잡이 갈려 표도 갈린다 — 저자 칸·기관 칸이 서로의 줄에 안 섞인다", () => {
    expect(summarizeRun("verify.benchmark", { doneV: 2, failedV: 1, vUnparsed: 1, vCreated: 1 } satisfies Partial<PassVTally>, 4))
      .toBe(`${lead("verify.benchmark", 4)} · 검증 2 · 검증 실패 1 · 검증 파싱실패 1`);
    expect(summarizeRun("verify.author", { doneV: 3, vProfiled: 2, vCorrected: 1, vAmbiguous: 0 } satisfies Partial<PassVTally>, 3))
      .toBe(`${lead("verify.author", 3)} · 검증 3 · 저자 프로필 2 · 저자 교정 1`);
    // 기관의 프로필은 구 요약에서 "저자 프로필"로 떴다(vProfiled 공용) — 잡별 표가 그 오표기를 닫는다
    expect(summarizeRun("verify.institution", { doneV: 2, vPromoted: 1, vProfiled: 1 } satisfies Partial<PassVTally>, 2))
      .toBe(`${lead("verify.institution", 2)} · 검증 2 · 기관 승격 1 · 기관 프로필 1`);
    // 전량 파싱 실패 묶음이 '완료'로 남으면 재선정 루프가 숨는다
    expect(summarizeRun("verify.benchmark", { vUnparsed: 2 } satisfies Partial<PassVTally>, 0)).toBe("검증 파싱실패 2");
  });

  it("verify.citation(인박스 스펙 §7): 묶음 머리 + 검증(묶음 수) + 쌍 단위 확인·아님·못 정함·못 읽음 — vCitationBatches는 검증과 같은 값이라 싣지 않는다", () => {
    expect(summarizeRun("verify.citation", { doneV: 2, vCitationBatches: 2, vSame: 30, vDifferent: 4, vUnsure: 5, vUnread: 1 } satisfies Partial<PassVTally>, 2))
      .toBe(`${lead("verify.citation", 2)} · 검증 2 · 확인 30 · 아님 4 · 못 정함 5 · 못 읽음 1`);
    expect(summarizeRun("verify.citation", { vUnparsed: 1, failedV: 1 } satisfies Partial<PassVTally>, 2))
      .toBe(`${lead("verify.citation", 2)} · 검증 실패 1 · 검증 파싱실패 1`);
    expect(summarizeRun("verify.institution", { vSame: 3 } satisfies Partial<PassVTally>, 0)).toBe("완료"); // 인용 칸이 남의 줄에 새지 않는다
  });

  it("verify.venue(인박스 스펙 §7): 논문 머리 + 검증 + 확정·출처 없음·못 정함 — 인용 칸은 남의 줄에 새지 않는다", () => {
    expect(summarizeRun("verify.venue", { doneV: 3, vVenueAssigned: 1, vVenueUnpublished: 1, vVenueUnsure: 1 } satisfies Partial<PassVTally>, 3))
      .toBe(`${lead("verify.venue", 3)} · 검증 3 · 확정 1 · 출처 없음 1 · 못 정함 1`);
    expect(summarizeRun("verify.venue", { vUnparsed: 1 } satisfies Partial<PassVTally>, 1)).toBe(`${lead("verify.venue", 1)} · 검증 파싱실패 1`);
    // 근거 URL 재시도 — 실패 칸이 아니라 "다시 볼 것"(검증 수에 든다)
    expect(summarizeRun("verify.venue", { doneV: 1, vVenueRetry: 1 } satisfies Partial<PassVTally>, 1)).toBe(`${lead("verify.venue", 1)} · 검증 1 · 다시 볼 것 1`);
    expect(summarizeRun("verify.citation", { vVenueAssigned: 2 } satisfies Partial<PassVTally>, 0)).toBe("완료");
  });

  it("affiliations(기관 스펙 §15.3): 논문 머리 + 읽음·첫 쪽 소속 없음·저자 목록 다름·S2 다시 받기·저자 목록 바뀜·읽기 실패·읽기 포기·호출 실패·새 승격 대기 표기 — LLM 칸은 싣지 않는다", () => {
    const zero: AffiliationsCounters = {
      read: 0, noInfo: 0, mismatch: 0, refetch: 0, stale: 0, failed: 0, gaveUp: 0, callFailed: 0, aliasesPending: 0,
      v1Read: 0, v1Fetched: 0, v1Failed: 0, v1GaveUp: 0, v1Deferred: 0, laterReused: 0, laterObs: 0, nowAtObs: 0,
    };
    const round = {
      ...zero, read: 4, noInfo: 1, mismatch: 1, refetch: 1, stale: 1, failed: 1, gaveUp: 1, callFailed: 1, aliasesPending: 3,
      llmClaude: 6, llmCodex: 0, llmFallbacks: 0,
    };
    expect(summarizeRun("affiliations", round, 6)).toBe(
      `${lead("affiliations", 6)} · 읽음 4 · 첫 쪽 소속 없음 1 · 저자 목록 다름 1 · S2 다시 받기 1 · 저자 목록 바뀜 1`
      + " · 읽기 실패 1 · 읽기 포기 1 · 호출 실패 1 · 새 승격 대기 표기 3",
    );
    // 0 칸은 싣지 않는다 · 마지막 씨앗 적용이 실패한 partial 회차는 해낸 일 뒤에 "오류:"
    expect(summarizeRun("affiliations", { ...zero, read: 2, aliasesPending: 1, llmClaude: 2, error: "씨앗 적용 실패: boom" }, 2))
      .toBe(`${lead("affiliations", 2)} · 읽음 2 · 새 승격 대기 표기 1 · 오류: 씨앗 적용 실패: boom`);
    // 못 읽은 답만 있던 회차는 "마지막 실패:"(회차는 ok — 행 전체 예외가 아니다)
    expect(summarizeRun("affiliations", { ...zero, failed: 1, lastError: "SWE-bench: JSON 객체 없음" }, 1))
      .toBe(`${lead("affiliations", 1)} · 읽기 실패 1 · 마지막 실패: SWE-bench: JSON 객체 없음`);
    expect(summarizeRun("verify.institution", { read: 3, stale: 1 }, 0)).toBe("완료"); // 이 잡의 칸이 남의 줄에 새지 않는다
    // v1 묶음(기관 스펙 §16) — 읽기 칸 뒤에 같은 순서로
    const v1 = { ...zero, read: 3, v1Read: 2, v1Fetched: 1, laterReused: 1, laterObs: 2, nowAtObs: 1, v1Failed: 1, v1GaveUp: 1, v1Deferred: 1 };
    expect(summarizeRun("affiliations", v1, 4)).toBe(
      `${lead("affiliations", 4)} · 읽음 3 · v1로 읽음 2 · v1 첫 쪽 받음 1 · 최신판 읽기 재사용 1 · 이후 소속 관찰 2 · 지금 소속 관찰 1`
      + " · v1 실패 1 · v1 포기 1 · v1 받기 미룸 1",
    );
  });

  it("curate: 후보·호출·병합·개명·제안·건너뜀·못 읽음 — 새 행 called는 0/1(Task 4 curateCounters), 과거 행은 불리언 · 주기 잡이라 단위 머리가 없다", () => {
    const round = {
      candidates: 7, called: 1, calls: 3, unreadable: 0, merged: 2, renamed: 1, proposed: 1, skipped: 3,
      llmClaude: 3, llmCodex: 0, llmFallbacks: 0,
    };
    expect(summarizeRun("curate", round, 3)).toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    expect(summarizeRun("curate", { ...round, merged: 0, renamed: 0, proposed: 0, skipped: 0, unreadable: 1 }, 3))
      .toBe("큐레이션 후보 7 · 호출 3 · 출력 못 읽음 1");
    // embed-fix — ①에서 임베딩을 건너뛴 건수(개념·태스크 앵커). 사유는 ok 회차의 lastError("마지막 실패:") —
    // error("오류:")는 행 전체 예외 전용이라 ok 행에 오지 않는다. 80자 절단 안에 개념 이름과 사유가 든다.
    const embedRow = {
      candidates: 0, called: 0, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 1,
      lastError: "개념 Fine-tuning: ollama embed 500: {\"error\":\"the input length exceeds the context length\"}",
    };
    const line = summarizeRun("curate", embedRow, 0);
    expect(line).toBe(
      "큐레이션 후보 0 · 호출 없음 · 임베딩 건너뜀 1 · 마지막 실패: "
      + "개념 Fine-tuning: ollama embed 500: {\"error\":\"the input length exceeds the context length\"}".slice(0, 80),
    );
    expect(line).toContain("개념 Fine-tuning: ollama embed 500");
    expect(line).not.toContain("오류:");
    // 안 본 개념 남은 수(10-04 freshRemaining) — 밀리는지 이력 줄에서 보인다. 0이면 줄에 안 나온다.
    expect(summarizeRun("curate", { ...round, embedFailed: 0, freshRemaining: 149 }, 3))
      .toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3 · 안 본 개념 남음 149");
    expect(summarizeRun("curate", { ...round, embedFailed: 0, freshRemaining: 0 }, 3))
      .toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    // 안 부른 것과 부르고 빈손인 것은 다르다
    expect(summarizeRun("curate", { candidates: 0, called: 0, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 }, 0))
      .toBe("큐레이션 후보 0 · 호출 없음");
    // 과거 행(0051 이전 recordRun — called 불리언) · 0050 이전 행(calls 없음) — 옛 이력 줄이 한 글자도 안 바뀐다
    expect(summarizeRun("curate", { candidates: 7, called: true, calls: 3, unreadable: 0, merged: 2, renamed: 1, proposed: 1, skipped: 3 } satisfies Omit<CurateRunSummary, "embedFailed" | "freshRemaining">, 0))
      .toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    expect(summarizeRun("curate", { candidates: 7, called: true, merged: 2, renamed: 1, proposed: 1, skipped: 3 }, 0))
      .toBe("큐레이션 후보 7 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    expect(summarizeRun("curate", { candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 } satisfies Omit<CurateRunSummary, "embedFailed" | "freshRemaining">, 0))
      .toBe("큐레이션 후보 0 · 호출 없음");
  });

  it("구 judge 행(2026-09-24 은퇴 — 이력 판독만): 승격·판정·파싱 실패 + Ollama 미가동 회차는 '건너뜀'(skipped: 1 · 더 옛 행 skipped: true)", () => {
    // 구 잡은 메타가 없어 단위 머리가 없다 — 이력 표는 카운터 문장만 읽는다.
    expect(summarizeRun("judge", { candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 1 }, 5))
      .toBe("승격 2 · 판정 5 · 파싱 실패 1");
    expect(summarizeRun("judge", { skipped: 1 }, 0)).toBe("Ollama 미가동 — 건너뜀");
    expect(summarizeRun("judge", { skipped: true, candidates: 0, judged: 0, applied: 0, promoted: 0, parseFailed: 0, samples: [] }, 0))
      .toBe("Ollama 미가동 — 건너뜀");
    expect(summarizeRun("judge", { candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 0, samples: [] }, 0)).toBe("승격 2 · 판정 5");
  });

  it("rebuild: 확정·대기·형식 미인식 — 새 행은 수(Task 5), 과거 행은 배열(길이)", () => {
    expect(summarizeRun("rebuild", {
      auto: 3, pending: 1, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: 1,
    }, 1)).toBe("확정 3 · 대기 1 · 형식 미인식 1");
    const old: BuildReport = {
      auto: 3, pending: 1, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: ["superscript"],
    };
    expect(summarizeRun("rebuild", old, 0)).toBe("확정 3 · 대기 1 · 형식 미인식 1");
  });

  it("수확 4잡이 더는 '완료' 한 단어가 아니다 — 새 행(Task 5 harvest.ts counters)과 과거 행(리포트 원형·배열) 둘 다", () => {
    // 새 행 — 전부 숫자
    expect(summarizeRun("cwc", { done: 5, skipped: 0, failed: 1, remaining: 2, benchmarks: 1, links: 2 }, 5)).toBe("수확 5 · 실패 1 · 남음 2");
    expect(summarizeRun("s2", { filled: 2, done: 3, skipped: 1, failed: 0, remaining: 0 }, 5)).toBe("수확 3 · 폴백 채움 2");
    expect(summarizeRun("github", { targets: 4, done: 3, skipped: 1, rateStopped: 0, points: 3 }, 3)).toBe("갱신 3 · 건너뜀 1 · 점 3");
    expect(summarizeRun("github", { targets: 4, done: 3, skipped: 1, rateStopped: 0 }, 3)).toBe("갱신 3 · 건너뜀 1"); // 0061 전 행(points 없음)
    // 결정적 실패 칸(10-04) — s2 missing · github gone. 이전 행엔 키가 없어 위 줄들이 그대로다.
    expect(summarizeRun("s2", { filled: 0, done: 3, skipped: 0, missing: 2, failed: 0, remaining: 0 }, 3)).toBe("수확 3 · S2에 없음 2");
    expect(summarizeRun("github", { targets: 4, done: 2, skipped: 1, gone: 1, rateStopped: 0, points: 2 }, 2)).toBe("갱신 2 · 사라짐 1 · 건너뜀 1 · 점 2");
    expect(summarizeRun("conferences", { conferences: 2, scanned: 0, deferred: 0, matched: 5, labeled: 4, errors: 1 }, 0))
      .toBe("라벨 4 · 매칭 5 · 스캔 오류 1");
    // 과거 행 — weekly-steps가 리포트를 그대로 남겼다(failed·errors는 배열, s2 채움은 s2Filled)
    const cwc: CwcHarvestReport = { done: 5, skipped: 0, failed: [{ id: "p1", error: "x" }], remaining: 2 };
    expect(summarizeRun("cwc", cwc, 0)).toBe("수확 5 · 실패 1 · 남음 2");
    const s2: Omit<HarvestReport, "missing" | "refsSkipped" | "receptionSkipped"> & { s2Filled: number } = { done: 3, skipped: 1, failed: [], remaining: 0, s2Filled: 2 };
    expect(summarizeRun("s2", s2, 0)).toBe("수확 3 · 폴백 채움 2");
    const conf: ConfReport = { conferences: 2, scanned: [], deferred: 0, matched: 5, labeled: 4, errors: ["timeout"] };
    expect(summarizeRun("conferences", conf, 0)).toBe("라벨 4 · 매칭 5 · 스캔 오류 1");
  });

  it("authors: 프로필 갱신 수 — 새 행 {updated, failed}(Task 5), 과거 행은 숫자 원반환 {value}", () => {
    expect(summarizeRun("authors", { updated: 12, failed: 1 }, 12)).toBe("프로필 12 · 실패 1");
    // 재시도(10-04) — S2 요청 층이 물러났다 다시 두드린 수. 0이면 줄에 안 나온다.
    expect(summarizeRun("authors", { updated: 12, failed: 0, retries: 0 }, 12)).toBe("프로필 12");
    expect(summarizeRun("authors", { updated: 12, failed: 1, retries: 3 }, 12)).toBe("프로필 12 · 실패 1 · 재시도 3");
    expect(summarizeRun("s2", { filled: 0, done: 3, skipped: 0, missing: 0, failed: 1, remaining: 2, retries: 4 }, 3))
      .toBe("수확 3 · 실패 1 · 남음 2 · 재시도 4");
    expect(summarizeRun("s2", { filled: 0, done: 3, skipped: 0, missing: 0, failed: 0, remaining: 0, retries: 0 }, 3)).toBe("수확 3");
    // 변경이 없어 안 보낸 요청 수(10-04 refsSkipped·receptionSkipped)는 counters에만 남고 줄에는 안 나온다.
    expect(summarizeRun("s2", { filled: 0, done: 3, skipped: 0, missing: 0, failed: 0, remaining: 0, retries: 0, refsSkipped: 3, receptionSkipped: 2 }, 3)).toBe("수확 3");
    // 포착 다시 묻기(11-08) — S2가 답하지 못했던 포착 ref를 이번 회차에 찾아 이은 수. 0이면 줄에 안 나오고, 과거 행엔 키가 없다.
    expect(summarizeRun("s2", { filled: 1, done: 3, skipped: 0, missing: 0, failed: 0, remaining: 0, retries: 0, recaptured: 2 }, 6)).toBe("수확 3 · 폴백 채움 1 · 포착 다시 찾음 2");
    expect(summarizeRun("s2", { filled: 0, done: 3, skipped: 0, missing: 0, failed: 0, remaining: 0, retries: 0, recaptured: 0 }, 3)).toBe("수확 3");
    expect(summarizeRun("authors", { value: 12 } satisfies ValueRunSummary, 0)).toBe("프로필 12");
  });

  // updated = 이미 있던 카드를 다시 쓴 수 — 매 회차 활성 카드 수와 같아 "갱신"이라 부르면 바뀐 것처럼 읽힌다 → "유지".
  it("spotlight: 단위 머리(회차) + 후보·새 카드·유지·만료·수집기 실패 — 격리한 실패의 이름·사유는 '마지막 실패:'", () => {
    const counters = { collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: 0 };
    expect(summarizeRun("spotlight", counters, 1))
      .toBe(`${lead("spotlight", 1)} · 후보 12 · 새 카드 3 · 유지 7 · 만료 2`);
    expect(summarizeRun("spotlight", { ...counters, failedCollectors: 1, lastError: "수집기 paper_events: boom" }, 1))
      .toBe(`${lead("spotlight", 1)} · 후보 12 · 새 카드 3 · 유지 7 · 만료 2 · 수집기 실패 1 · 마지막 실패: 수집기 paper_events: boom`);
    // 표 키는 생산자 타입(SpotlightRunSummary)에 묶인다 — failedCollectors는 배열이어도 길이로 센다
    const asProduced: SpotlightRunSummary = { collected: 1, kept: 1, inserted: 1, updated: 0, expired: 0, failedCollectors: ["a", "b"] };
    expect(summarizeRun("spotlight", asProduced, 1)).toBe(`${lead("spotlight", 1)} · 후보 1 · 새 카드 1 · 수집기 실패 2`);
    // 전부 실패한 회차(failed · unitCount 0)는 머리 없이 실패 수와 오류만
    expect(summarizeRun("spotlight", { ...counters, collected: 0, inserted: 0, updated: 0, expired: 0, failedCollectors: 13, error: "수집기 전부 실패(13) — highlight: x" }, 0))
      .toBe("수집기 실패 13 · 오류: 수집기 전부 실패(13) — highlight: x");
  });

  // recommend(2026-10-21 추천) — 2묶음부터 batch 회차 잡이라 단위 머리 "회차 1"(spotlight와 같다). 입구(head)가 후보 수·묶음 편수(또는 건너뜀)·예산 소진을 잇는다.
  it("recommend: 회차 · 후보·묶음 N편(또는 처리 안 된 묶음) · 예산 소진 · 자리 대체·새 후보·초록·임베딩·S2 호출·실패 — profileRebuilt는 싣지 않는다", () => {
    const base = {
      candidates: 42, added: 7, embedded: 5, s2Calls: 12, picks: 5, slotFallbacks: 1, skippedUnconsumed: 0,
      fetched: 5, s2Failed: 0, embedFailed: 0, budgetHit: 0, profileRebuilt: 1,
    };
    expect(summarizeRun("recommend", base, 1)).toBe("회차 1 · 후보 42 · 묶음 5편 · 자리 대체 1 · 새 후보 7 · 초록 5 · 임베딩 5 · S2 호출 12");
    expect(summarizeRun("recommend", { ...base, picks: 0, slotFallbacks: 0, skippedUnconsumed: 1, budgetHit: 1, s2Failed: 2, lastError: "S2 상세 X: 500" }, 1))
      .toBe("회차 1 · 후보 42 · 처리 안 된 묶음 — 새로 안 뽑음 · S2 예산 소진 · 새 후보 7 · 초록 5 · 임베딩 5 · S2 호출 12 · S2 실패 2 · 마지막 실패: S2 상세 X: 500");
    expect(summarizeRun("recommend", { error: "db down" }, 0)).toBe("오류: db down");
    // 2묶음 A — 검색 후보·다른 접근(LLM 가점)·가점 실패. searchCalls·hintCalls·poolRefreshed는 싣지 않는다(S2 호출·LLM 호출 칸이 이미 센다 · 시계 표지)
    expect(summarizeRun("recommend", { ...base, searchCalls: 2, searched: 9, poolRefreshed: 1, hintCalls: 2, hinted: 1, hintFailed: 1, llmClaude: 2 }, 1))
      .toBe("회차 1 · 후보 42 · 묶음 5편 · 자리 대체 1 · 새 후보 7 · 검색 후보 9 · 초록 5 · 임베딩 5 · S2 호출 12 · 다른 접근 1 · 가점 실패 1");
    // 2묶음 D — 인용 수 묶음으로 새로 적은 후보 수
    expect(summarizeRun("recommend", { ...base, recounted: 120 }, 1)).toBe("회차 1 · 후보 42 · 묶음 5편 · 자리 대체 1 · 새 후보 7 · 초록 5 · 임베딩 5 · 인용 수 갱신 120 · S2 호출 12");
    // 2묶음 B — 트리거 회차는 무엇이었는지를 먼저(풀을 다시 채우지 않는다)
    const zero = { ...base, added: 0, embedded: 0, s2Calls: 0, fetched: 0, slotFallbacks: 0, profileRebuilt: 0 };
    expect(summarizeRun("recommend", { ...zero, consumedRound: 1, topicRound: 0, picks: 4 }, 1)).toBe("회차 1 · 소비 회차(풀 재사용) · 후보 42 · 묶음 4편");
    expect(summarizeRun("recommend", { ...zero, topicRound: 1, picks: 3, searched: 20, s2Calls: 1 }, 1))
      .toBe("회차 1 · 주제 회차 · 후보 42 · 묶음 3편 · 검색 후보 20 · S2 호출 1");
  });
  // citations.snapshot(2026-10-23 혜성 3묶음) — 주기 잡이라 단위 머리 없음. 대상·요청 수는 싣지 않는다(점이 이미 말한다).
  it("citations.snapshot: 점·영향력 갱신·S2에 없음·실패 묶음·재시도 — targets·requests는 싣지 않는다", () => {
    const c = { targets: 501, requests: 2, points: 500, influential: 1, missing: 1, failed: 0, retries: 0 };
    expect(summarizeRun("citations.snapshot", c, 500)).toBe("점 500 · 영향력 갱신 1 · S2에 없음 1");
    expect(summarizeRun("citations.snapshot", { ...c, points: 1, influential: 0, missing: 0, failed: 1, retries: 2 }, 1))
      .toBe("점 1 · 실패 묶음 1 · 재시도 2");
  });

  it("구 notes 행: 네 큐·공급자 칸을 구 순서 그대로 읽는다(과거 행 판독)", () => {
    expect(summarizeRun("notes", { doneA: 1, doneB: 1, doneD: 3 } satisfies Partial<NoteRunSummary>, 0))
      .toBe("정리 노트 1 · 연결 제안 1 · 절 보강 3");
    expect(summarizeRun("notes", { llmClaude: 3, llmCodex: 1, llmFallbacks: 1, doneV: 4, vProfiled: 2, failedD: 2 } satisfies Partial<NoteRunSummary>, 0))
      .toBe("claude 3 · codex 1 · 폴백 1 · 검증 4 · 저자 프로필 2 · 절 보강 실패 2");
  });

  it("구 weekly·제안 행", () => {
    expect(summarizeRun("weekly", { ok: true, steps: 8, ranAt: "2026-08-22T00:00:00Z" } satisfies WeeklyRunSummary, 0)).toBe("스텝 8");
    expect(summarizeRun("evolution", { value: 3 } satisfies ValueRunSummary, 0)).toBe("결과 3");
  });
});

describe("summarizeRun — 상태별 공통 규칙", () => {
  it("failed: 오류만 있으면 '오류: …'(80자) — ErrorRunSummary(과거 행: 은퇴한 구 잡 래퍼 · 현행: run-record 회차 행 error — Task 7 closeRound)", () => {
    expect(summarizeRun("note", { error: "boom" } satisfies ErrorRunSummary, 0)).toBe("오류: boom");
    expect(summarizeRun("s2", { error: "x".repeat(200) }, 0)).toBe(`오류: ${"x".repeat(80)}`);
  });

  it("partial: 집계 뒤에 사유가 붙는다 — 오류 한 줄이 그 회차가 해낸 일을 덮지 않는다", () => {
    expect(summarizeRun("s2", { filled: 0, done: 3, failed: 1, error: "일시 실패 1건 — S2 429" }, 3))
      .toBe("수확 3 · 실패 1 · 오류: 일시 실패 1건 — S2 429");
  });

  it("버킷 행의 실패 사유 lastError는 끝에 '마지막 실패: …'(80자) — 행 전체 예외 error('오류:')와 말을 가른다(Task 7 · R36)", () => {
    const bucket: Partial<BucketRunSummary> & Record<string, unknown> = {
      doneA: 1, failed: 1, unitsOk: 1, unitsFailed: 1, unitsBlocked: 0, lastUnitId: "p9", lastError: "parse",
    };
    expect(summarizeRun("note", bucket, 2)).toBe(`${lead("note", 2)} · 정리 노트 1 · 실패 1 · 마지막 실패: parse`);
    expect(summarizeRun("enrich", { failedD: 1, lastError: "y".repeat(200) }, 1))
      .toBe(`${lead("enrich", 1)} · 절 보강 실패 1 · 마지막 실패: ${"y".repeat(80)}`);
  });

  it("blocked: '한도 일시정지'가 맨 앞 — 고정 형상 limit:<provider>(R37), 재설정을 알면 싣고 모르면 사유만, 막히기 전 집계도 남는다", () => {
    expect(summarizeRun("note", { blockedReason: "limit:claude", resetAt: null } satisfies BlockedRunSummary, 0))
      .toBe("⏸ 한도 일시정지(limit:claude)");
    expect(summarizeRun("note", { blockedReason: "limit:codex", resetAt: "2026-09-20T03:00:00.000Z", doneA: 2, unitsOk: 2, unitsBlocked: 1 }, 3))
      .toBe(`⏸ 한도 일시정지(limit:codex · 재설정 2026-09-20T03:00:00.000Z) · ${lead("note", 3)} · 정리 노트 2`);
    expect(summarizeRun("notes", { blockedReason: "limit:claude", resetAt: null, doneA: 2, failed: 1 }, 0)).toContain("실패 1");
  });

  it("공급자 아닌 막힘(embed:ollama — 2026-10-19 B4)은 '한도 일시정지'가 아니다 — 사유는 오류 칸이 말한다", () => {
    const s = summarizeRun("curate", { blockedReason: "embed:ollama", error: "임베딩 서버(Ollama) 연결 안 됨 — fetch failed" }, 0);
    expect(s).not.toContain("한도");
    expect(s).toContain("오류: 임베딩 서버(Ollama) 연결 안 됨 — fetch failed");
  });

  it("aborted: 좌초 종결 행은 '중단 — 러너 재시작'(구 요약은 '완료'로 그렸다)", () => {
    expect(summarizeRun("curate", { ...ABORTED_RUN_SUMMARY }, 0)).toBe("중단 — 러너 재시작");
    // 좌초 종결은 사유를 기존 요약에 병합한다(abortUnfinishedRuns — Task 8 판정 a): 버킷 행이면 그 시간 앞 단위의
    // 집계가 남아 사유 뒤에 그대로 선다(요약이 사유 한 칸으로 덮이던 때는 앞 단위들이 이력에서 사라졌다).
    expect(summarizeRun("note", {
      doneA: 2, llmClaude: 4, unitsOk: 2, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p2", ...ABORTED_RUN_SUMMARY,
    }, 2)).toBe(`중단 — 러너 재시작 · ${lead("note", 2)} · 정리 노트 2`);
  });

  it("ok인데 셀 것이 없으면 '완료' · 0 칸은 싣지 않는다 · 단위 0이면 머리도 없다", () => {
    expect(summarizeRun("note", {}, 0)).toBe("완료");
    expect(summarizeRun("note", { doneA: 0, failed: 0 }, 0)).toBe("완료");
    expect(summarizeRun("enrich", { doneD: 2, failedD: 0 }, 0)).toBe("절 보강 2");
  });

  it("단위 머리는 즉시·배치 잡만 — 주기 잡(회차)과 구 잡(메타 없음)은 unitCount가 있어도 없다", () => {
    expect(summarizeRun("cwc", { done: 1 }, 7)).toBe("수확 1");
    expect(summarizeRun("notes", { doneA: 1 }, 7)).toBe("정리 노트 1");
  });

  it("키 격리 — 잡의 표만 읽으므로 같은 이름 키가 남의 줄에 새지 않는다(구 입구 술어의 존재 이유가 사라졌다)", () => {
    expect(summarizeRun("verify.institution", { promoted: 1 }, 0)).toBe("완료");  // 구 judge 키
    expect(summarizeRun("judge", { vPromoted: 1 }, 0)).toBe("완료");              // 기관 키(구 judge 표에 없다)
    expect(summarizeRun("s2", { candidates: 7, called: 1 }, 0)).toBe("완료");    // curate 입구
    expect(summarizeRun("rebuild", { done: 3, remaining: 2 }, 0)).toBe("완료");  // 수확 키
    expect(summarizeRun("note", { doneB: 2 }, 0)).toBe("완료");                   // suggest 키(note 단위는 doneB를 안 싣는다)
  });
});

describe("성공 · 실패 한 쌍 — 부분 회차의 머리(사용자 2026-11-18 \"부분이면 일부 성공인가 · 성공 수를 같이\")", () => {
  it("s2 부분(S2 429 회로): 성공 = 재수확 + 폴백 채움 + 포착 다시 찾음 · 실패 = 실패 — 꼬리는 그 칸을 다시 싣지 않는다 · 옛 회로 말 \"n건 뒤 중단\"은 \"연속 거절 n건에 중단\"으로", () => {
    const s2 = {
      filled: 1, done: 11, skipped: 0, missing: 3, failed: 9, remaining: 40, retries: 12, recaptured: 2, circuit: 1,
      error: "S2 429 회로 — 6건 뒤 중단(남은 대상은 다음 회차) · Semantic Scholar 429",
    };
    expect(summarizeRun("s2", s2, 14, "partial"))
      .toBe("성공 14 · 실패 9 · S2에 없음 3 · 남음 40 · 재시도 12 · 오류: S2 429 회로 — 연속 거절 6건에 중단(남은 대상은 다음 회차) · Semantic Scholar 429");
  });

  it("authors 부분: 성공 = 갱신한 프로필(updated) — 회로 사유의 수(연속 거절)는 성공 수가 아니다 · 옛 행(value)도", () => {
    const authors = { updated: 15, failed: 2, retries: 6, circuit: 1, error: "S2 429 회로 — 연속 거절 6건에 중단(남은 대상은 다음 회차)" };
    expect(summarizeRun("authors", authors, 15, "partial"))
      .toBe("성공 15 · 실패 2 · 재시도 6 · 오류: S2 429 회로 — 연속 거절 6건에 중단(남은 대상은 다음 회차)");
    expect(summarizeRun("authors", { value: 4, failed: 1 }, 0, "partial")).toBe("성공 4 · 실패 1");
  });

  it("LLM 배치 부분: 버킷 행은 단위 칸으로(성공 = 끝낸 단위 + 곁일만 실패한 단위 · 실패 = 실패 단위) — 꼬리에서 그 잡의 성공·실패 칸이 빠지고 까닭은 마지막 실패로 · 회차 행(affiliations)은 표로", () => {
    const bucket = { doneV: 3, vProfiled: 2, failedV: 1, unitsOk: 2, unitsPartial: 1, unitsFailed: 1, unitsBlocked: 0, lastUnitId: "a4", lastError: "JSON 객체 없음" };
    expect(summarizeRun("verify.author", bucket, 4, "partial"))
      .toBe(`성공 3 · 실패 1 · ${lead("verify.author", 4)} · 저자 프로필 2 · 마지막 실패: JSON 객체 없음`);
    // 정리 노트(실DB 꼴) — 쌍의 "실패 1"과 표의 "실패 1"이 겹쳐 서지 않는다
    const note = { doneA: 13, failed: 1, unitsOk: 12, unitsFailed: 1, unitsBlocked: 0, lastUnitId: "p13", lastError: "Expected ',' or '}'" };
    expect(summarizeRun("note", note, 13, "partial")).toBe(`성공 12 · 실패 1 · ${lead("note", 13)} · 마지막 실패: Expected ',' or '}'`);
    const aff = { read: 5, noInfo: 1, failed: 1, callFailed: 2, gaveUp: 0, error: "codex 호출 실패" } satisfies Partial<AffiliationsCounters> & { error: string };
    expect(summarizeRun("affiliations", aff, 8, "partial")).toBe(`성공 5 · 실패 3 · ${lead("affiliations", 8)} · 첫 쪽 소속 없음 1 · 오류: codex 호출 실패`);
  });

  it("citations.snapshot 부분: 실패는 논문 수(대상 − 점 − S2에 없음) — 꼬리의 실패 묶음(요청 수)은 그대로", () => {
    const c = { targets: 1200, requests: 3, points: 700, influential: 0, missing: 0, failed: 1, retries: 2, error: "Semantic Scholar 429" };
    expect(summarizeRun("citations.snapshot", c, 700, "partial")).toBe("성공 700 · 실패 500 · 실패 묶음 1 · 재시도 2 · 오류: Semantic Scholar 429");
  });

  it("실패 회차는 성공이 하나라도 있을 때만 쌍을 세운다 · ok 회차는 그대로(쌍 없음 — status 생략도 ok) · blocked·aborted도 그대로", () => {
    expect(summarizeRun("citations.snapshot", { targets: 500, requests: 1, points: 0, missing: 0, failed: 1, error: "HTTP 400" }, 0, "failed"))
      .toBe("실패 묶음 1 · 오류: HTTP 400");
    expect(summarizeRun("s2", { done: 2, failed: 3, error: "boom" }, 2, "failed")).toBe("성공 2 · 실패 3 · 오류: boom");
    expect(summarizeRun("authors", { updated: 12, failed: 1, retries: 3 }, 12, "ok")).toBe("프로필 12 · 실패 1 · 재시도 3");
    expect(summarizeRun("authors", { updated: 12, failed: 1, retries: 3 }, 12)).toBe("프로필 12 · 실패 1 · 재시도 3");
    expect(summarizeRun("s2", { done: 2, failed: 1 }, 2, "blocked")).toBe("수확 2 · 실패 1");
    // 회차 하나가 단위라 부분이 없는 잡은 쌍이 없다
    expect(summarizeRun("spotlight", { collected: 3, inserted: 1, failedCollectors: 1 }, 1, "failed"))
      .toBe(`${lead("spotlight", 1)} · 후보 3 · 새 카드 1 · 수집기 실패 1`);
  });

  it("OUTCOME_RULES도 job_runs.job 어휘 전부를 덮는다(Record — 빠지면 tsc) · 현행 잡 중 쌍이 없는 것은 회차 하나가 단위인 넷뿐", () => {
    expect(Object.keys(OUTCOME_RULES).sort()).toEqual([...JOB_RUN_NAMES].sort());
    expect(JOB_IDS.filter((id) => OUTCOME_RULES[id] == null).sort()).toEqual(["curate", "rebuild", "recommend", "spotlight"]);
  });
});

describe("표 전수", () => {
  it("SUMMARY_RULES는 job_runs.job 어휘 전부(현행 JOB_IDS + 구 4)를 정확히 덮는다 — 구 표는 LEGACY_JOB_NAMES로 펼쳤다", () => {
    expect(Object.keys(SUMMARY_RULES).sort()).toEqual([...JOB_RUN_NAMES].sort());
    for (const name of LEGACY_JOB_NAMES) expect(SUMMARY_RULES[name].counters.length).toBeGreaterThan(0);
    expect(JOB_RUN_NAMES.length).toBe(JOB_IDS.length + LEGACY_JOB_NAMES.length);
  });
});

// 종류별 회차 줄(호출 종류 설계 §7.1) — 사용자 2026-12-06 "하위 기록에 전부 페이지 기록이 아니라 좀 더 구체적으로 알 수 있어야지".
// 단위마다 종류를 하나씩 묻는 잡(저자 · 기관 · 출처 검증)은 단위 수 자리(`저자 6`)에 종류별 수를 쓴다(`신원 4 · 지금 소속 2`). 수는 summary.kinds(run-record.ts)가 낸다.
// 그 수가 묶음의 단위 수와 맞을 때만 쓴다 — 단위마다 종류를 여럿 묻는 정리 노트 · 호출 없이 끝난 단위가 낀 검증 묶음은 종전 줄(`논문 3`)이다.
describe("종류별 회차 줄 — 단위마다 종류를 하나 묻는 잡은 단위 수 자리에 종류별로 센다", () => {
  const kindTally = (units: number): KindTally => ({ calls: units, byModel: {}, escalated: 0, fallbacks: 0, units, unitsFailed: 0, unreadable: 0 });
  /** 버킷 행 — 종류별 단위 수(kinds) + 버킷 고정 칸. rest = 그 잡의 러너 counters. */
  const bucketWith = (units: Partial<Record<CallKindId, number>>, rest: Record<string, unknown> = {}) => ({
    ...rest, unitsOk: Object.values(units).reduce((n, v) => n + v, 0), unitsFailed: 0, unitsBlocked: 0, lastUnitId: "x",
    kinds: Object.fromEntries(Object.entries(units).map(([k, n]) => [k, kindTally(n)])),
  });

  it("저자 검증 — 신원 4 · 지금 소속 2", () => {
    expect(summarizeRun("verify.author", bucketWith({ "author-identity": 4, "author-affiliation": 2 }), 6, "ok")).toContain("신원 4 · 지금 소속 2");
  });

  it("단위 수 자리를 대신한다 — 합(저자 6)은 쓰지 않고, 그 뒤 칸은 그대로 이어 선다", () => {
    const line = summarizeRun("verify.author", bucketWith({ "author-identity": 4, "author-affiliation": 2 }, { doneV: 6, vProfiled: 3 }), 6);
    expect(line).toBe("신원 4 · 지금 소속 2 · 검증 6 · 저자 프로필 3");
    expect(line).not.toContain(lead("verify.author", 6));
  });

  it("단위마다 종류를 하나 묻는 세 검증 잡(기관 · 출처 · 저자)은 종류별로 센다", () => {
    expect(summarizeRun("verify.institution", bucketWith({ "institution-promote": 5, "institution-profile": 1 }, { doneV: 6, vPromoted: 5, vProfiled: 1 }), 6))
      .toBe("표기 묶기 5 · 프로필 1 · 검증 6 · 기관 승격 5 · 기관 프로필 1");
    expect(summarizeRun("verify.venue", bucketWith({ "venue-place": 2, "venue-year": 1 }, { doneV: 3, vVenueAssigned: 2 }), 3))
      .toBe("실린 곳 2 · 실린 해 1 · 검증 3 · 확정 2");
    // 선언 표(JOB_META[잡].kinds)가 정한 종류 여럿인 잡 넷 — 새 잡이 종류를 둘 이상 부르게 되면 이 목록이 먼저 알린다(정리 노트는 단위마다 둘을 물어 아래에서 따로 본다)
    expect(JOB_IDS.filter((id) => (JOB_META[id].kinds?.length ?? 0) > 1).sort()).toEqual(["note", "verify.author", "verify.institution", "verify.venue"]);
  });

  // 정리 노트는 단위마다 노트와 이어 붙인 연결 제안 둘을 묻는다 — 종류별 수의 합(6)이 단위 수(3)와 맞지 않으니 종전 줄 그대로다(종류별 수는 화면 §7.2가 보인다).
  // 겹쳐 서면 "연결 제안 3"이 같은 이력 표의 연결 제안 잡 줄("연결 제안 3" = 저장한 제안 수)과 다른 뜻이 된다.
  it("정리 노트는 종전 줄 그대로다 — 단위마다 종류를 둘 묻는 잡이라 종류별 수의 합이 단위 수와 안 맞는다", () => {
    expect(summarizeRun("note", bucketWith({ note: 3, suggest: 3 }, { doneA: 3 }), 3)).toBe(`${lead("note", 3)} · 정리 노트 3`);
    expect(summarizeRun("note", bucketWith({ note: 3, suggest: 3 }, { doneA: 3 }), 3)).toBe("논문 3 · 정리 노트 3");
    // 노트 단계에서 실패한 단위는 노트만 물었다 — 단위 4 = 노트 4 · 연결 제안 3(셋은 이어 붙였다): 합 7 ≠ 4
    expect(summarizeRun("note", bucketWith({ note: 4, suggest: 3 }, { doneA: 3, failed: 1 }), 4)).toBe("논문 4 · 정리 노트 3 · 실패 1");
  });

  // 종류별 수의 합이 묶음의 단위 수와 같을 때만 쓴다(각 단위가 종류를 하나씩 물었다) — 호출 없이 끝난 단위 · 종류를 알기 전에 던진 단위가 낀 묶음은 합이 모자라 종전 줄이다.
  it("종류별 수의 합이 묶음의 단위 수와 같을 때만 종류별로 센다 — 모자라거나(호출 없이 끝난 단위가 낌) 넘치면 종전 줄(저자 N)", () => {
    const rest = { doneV: 6, vProfiled: 3 };
    expect(summarizeRun("verify.author", bucketWith({ "author-identity": 4, "author-affiliation": 2 }, rest), 6)).toBe("신원 4 · 지금 소속 2 · 검증 6 · 저자 프로필 3");
    expect(summarizeRun("verify.author", bucketWith({ "author-identity": 4, "author-affiliation": 1 }, rest), 6)).toBe("저자 6 · 검증 6 · 저자 프로필 3"); // 합 5 < 6
    expect(summarizeRun("verify.author", bucketWith({ "author-identity": 2 }, { doneV: 2 }), 3)).toBe("저자 3 · 검증 2"); // 신원 2뿐인데 단위 3 — "신원 2"로 읽히면 한 단위가 사라진다
    expect(summarizeRun("verify.author", bucketWith({ "author-identity": 4, "author-affiliation": 3 }, rest), 6)).toBe("저자 6 · 검증 6 · 저자 프로필 3"); // 합 7 > 6
  });

  it("단위가 0인 종류는 줄에 안 나온다 · 순서는 선언 순서(JOB_META[잡].kinds)이지 저장된 키 순서가 아니다", () => {
    expect(summarizeRun("verify.author", bucketWith({ "author-affiliation": 2, "author-identity": 0 }), 2)).toBe("지금 소속 2");
    expect(summarizeRun("verify.author", bucketWith({ "author-affiliation": 2, "author-identity": 4 }), 6)).toBe("신원 4 · 지금 소속 2");
    expect(summarizeRun("verify.venue", bucketWith({ "venue-year": 1, "venue-place": 2 }), 3)).toBe("실린 곳 2 · 실린 해 1");
  });

  it("종류 이름은 종류 선언의 줄임말이다(CALL_KINDS[k].short) — 한 곳", () => {
    for (const job of JOB_IDS.filter((id) => id.startsWith("verify.") && (JOB_META[id].kinds?.length ?? 0) > 1)) {
      const kinds = JOB_META[job].kinds!;
      const line = summarizeRun(job, bucketWith(Object.fromEntries(kinds.map((k, i) => [k, i + 1]))), kinds.reduce((n, _k, i) => n + i + 1, 0));
      expect(line, job).toBe(kinds.map((k, i) => `${CALL_KINDS[k].short} ${i + 1}`).join(" · "));
    }
  });

  it("종류가 하나인 잡은 지금 그대로 — kinds 칸이 있어도 줄이 한 글자도 안 바뀐다", () => {
    for (const job of JOB_IDS.filter((id) => JOB_META[id].kinds?.length === 1)) {
      const kind = JOB_META[job].kinds![0];
      const plain = { unitsOk: 3, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "x", doneA: 3, doneB: 3, doneD: 3, doneV: 3, read: 3, calls: 3, candidates: 3, called: 1 };
      expect(summarizeRun(job, { ...plain, kinds: { [kind]: kindTally(3) } }, 3), job).toBe(summarizeRun(job, plain, 3));
    }
    expect(summarizeRun("suggest", bucketWith({ suggest: 3 }, { doneB: 3 }), 3)).toBe(`${lead("suggest", 3)} · 연결 제안 3`);
  });

  it("kinds 칸이 없는 옛 행은 지금 그대로 — 지어낸 수가 없다(종류가 여럿인 잡도)", () => {
    expect(summarizeRun("verify.author", { doneV: 3, vProfiled: 2, unitsOk: 3, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "a3" }, 3))
      .toBe(`${lead("verify.author", 3)} · 검증 3 · 저자 프로필 2`);
    expect(summarizeRun("note", { doneA: 2, unitsOk: 2, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p2" }, 2)).toBe(`${lead("note", 2)} · 정리 노트 2`);
  });

  it("kinds는 있는데 단위가 있는 종류가 하나도 없으면(호출이 없던 단위뿐) 단위 수 자리가 그대로다 · 모양이 틀린 kinds도 옛 줄로", () => {
    expect(summarizeRun("verify.author", { ...bucketWith({ "author-identity": 0 }), doneV: 1 }, 1)).toBe(`${lead("verify.author", 1)} · 검증 1`);
    for (const bad of ["x", 7, [], { "author-identity": "x" }, { "author-identity": { units: "4" } }, { "no-such-kind": kindTally(4) }]) {
      expect(summarizeRun("verify.author", { doneV: 4, unitsOk: 4, kinds: bad }, 4), JSON.stringify(bad)).toBe(`${lead("verify.author", 4)} · 검증 4`);
    }
  });

  it("부분 회차의 성공 · 실패 쌍 · 한도 머리 · 마지막 실패와 함께 서도 종류별 수가 단위 머리 자리에 선다", () => {
    const bucket = {
      ...bucketWith({ "author-identity": 3, "author-affiliation": 1 }, { doneV: 3, vProfiled: 2, failedV: 1 }),
      unitsOk: 2, unitsPartial: 1, unitsFailed: 1, lastUnitId: "a4", lastError: "JSON 객체 없음",
    };
    expect(summarizeRun("verify.author", bucket, 4, "partial")).toBe("성공 3 · 실패 1 · 신원 3 · 지금 소속 1 · 저자 프로필 2 · 마지막 실패: JSON 객체 없음");
    const blocked = { ...bucketWith({ "venue-place": 2, "venue-year": 1 }, { doneV: 2 }), unitsBlocked: 1, blockedReason: "limit:codex", resetAt: "2026-12-06T03:00:00.000Z" };
    expect(summarizeRun("verify.venue", blocked, 3, "blocked")).toBe("⏸ 한도 일시정지(limit:codex · 재설정 2026-12-06T03:00:00.000Z) · 실린 곳 2 · 실린 해 1 · 검증 2");
  });
});
