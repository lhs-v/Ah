import { and, eq, inArray } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * metadata 잡 재큐잉 — 두 얼굴을 한 함수로.
 *
 * ① 평상(override:false) = 기존 E-4 재개 경로. metadata 해소 실패(needs_review)는 firstPage에서
 *    arxivId도 못 찾고 제목 매칭도 실패한 상태다. 사용자가 arxivId를 수동 지정하면 저장 후 metadata
 *    잡을 다시 태운다(제목 재검색만 원하면 arxivId 생략). metadata 스텝은 paper.arxivId를 **마지막
 *    폴백** 힌트로 쓴다(resolve.ts arxivHint).
 *
 * ② override = 여정 §4.B "[다른 논문]". 제목 검색이 엉뚱한 논문을 붙였고 사람이 정답 arXiv ID를 준
 *    상황이라 **status가 ready여도** 되돌린다. 전달 수단은 papers의 두 칸이다(ingest_jobs에 payload
 *    칸이 없고 새 컬럼은 금지):
 *      meta_source='manual' ∧ meta_confirmed_at=null → metadata 스텝이 "힌트 먼저"로 읽는다(래치).
 *    래치는 재해소 성공 시 meta_confirmed_at이 채워지며 소진된다(steps.ts metadata).
 *    확인이 끝났던 논문이라도 확인 시각을 **지운다** — 메타가 다시 사람 손을 탔으므로 그 확인은
 *    더 이상 지금 메타에 대한 확인이 아니다.
 *
 * 중복 인큐 방지(양쪽 공통):
 *  - 이미 pending/running metadata 잡이 있으면 신규 생성하지 않는다.
 *  - failed metadata 잡이 있으면 신규 대신 그 행을 pending으로 되살린다(attempts 0·error null).
 *  - 위 어느 것도 없을 때만 새 metadata 잡을 insert(ready 논문의 done 잡이 여기 해당).
 */
export async function requeueMetadata(
  db: Db,
  paperId: string,
  arxivId: string | null,
  opts: { override: boolean },
): Promise<boolean> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) return false;

  // arxivId 지정 시 저장 + status 복원(processing). 미지정이면 arxivId 유지.
  const set: Partial<typeof papers.$inferInsert> = { status: "processing" };
  const hint = arxivId?.trim();
  if (hint) set.arxivId = hint;
  if (opts.override) {
    set.metaSource = "manual";
    set.metaConfirmedAt = null;
  }
  await db.update(papers).set(set).where(eq(papers.id, paperId));

  const metaJobs = await db
    .select()
    .from(ingestJobs)
    .where(and(eq(ingestJobs.paperId, paperId), eq(ingestJobs.step, "metadata")));

  // 이미 대기·실행 중이면 재큐잉 불필요(중복 방지).
  if (metaJobs.some((j) => j.status === "pending" || j.status === "running")) {
    return true;
  }

  // failed가 있으면 되살림(신규 생성 대신 — 중복 회피).
  const failed = metaJobs.filter((j) => j.status === "failed");
  if (failed.length > 0) {
    await db
      .update(ingestJobs)
      .set({ status: "pending", attempts: 0, error: null, runAfter: new Date() })
      .where(inArray(ingestJobs.id, failed.map((j) => j.id)));
    return true;
  }

  // 대기·실행·실패 잡이 전무하면(done만 있거나 아예 없으면) 새로 인큐.
  await db.insert(ingestJobs).values({ paperId, step: "metadata" });
  return true;
}

/** needs_review 논문 재개(E-4) — override 없는 얼굴. 시그니처·동작 불변(기존 핀 6건). */
export async function requeueNeedsReview(
  db: Db,
  paperId: string,
  arxivId?: string,
): Promise<boolean> {
  return requeueMetadata(db, paperId, arxivId ?? null, { override: false });
}
