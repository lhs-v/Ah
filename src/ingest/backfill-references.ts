import { eq, and, inArray } from "drizzle-orm";
import { papers, paperReferences, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { s2References, type ReferenceItem } from "./semantic-scholar";
import { parseBibliography } from "@/citations/parse-references";

const THROTTLE_MS = 1_100; // S2 1 rps 준수 (키 보유 기준)

/** 기존 논문의 참고문헌 일회성 백필 (그래프 2.0 §3.1). 부팅 시 fire-and-forget으로 호출.
 * 잡 큐를 쓰지 않는 이유(07 당시): references→graph→wiki 체인이 전 논문 위키를 LLM으로
 * 재생성했다(수 시간 낭비 + 덮어쓰기). wiki 스텝은 08-22 제거(S-Task B2)됐지만 "수집만 한다"는
 * 결정은 유지 — 지금도 체인을 타면 전 논문 semantic 엣지 재계산이 무익하게 돈다.
 * (07-18 단일 원천화: 새 참조의 지도 반영은 rebuild 잡 buildCitationsForCorpus 몫 — 엣지 재계산 제거.)
 * idempotent: 이미 references가 있거나 관련 잡이 걸린(또는 마친) 논문은 스킵. 개별 실패는 로그 후 계속.
 * references 단계를 **마친**(done) 논문도 스킵한다(2026-11-25 S2 429): 그 단계가 이 함수와 같은 규약(S2 1건 이상 → 교체, 0건 → PDF 서지)을
 * 이미 적용했고, 그 뒤 S2를 다시 묻는 것은 s2 잡 재수확의 몫이다(S2분 행이 없으면 회차마다 참고문헌을 다시 묻는다 — harvestPaper). 전엔 S2가
 * 참고문헌을 주지 않는 논문(출판사가 막은 학회·저널 논문 — 11-25 서지만 있는 논문 136편)이 웹 서버를 띄울 때마다 대상에 남아 144편을 S2에
 * 다시 물었다(11-25 하루 배포 7번 — 웹 쪽 429 154건). 남는 대상 = references 단계를 거치지 않았거나 그 단계가 실패한 논문.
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
        .where(and(eq(ingestJobs.step, "references"), inArray(ingestJobs.status, ["pending", "running", "done"])))
    ).map((r) => r.id),
  );
  const all = await db.select({ id: papers.id, s2Id: papers.s2Id, fullText: papers.fullText }).from(papers);
  const targets = all.filter((p) => p.s2Id && !haveRefs.has(p.id) && !haveJobs.has(p.id));

  // steps.ts references 스텝과 동일 규약(Task 3): S2 1건 이상이면 전량 교체(source:"s2"), S2 0건이면
  // PDF 서지 파싱(parseBibliography, Task 2 재사용) 폴백으로 source:"pdf" 채움. 폴백분마저 없으면
  // no-op(기존 행 보존) — 그래도 예외 없이 처리됐으므로 done엔 집계한다(기존 반환 계약 유지).
  let s2Done = 0;
  let pdfDone = 0;
  let emptyDone = 0;
  for (const t of targets) {
    try {
      const items = await fetchRefs(t.s2Id!);
      // 물은 시각 — 0건이어도(재수확의 30일 간격 기준 — harvest.ts referencesWanted).
      await db.update(papers).set({ s2ReferencesAskedAt: new Date() }).where(eq(papers.id, t.id));
      if (items.length > 0) {
        await db.delete(paperReferences).where(eq(paperReferences.paperId, t.id));
        await db.insert(paperReferences).values(items.map((i) => ({ ...i, paperId: t.id, source: "s2" as const })));
        s2Done++;
      } else {
        const parsed = parseBibliography(t.fullText ?? "");
        if (parsed.length > 0) {
          await db.delete(paperReferences).where(eq(paperReferences.paperId, t.id));
          await db.insert(paperReferences).values(parsed.map((i) => ({ ...i, paperId: t.id, source: "pdf" as const })));
          pdfDone++;
        } else {
          emptyDone++;
        }
      }
    } catch (e) {
      console.error(`[backfill-references] ${t.id} 실패:`, e instanceof Error ? e.message : e);
    }
    if (fetchRefs === s2References) await new Promise((r) => setTimeout(r, THROTTLE_MS));
  }
  const done = s2Done + pdfDone + emptyDone;
  if (done > 0) {
    // S-Task B4: "엣지 재계산 완료" 문구 제거 — 그 재계산은 07-18 단일 원천화로 없어졌는데(위 머리주석)
    // 로그만 남아 거짓을 찍고 있었다. 이 함수는 수집만 한다.
    console.log(
      `[backfill-references] s2 ${s2Done}편·pdf ${pdfDone}편(참고문헌 미발견 ${emptyDone}편) 처리 완료`,
    );
  }
  return done;
}
