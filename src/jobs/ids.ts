/**
 * 잡 id 정본(실행 구조 리뉴얼 스펙 §2·§5) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 따로 두나: 이 배열 한 벌을 schema.ts(job_policy.job_id·job_runs.job enum), 레지스트리 메타
 * (클라 번들), 순수 스케줄러, 신호 파서(`run:<jobId>`), API `[id]` 검증이 모두 읽는다.
 *   - schema.ts에 두면 "use client" 화면이 id 하나 얻으려고 drizzle pg-core까지 끌고 간다.
 *   - registry-meta.ts(화면 문구)에 두면 schema.ts가 화면 문구 모듈을 import하는 역방향이 된다.
 * drizzle-kit은 schema.ts를 따라 이 파일도 번들해 읽는데 경로 별칭(`@/`)을 풀지 못한다 — 그래서 이
 * 파일은 아무것도 import하지 않는다(tests/jobs/ids.test.ts가 핀).
 */

/** 현행 잡 전부(스펙 §2 표 순서 — LLM 그룹 → 수확 그룹 · judge는 2026-09-24 은퇴 · spotlight는 홈 스포트라이트 후보 회차, 2026-10-02 ·
 *  verify.citation·verify.venue는 LLM 인용 확인·출처 확정, 2026-10-04 인박스 스펙 §7 — 기존 verify.* 뒤 · recommend는 주간 추천 묶음,
 *  2026-10-21 추천 스펙 §5 · citations.snapshot은 인용 수 스냅숏(인용 속도의 재료), 2026-10-23 혜성 3묶음 — 끝 · affiliations는 첫 쪽 소속
 *  읽기, 2026-11-15 기관 스펙 §15.3 — 그 산출(새 소속 표기)을 승격하는 verify.institution 앞).
 *  화면 순서는 registry-meta의 JOB_ORDER가 따로 정한다. */
export const JOB_IDS = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "affiliations", "verify.institution", "verify.citation", "verify.venue",
  "curate", "cwc", "github", "conferences", "s2", "authors", "rebuild", "spotlight", "recommend", "citations.snapshot",
] as const;
export type JobId = (typeof JOB_IDS)[number];

/** 신호 `run:<jobId>`·API 경로 `[id]`처럼 **밖에서 온 문자열**을 잡 id로 받을 때의 유일한 가드. */
export function isJobId(x: unknown): x is JobId {
  return typeof x === "string" && (JOB_IDS as readonly string[]).includes(x);
}

/**
 * job_runs.job에만 남는 과거 이름 — 과거 행을 읽기 위해서만 존치한다(새 행은 T7 데몬 교체 이후 JOB_IDS만 쓴다).
 *   weekly = 은퇴한 주간 묶음 회차 · evolution = 은퇴한 진화 제안 잡 · notes = 구 노트 러너 회차(→ note)
 *   · judge = 은퇴한 Ollama 인용 판정 잡(2026-09-24 — 판정 50건 중 규칙 기본값(nominal)과 다른 결과 1건뿐. 회색지대는
 *     nominal로 두고 인박스 인용 확인 흐름(중요도 카드)에서 사람이 올린다).
 * 나머지 구 이름(cwc·github·conferences·s2·authors·rebuild·curate)은 현행 id와 철자가 같아 JOB_IDS가 받는다.
 */
export const LEGACY_JOB_NAMES = ["weekly", "evolution", "notes", "judge"] as const;
export type LegacyJobName = (typeof LEGACY_JOB_NAMES)[number];

/** job_runs.job의 값 집합(text enum — DDL 없음, TS 타입만 좁힌다). */
export const JOB_RUN_NAMES = [...JOB_IDS, ...LEGACY_JOB_NAMES] as const;
export type JobRunName = JobId | LegacyJobName;

/**
 * 잡 회차 종결 어휘(스펙 §5) — ok=성공 · partial=일부 단위 실패/한도 전 중단(1단계 백오프 1h = 틱 리듬 — backoff.ts)
 * · failed=회차 실패(백오프 대상) · blocked=공급자 한도(실패 아님) · aborted=기동 시 좌초 종결.
 * 화면 라벨·색은 src/jobs/status-vocab.ts(T2) 한 벌.
 */
export const JOB_STATUSES = ["ok", "partial", "failed", "blocked", "aborted"] as const;
export type JobRunStatus = (typeof JOB_STATUSES)[number];
