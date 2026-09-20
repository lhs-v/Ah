/**
 * 큐레이터 한 회차(개념 층 설계 §3.1·§3.2) — 임베딩 최신화 → 규칙 후보 → LLM 판정 1회 → 적용.
 *
 * 왜 별도 모듈인가: 부르는 입구가 둘(데몬의 주기 틱 · 사람의 [지금 큐레이션])인데 데몬 파일
 * (scripts/note-run.ts)은 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다 — run-enrich·
 * run-verify와 같은 자리다. LLM과 임베딩은 **주입**받는다: 이 파일은 CLI도 Ollama도 모른다
 * (실 호출은 러너만이라는 규율 — 웹·주간 러너가 이 함수를 부르게 되는 일이 없게 하는 방벽이기도 하다).
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { methods } from "@/db/schema";
import { lastOkOf } from "@/ops/job-runs";
import { embedModelName } from "@/embeddings/model";
import { refreshMethodEmbedding } from "./embed";
import { collectCandidates, type CurateCandidates } from "./candidates";
import { buildCuratePrompt } from "./prompt";
import { parseCurateOutput } from "./parse";
import { applyCurateDecision } from "./apply";

/** 그대로 job_runs.summary가 된다(호출부 recordRun) — 소비자는 /status 이력의 summarizeRun. */
export type CurateRunSummary = {
  /** 이 회차가 LLM에 보낸 후보 수(개념 + 쌍). 0이면 called=false. */
  candidates: number;
  called: boolean;
  merged: number;
  renamed: number;
  proposed: number;
  /** 이번 회차가 **손대지 않은** 건수 — 중복(round_duplicate)·부재(missing)·실패(merge_failed…)다(m6).
   *  안전장치에 걸린 강등분은 여기가 아니라 `proposed`가 센다(그쪽은 제안 행을 실제로 남긴다).
   *  사유 목록은 싣지 않는다 — 사람이 읽는 자리는 /status 제안 카드이고, 이 칸은 회차 이력의 숫자다. */
  skipped: number;
};

export type CurateDeps = {
  /** mxbai 임베딩(Ollama). 러너가 @/embeddings/model의 embed를 그대로 넘긴다. */
  embed: (t: string) => Promise<number[]>;
  /** 정책 공급자 1회 호출(claude -p | codex). 러너가 모델·effort·폴백을 이미 닫아 넘긴다. */
  callLlm: (prompt: string) => Promise<string>;
  /** 종료 요청 훅(러너가 `() => stopping`을 넘긴다) — 아래 ① 전수 스윕이 종료 대기 상한(§7.6)을
   *  먹지 않게 한다. 활성 개념이 수백이고 바뀐 것이 많은 회차면 이 루프만으로 수 분이 걸린다.
   *  멈춰도 회차는 그대로 이어 간다(후보 0이면 곧 끝난다) — 다음 회차가 남은 개념을 잇는다. */
  shouldStop?: () => boolean;
};

/** 후보 묶음 전체의 id 집합 — 파서가 미지 id를 드롭하는 기준(§3.2). */
function knownIdsOf(c: CurateCandidates): Set<string> {
  const ids = new Set<string>();
  for (const m of c.fresh) ids.add(m.id);
  for (const m of c.single) ids.add(m.id);
  for (const p of c.pairs) { ids.add(p.a.id); ids.add(p.b.id); }
  return ids;
}

/** 후보 묶음 전체가 나열한 논문 id 집합(R3) — split 제안의 `paperIds`가 그 후보의 `papers`
 *  목록(collectCandidates가 이미 ≤`CURATE_PAPERS_PER_CANDIDATE`로 자른 것) 밖으로 못 나가게
 *  파서가 거르는 기준. knownIdsOf와 자리를 나누는 이유: 하나는 개념 id, 하나는 논문 id로
 *  어휘가 달라 한 Set에 섞으면 파서가 무엇을 걸렀는지(개념인지 논문인지) 구분이 안 된다. */
