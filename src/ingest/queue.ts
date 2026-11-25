import { eq, asc, and, lte, inArray } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { notifyNoteRunner } from "@/notes/notify";
import { steps } from "./steps";

// "wiki"는 S-Task B2(08-22)로 레지스트리에서 제거 — ingestJobs.step enum에는 남아 있어(과거 행
// 존치, schema.ts 주석) 스키마 enum ⊋ 레지스트리 키가 됐다. runNextJob 서두의 방어가 그 차를 흡수.
export type StepRegistry = Record<
  "fetch_pdf" | "extract" | "metadata" | "embed" | "reception" | "references" | "graph" | "cwc",
  (db: Db, paperId: string, ctx?: StepContext) => Promise<void>
>;
/** 큐가 스텝에 알려 주는 것 — lastTry: 이번 시도가 보통 실패로 끝나면 더 다시 하지 않는다(MAX_ATTEMPTS번째 시도). 쓰는 스텝은 fetch_pdf 하나 —
 *  공개 PDF 주소의 잠깐의 실패가 마지막 시도까지 이어지면 고장이 아니라 서지만 있는 논문이다(steps.ts). */
export type StepContext = { lastTry: boolean };

// 은퇴 스텝 명부(S-Task B2 리뷰) — 레지스트리·사슬에서 제거됐지만 enum·과거 원장 행이 남는 스텝.
// 잔존 pending 잡은 할 일이 없으므로 done으로 정직 종결한다(runNextJob 서두). 명부 **밖** 미등록
// 스텝은 반대로 배선 누락 신호라 failed로 만든다 — 전부 done으로 삼키면 "enum·인큐만 추가하고
// 레지스트리 등록을 빠뜨린" 새 스텝이 무관측 영구 미실행이 된다(종전 TypeError→failed의 가시성 보존).
export const RETIRED_STEPS: ReadonlySet<string> = new Set(["wiki"]);

const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 30_000;
// 레이트리밋(S2 429)은 코드 문제가 아니라 "지금은 더 못 받는다"는 뜻이라 3회·30초/60초 규칙과 맞지 않는다 — 2026-10-20 실사고: 대화 포착으로
// 75편이 4분에 들어오자 metadata 단계가 429를 27번 맞고 3편이 3회 만에 failed로 굳었다(사람이 재시도를 눌러야 풀림). 429는 더 길게·더 여러 번
// 물러났다 다시 집는다: 2분 × 시도 수(상한 10분), 최대 12회(≈1시간) — 그 뒤에도 안 되면 그때 failed(진짜 고장).
export const RATE_LIMIT_RE = /\b429\b|Too Many Requests/;
export const RATE_MAX_ATTEMPTS = 12;
export const RATE_BACKOFF_STEP_MS = 120_000;
export const RATE_BACKOFF_MAX_MS = 600_000;
/** 실패 뒤 다음 시도까지의 대기 — 레이트리밋이면 선형(2분 × n, 상한 10분), 아니면 지수(30초 → 60초). */
export function retryDelayFor(attempts: number, rateLimited: boolean): number {
  return rateLimited ? Math.min(RATE_BACKOFF_STEP_MS * attempts, RATE_BACKOFF_MAX_MS) : BACKOFF_BASE_MS * 2 ** (attempts - 1);
}
// 이 스텝들의 영구 실패는 논문을 failed로 만든다(본문 자체를 못 만든 상태) — reception 등 비필수 스텝 실패는 등록을 막지 않는다 (스펙 §8).
// fetch_pdf도 포함: arXiv 이정표는 PDF를 못 받으면 본문이 없어 처리 자체가 불가하므로 UI에 failed로 노출돼야 한다.
export const PAPER_CRITICAL_STEPS = new Set(["fetch_pdf", "extract", "metadata"]);

// 인제스트 사슬의 다음 스텝(§8 은닉 정지 방지, 07-19). steps.ts는 성공 시 각 함수 말단에서 다음을
// 인큐하지만, 비필수 스텝이 3회 실패하면 그 인큐가 안 돼 후속 사슬이 영구 정지한다("ready인데
// 임베딩·지도 없는 반쪽 논문"). 실패 시에도 이 맵으로 다음을 이어붙여 "임베딩만 빠진 채 나머지
// 완성"으로 수렴시킨다. 각 스텝은 DB를 직접 읽어(앞 스텝 리턴값 무의존) 독립 실행 가능.
// critical(fetch_pdf·extract·metadata)은 논문 자체가 failed라 제외, cwc·graph는 사슬 말단이라 없음
// (구 graph→wiki는 S-Task B2에서 wiki 스텝과 함께 제거 — graph가 말단으로 승격).
const CHAIN_NEXT: Partial<Record<string, string>> = {
  embed: "reception",
  reception: "references",
  references: "graph",
};

