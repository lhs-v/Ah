/**
 * 잡 레지스트리(실행 구조 리뉴얼 설계 §2) — 메타(registry-meta.ts, 순수 상수) + 러너(runners/*) = JobDef.
 * 데몬(scripts/note-run.ts)·상태 API(src/jobs/view.ts 등)가 이 표 하나를 읽는다. 잡 추가 = JOB_IDS 1줄 +
 * JOB_META 1항 + 아래 RUNNERS 1항(tsc가 Record<JobId, …> 누락을 잡고, tests/jobs/registry.test.ts가 실행 입구
 * 짝·검증기 1:1·cheapBacklog 표를 잡는다).
 *
 * 서버 전용이다 — 러너가 DB·CLI 배선을 import하므로 "use client" 파일은 registry-meta.ts만 본다(클라 번들 규율).
 * 의존은 선언하지 않는다: hasWork가 데이터 조건으로 대체한다(verify는 대상 0이면 0 · note→suggest는 note 단위 안).
 * 타입은 runners/types.ts 한 벌을 재수출만 한다 — 여기서 새로 선언하지 않는다.
 */
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { noteRunners, suggestRunners } from "./runners/note";
import { enrichRunners } from "./runners/enrich";
import { createVerifyRunners } from "./runners/verify";
import { curateRunners } from "./runners/curate";
import { HARVEST_RUNNERS } from "./runners/harvest";
import { spotlightRunners } from "./runners/spotlight";
import { recommendRunners } from "./runners/recommend";
import { affiliationsRunners } from "./runners/affiliations";
import type { JobDef, JobRunners } from "./runners/types";

export type {
  JobCtx, JobDef, JobRunners, UnitResult, RoundResult, CallLlm, LlmReply, HarvestJobId,
} from "./runners/types";

const RUNNERS: Record<JobId, JobRunners> = {
  note: noteRunners,
  suggest: suggestRunners,
  enrich: enrichRunners,
  "verify.benchmark": createVerifyRunners("benchmark"),
  "verify.author": createVerifyRunners("author"),
  affiliations: affiliationsRunners, // 첫 쪽 소속 읽기(기관 스펙 §15.3) — batch 회차 잡
  "verify.institution": createVerifyRunners("institution"),
  "verify.citation": createVerifyRunners("citation"),
  "verify.venue": createVerifyRunners("venue"),
  curate: curateRunners,
  ...HARVEST_RUNNERS, // cwc·github·conferences·s2·authors·rebuild·citations.snapshot
  spotlight: spotlightRunners,
  recommend: recommendRunners,
};

export const JOB_REGISTRY: Record<JobId, JobDef> = Object.fromEntries(
  JOB_IDS.map((id) => [id, { ...JOB_META[id], ...RUNNERS[id] }]),
) as Record<JobId, JobDef>;