function knownPaperIdsOf(c: CurateCandidates): Set<string> {
  const ids = new Set<string>();
  for (const m of c.fresh) for (const p of m.papers) ids.add(p.id);
  for (const m of c.single) for (const p of m.papers) ids.add(p.id);
  for (const { a, b } of c.pairs) {
    for (const p of a.papers) ids.add(p.id);
    for (const p of b.papers) ids.add(p.id);
  }
  return ids;
}

export async function runCurate(db: Db, deps: CurateDeps): Promise<CurateRunSummary> {
  // 이 회차가 쓰는 임베딩 모델 — 회차 시작에서 **한 번** 읽어 아래 두 소비자에게 같은 값을 넘긴다.
  const model = embedModelName();

  // ① 임베딩 최신화 — 이웃 쌍 후보(§3.1 c)의 재료다. 전수를 훑되 실제 호출은 "없거나 해시가 다른"
  //    것만 나간다(판정은 refreshMethodEmbedding 안에 있다 — 여기서 해시를 다시 비교하면 규칙이
  //    두 벌이 된다). 순차인 이유: 뒤의 호출 1회와 달리 이쪽은 로컬 Ollama라 동시성을 올리면
  //    그 프로세스가 회차 내내 점유된다(러너는 같은 모델로 논문 임베딩도 돌린다).
  //
  //    왜 개념 생성·절 갱신 시점 훅이 아니라 여기 전수 스캔인가(스펙 §3.1과의 의도적 차이, R13
  //    확정): 훅을 여러 웹 경로(인입·절 저장)에 박으면 그 경로들이 Ollama를 직접 불러야 하는데,
  //    실 호출은 러너만이라는 규율(파일 머리 도크)이 깨진다. 대신 훑는 비용은 "전수 select 1회
  //    + 활성 개념 수(현재 147+)번의 해시 비교"뿐이다 — 해시가 같으면 embed는 안 나가므로, 회차마다
  //    실제 Ollama 호출은 그 주기 동안 이름·설명·정의가 **바뀐** 개념 수로 수렴한다(7일 주기라
  //    한 틱의 변경분은 전체의 일부다).
  const actives = await db.select({ id: methods.id }).from(methods).where(eq(methods.status, "active"));
  for (const m of actives) {
    if (deps.shouldStop?.()) break; // 종료 요청 — 남은 개념은 다음 회차가 잇는다(drainBatch의 enrich 루프와 같은 규율)
    await refreshMethodEmbedding(db, m.id, { embed: deps.embed, model });
  }

  // ② 지난 회차 이후 — job_runs의 마지막 **ok** curate 시각. 실패 회차가 창을 닫으면 그 회차가
  //    못 본 개념이 영영 후보에서 빠진다(lastOkOf가 ok=true만 보는 이유와 같은 규율).
  const since = await lastOkOf(db, "curate");

  // ③ 규칙 후보(LLM 전). 상한(CURATE_BATCH_MAX)은 collectCandidates가 이미 적용해 돌려준다.
  const candidates = await collectCandidates(db, since, model);
  const n = candidates.fresh.length + candidates.single.length + candidates.pairs.length;

  // ④ 후보 0이면 호출하지 않는다(§3.1 — 시계가 아니라 일감이 호출 수를 정한다).
  if (n === 0) return { candidates: 0, called: false, merged: 0, renamed: 0, proposed: 0, skipped: 0 };

  // ⑤ 판정 1회 → 파싱(미지 id·자기 병합·순환 드롭) → 적용(merge·rename 자동, split·discard는 제안).
  const raw = await deps.callLlm(buildCuratePrompt(candidates));
  const decision = parseCurateOutput(raw, knownIdsOf(candidates), knownPaperIdsOf(candidates));
  const report = await applyCurateDecision(db, decision);

  // ⑥ 요약. skipped는 **건수**만 — 사유 목록은 이력 jsonb에 담기엔 길고, 사람이 읽는 자리는 따로 있다.
  return {
    candidates: n, called: true,
    merged: report.merged, renamed: report.renamed, proposed: report.proposed,
    skipped: report.skipped.length,
  };
}

