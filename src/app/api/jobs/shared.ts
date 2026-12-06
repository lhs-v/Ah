/**
 * /api/jobs/* 공용 — 실패 형상 한 벌과 이력 필터 어휘 가드(실행 구조 리뉴얼 §6).
 *
 * 잡 id 가드는 여기 다시 적지 않는다 — src/jobs/ids.ts `isJobId`가 신호 파서(`run:<jobId>`)와 공유하는 유일한
 * 가드다(Task 1). 실패 형상 `{ ok: false, status, error }`는 route가 `{ error }` + status로 편다(authors/[id]/refresh
 * 관례 — logic은 Next 런타임을 모른다).
 */
import { JOB_RUN_NAMES, type JobRunName } from "@/jobs/ids";

export type ApiFail = { ok: false; status: 400 | 404; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

/** 이력 필터(?job=)는 구 값(ids.ts LEGACY_JOB_NAMES)도 받는다 — 과거 행을 거르는 필터라서다. 실행·정책은 isJobId만. */
export function isJobRunName(x: unknown): x is JobRunName {
  return typeof x === "string" && (JOB_RUN_NAMES as readonly string[]).includes(x);
}

export function unknownJob(id: string): ApiFail {
  return { ok: false, status: 404, error: "not_found", message: `알 수 없는 잡: ${id}` };
}

/** 호출 종류 id 가드는 src/jobs/call-kind-ids.ts `isCallKindId` 한 벌이다(잡의 isJobId와 같은 역할). */
export function unknownCallKind(kind: string): ApiFail {
  return { ok: false, status: 404, error: "not_found", message: `알 수 없는 호출 종류: ${kind}` };
}
