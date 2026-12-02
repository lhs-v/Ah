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

/** SEED_CORPUS 값이 "끔"인가 — off·0·false·no(대소문자 무관). 비었거나 그 밖의 값이면 켬. */
function seedSwitchedOff(v: string | undefined): boolean {
  return ["off", "0", "false", "no"].includes((v ?? "").trim().toLowerCase());
}

/**
 * 웹 부팅의 코퍼스 시드(2026-12-02 사용자 "1번 2번 진행해주고 2번은 관련해서 설치할 때 물어볼 수 있게") — **서재가 비었을 때 한 번만** 넣는다.
 * 종전에는 기동마다 seedCorpus로 코퍼스를 보장해, 사용자가 지운 시드 논문이 다음 기동에 되살아났다(삭제는 흔적을 남기지 않는다 — delete-paper.ts).
 * `.env.local`의 SEED_CORPUS=off면 빈 서재여도 넣지 않는다 — 설치할 때 묻는다(docs/INSTALL.md 2.2). 나중에 넣고 싶으면
 * `npm run corpus:seed`(scripts/seed-corpus.ts — seedCorpus를 그대로 부른다, arXiv ID로 멱등). 반환 = 무엇을 했나.
 */
export async function seedCorpusOnBoot(
  db: Db, env: Record<string, string | undefined> = process.env,
): Promise<"seeded" | "off" | "not_empty"> {
  if (seedSwitchedOff(env.SEED_CORPUS)) return "off";
  const [any] = await db.select({ id: papers.id }).from(papers).limit(1);
  if (any) return "not_empty";
  await seedCorpus(db);
  return "seeded";
}