export async function resetStaleJobs(db: Db): Promise<void> {
  // 단일 프로세스 앱: 기동 시점에 running인 잡은 전부 크래시 잔재다
  // 크래시 복구는 의도적으로 백오프를 건너뛴다(runAfter 유지) — 크래시는 레이트리밋이 아니라 코드 문제일 가능성이 높다
  await db.update(ingestJobs).set({ status: "pending" }).where(eq(ingestJobs.status, "running"));
}

/**
 * 큐 바깥으로 나가는 부수효과(지금은 러너 깨우기 하나)는 주입한다 — 실 NOTIFY는 테스트에서
 * 수신자가 없어 관찰할 수 없고, 관찰하고 싶은 것은 "언제 부르는가"라는 조건이다.
 */
export type QueueDeps = { notify?: (db: Db, payload: string) => Promise<void> };

export async function runNextJob(db: Db, registry: StepRegistry = steps, deps: QueueDeps = {}): Promise<boolean> {
  const [job] = await db
    .select()
    .from(ingestJobs)
    .where(and(eq(ingestJobs.status, "pending"), lte(ingestJobs.runAfter, new Date())))
    .orderBy(asc(ingestJobs.createdAt))
    .limit(1);
  if (!job) return false;

  // S-Task B2 방어(08-22): 레지스트리에 없는 스텝의 pending 잡 — 명부 기반 두 갈래.
  const run = (registry as Partial<Record<typeof job.step, (db: Db, paperId: string, ctx?: StepContext) => Promise<void>>>)[job.step];
  if (!run) {
    if (RETIRED_STEPS.has(job.step)) {
      // 은퇴 스텝(구 'wiki')의 잔존 pending 잡. 과거 원장 행(done/failed)은 존치 관례로 남지만
      // 큐는 pending만 집으므로 무해하고, pending으로 남을 수 있는 건 제거 배포 직전 graph가
      // 인큐한 창 + retryPaper가 되살린 옛 failed 행뿐이다 — 할 일이 없으므로(그 재계산은 graph가
      // 이미 수행) 재시도·failed 소음 없이 done으로 종결한다.
      await db.update(ingestJobs).set({ status: "done" }).where(eq(ingestJobs.id, job.id));
    } else {
      // 명부 밖 미등록 스텝 — 배선 누락은 소음이 아니라 신호: 명시 failed로 목록에 노출한다.
      await db
        .update(ingestJobs)
        .set({ status: "failed", error: `레지스트리 밖 스텝 '${job.step}' — 스텝 추가 시 큐 레지스트리 배선 누락(의도된 은퇴면 RETIRED_STEPS 명부에 등재)` })
        .where(eq(ingestJobs.id, job.id));
    }
    return true;
  }

  const attempts = job.attempts + 1;
  await db.update(ingestJobs).set({ status: "running", attempts }).where(eq(ingestJobs.id, job.id));
  try {
    await run(db, job.paperId, { lastTry: attempts >= MAX_ATTEMPTS });
    await db.update(ingestJobs).set({ status: "done" }).where(eq(ingestJobs.id, job.id));
    // 파이프라인 말단 한 번 — 자동 입장(§2)과 러너 깨우기(§7.8)가 같은 조건을 쓰므로 한 번만 센다.
    if (await pipelineFinished(db, job.paperId)) {
      // 성공 경로도 ready만 입장 — metadata 스텝은 해소 실패 시 throw 없이 needs_review로 고치고
      // 다음 잡을 인큐하지 않아 여기 "말단"에 닿는다. 제목도 초록도 없는 점을 지도에 세우지 않는다.
      await enterMap(db, job.paperId, { requireReady: true });
      await notifyPaperReady(db, job.paperId, deps.notify ?? notifyNoteRunner);
    }
  } catch (e) {
    // 에러 메시지가 저장 불가 문자(NUL)나 거대한 실패 쿼리 파라미터(본문 전체)를 담을 수 있다 —
    // 기록 UPDATE 자체가 실패하면 잡이 running 좀비로 남으므로 정화·절단한다 (NUL PDF 실측 사고).
    const error = (e instanceof Error ? e.message : String(e)).replace(/\u0000/g, "").slice(0, 2000);
    const rateLimited = RATE_LIMIT_RE.test(error);
    if (attempts >= (rateLimited ? RATE_MAX_ATTEMPTS : MAX_ATTEMPTS)) {
      await db.update(ingestJobs).set({ status: "failed", error }).where(eq(ingestJobs.id, job.id));
      if (PAPER_CRITICAL_STEPS.has(job.step)) {
        await db.update(papers).set({ status: "failed" }).where(eq(papers.id, job.paperId));
      } else {
        // 비필수 스텝 영구 실패 — 사슬을 이어붙여 은닉 정지 방지(07-19). 실패 잡은 목록·재시도로 남고,
        // 다음 스텝은 독립 실행되어 이 스텝만 빠진 채 나머지가 완성된다. 다음 스텝 잡이 이미 있으면
        // 중복 인큐하지 않는다(재시도 성공 경로가 또 인큐할 수 있음 — done/pending 무관하게 존재 가드).
        const next = CHAIN_NEXT[job.step];
        if (next) {
          const [dup] = await db
            .select({ id: ingestJobs.id })
            .from(ingestJobs)
            .where(and(eq(ingestJobs.paperId, job.paperId), eq(ingestJobs.step, next as typeof job.step)))
            .limit(1);
          if (!dup) await db.insert(ingestJobs).values({ paperId: job.paperId, step: next as typeof job.step });
        }
      }
      // 실패로 끝나는 파이프라인도 **말단이면 입장시킨다**(리뷰 1 #6): 마지막 스텝(graph·cwc)이
      // 3회 실패하면 남는 잡이 없어 성공 경로의 자동 입장(위)이 영영 안 돌고, ready인데 지도에
      // 없는 논문이 조용히 생긴다. 사람에게 물을 카드도 이제 없으므로 여기서 닫는다.
      if (await pipelineFinished(db, job.paperId)) await enterMap(db, job.paperId, { requireReady: true });
    } else {
      // 지수 백오프: 30s, 60s — 레이트리밋(429)이면 retryDelayFor의 긴 선형 대기(위 주석).
      const runAfter = new Date(Date.now() + retryDelayFor(attempts, rateLimited));
      await db.update(ingestJobs).set({ status: "pending", error, runAfter }).where(eq(ingestJobs.id, job.id));
    }
  }
  return true;
}

