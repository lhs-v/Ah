import { eq, and, inArray } from "drizzle-orm";
import { papers, paperReferences, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { s2References, type ReferenceItem } from "./semantic-scholar";
import { rebuildEdgesForPaper } from "@/graph/edges";

const THROTTLE_MS = 1_100; // S2 1 rps 준수 (키 보유 기준)

/** 기존 논문의 참고문헌 일회성 백필 (그래프 2.0 §3.1). 부팅 시 fire-and-forget으로 호출.
 * 잡 큐를 쓰지 않는 이유: references→graph→wiki 체인을 타면 전 논문 위키가 LLM으로
 * 재생성된다(수 시간 낭비 + 덮어쓰기). 여기선 수집+엣지 재계산만 하고 위키는 건드리지 않는다.
 * idempotent: 이미 references가 있거나 관련 잡이 걸린 논문은 스킵. 개별 실패는 로그 후 계속.
 * 워커와 동시 rebuild가 겹쳐 Postgres 데드락이 나면 한쪽 tx만 중단 — 데이터 손상은 없고
 * 그 논문의 엣지만 다음 재계산 트리거까지 낡은 상태로 남는다(1.1s/2s 타이밍상 창은 극히 좁음). */
export async function backfillMissingReferences(
  db: Db,
  fetchRefs: (s2Id: string) => Promise<ReferenceItem[]> = s2References,
): Promise<number> {
  // 스킵 대상 id들을 먼저 뽑는다 (drizzle notInArray는 빈 배열에서 throw — 조건 생략으로 처리)
  const haveRefs = new Set((await db.select({ id: paperReferences.paperId }).from(paperReferences)).map((r) => r.id));
  const haveJobs = new Set(
    (
      await db
        .select({ id: ingestJobs.paperId })
        .from(ingestJobs)
        .where(and(eq(ingestJobs.step, "references"), inArray(ingestJobs.status, ["pending", "running"])))
    ).map((r) => r.id),
  );
  const all = await db.select({ id: papers.id, s2Id: papers.s2Id }).from(papers);
  const targets = all.filter((p) => p.s2Id && !haveRefs.has(p.id) && !haveJobs.has(p.id));

  let done = 0;
  for (const t of targets) {
    try {
      const items = await fetchRefs(t.s2Id!);
      await db.delete(paperReferences).where(eq(paperReferences.paperId, t.id));
      if (items.length > 0) {
        await db.insert(paperReferences).values(items.map((i) => ({ ...i, paperId: t.id })));
      }
      await rebuildEdgesForPaper(db, t.id);
      done++;
    } catch (e) {
      console.error(`[backfill-references] ${t.id} 실패:`, e instanceof Error ? e.message : e);
    }
    if (fetchRefs === s2References) await new Promise((r) => setTimeout(r, THROTTLE_MS));
  }
  if (done > 0) console.log(`[backfill-references] ${done}편 수집·엣지 재계산 완료`);
  return done;
}
