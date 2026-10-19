import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { CORPUS } from "./entries";
import { createExternalPaper } from "./external-paper";

/** 코퍼스를 external 논문으로 시드하고 fetch_pdf로 실물화한다 (스펙 §3.4).
 * arxivId로 idempotent — 행 생성·잡 큐잉은 createExternalPaper 한 벌(업로드 독의 arXiv 경로와 공용,
 * Home 비율 설계 §3.2). 여기 남는 것은 **코퍼스만의 관심사**인 선정 메타 백필뿐이다.
 * 스텁 위키 페이지는 만들지 않는다(07-13 위키 동결 — wiki 스텝 자체도 08-22 S-Task B2로 제거됐다). */
export async function seedCorpus(db: Db): Promise<void> {
  for (const c of CORPUS) {
    // arxivId 유니크는 DB 제약이 아니라 entries 무결성 테스트가 보증 — 중복 행이 생기면 조회는 임의 선택이다.
    const { row } = await createExternalPaper(db, {
      arxivId: c.arxivId,
      title: c.title,
      publicationDate: c.publicationDate,
      venue: c.venue,
      entry: { via: "seed", by: "job" }, // 부팅 시드(instrumentation) — 사람이 고른 순간이 아니다
    });
    // 선정 메타 백필: 새 행(전부 null)과 재수록(구 이정표 실물화분) 양쪽에 같은 규칙을 건다.
    // corpusAxis null = 미백필 센티널. 한 번 채워진 뒤 entries.ts를 수정해도 재동기화하지 않는다
    // (선정 근거는 시드 시점 고정). 상태·본문은 건드리지 않는다.
    if (row.corpusAxis === null) {
      await db
        .update(papers)
        .set({ fields: c.fields, corpusAxis: c.axis, corpusReason: c.reason, org: c.org ?? null })
        .where(eq(papers.id, row.id));
    }
  }
}