/** 이 논문에 pending·running 잡이 하나도 안 남았나 — 자동 입장·러너 깨우기의 공통 조건. */
async function pipelineFinished(db: Db, paperId: string): Promise<boolean> {
  const rest = await db
    .select({ id: ingestJobs.id })
    .from(ingestJobs)
    .where(and(eq(ingestJobs.paperId, paperId), inArray(ingestJobs.status, ["pending", "running"])))
    .limit(1);
  return rest.length === 0;
}

/**
 * 자동 입장(2026-09-20 사용자 결정 §2) — 구 분류 카드가 "확인/건너뛰기"로 겸하던 지도 입장의 자리다.
 * 카드가 폐지된 뒤로 눌러 줄 사람이 없으므로 파이프라인이 끝나는 그 자리에서 대신 올린다.
 *
 * WHERE map_status='pending_entry'인 이유(순수 술어를 따로 두지 않는 이유): 'shelved'는 사람이
 * 내린 결정이고 'active'는 이미 들어온 것이다 — 읽고 판단해서 쓰면 그 사이에 사람이 내린 결정을
 * 덮을 창이 생긴다. 한 UPDATE의 WHERE가 그 창을 닫는다.
 */
async function enterMap(db: Db, paperId: string, opts: { requireReady?: boolean } = {}): Promise<void> {
  const where = opts.requireReady
    // 실패로 끝난 파이프라인(아래 catch)은 **읽을 수 있는 논문만** 들여보낸다: 본문도 서지도 못
    // 만든 failed 논문을 지도에 세우면 사람이 열 것이 없는 점이 생긴다(성공 경로는 말단까지 온
    // 시점에 이미 ready라 이 조건이 필요 없다 — 조건을 양쪽에 걸면 뜻이 흐려진다).
    ? and(eq(papers.id, paperId), eq(papers.mapStatus, "pending_entry"), eq(papers.status, "ready"))
    : and(eq(papers.id, paperId), eq(papers.mapStatus, "pending_entry"));
  await db.update(papers).set({ mapStatus: "active" }).where(where);
}

/**
 * 파이프라인 완료 알림(T9 §7.8) — 이 논문에 pending·running 잡이 하나도 없을 때만 한 번.
 * 스텝마다 보내면 논문 한 편이 여덟 번 깨우고(그때마다 선별 질의가 돈다), 아예 안 보내면 러너의
 * 30초 안전망까지 기다린다. 웹 서버는 여기서도 LLM을 부르지 않는다 — NOTIFY 한 줄이 전부다.
 *
 * 실패는 삼킨다: 깨우기는 최선 노력이고 유실은 안전망이 덮는다. 여기서 던지면 **이미 done으로
 * 닫은** 잡이 catch로 흘러 재시도·failed로 뒤집힌다(부수효과가 본 일을 무르는 최악의 모양).
 */
async function notifyPaperReady(
  db: Db, paperId: string, notify: (db: Db, payload: string) => Promise<void>,
): Promise<void> {
  try {
    await notify(db, `paper_ready:${paperId}`);
  } catch (e) {
    console.error("[queue] paper_ready NOTIFY 실패(러너의 30초 안전망이 덮는다)", e);
  }
}
