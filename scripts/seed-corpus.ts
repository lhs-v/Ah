/**
 * 기본 코퍼스(src/corpus/entries.ts)를 지금 넣는다(2026-12-02) — `npm run corpus:seed`.
 * 웹 부팅은 서재가 비었을 때 한 번만 넣는다(seedCorpusOnBoot). 설치 때 빈 서재로 시작했다가(SEED_CORPUS=off) 나중에 시드를 원할 때나,
 * 지운 시드 논문을 되살릴 때 쓴다. arXiv ID로 멱등(seedCorpus) — 이미 있는 논문은 새로 만들지 않는다(코퍼스 메타가 비었으면 채운다).
 * 넣은 논문은 웹 서버의 인입 워커가 PDF부터 처리한다(웹이 떠 있어야 한다).
 */
import { db } from "@/db/client";
import { seedCorpus } from "@/corpus/seed";
import { CORPUS } from "@/corpus/entries";

await seedCorpus(db);
console.log(`기본 코퍼스 ${CORPUS.length}편을 넣었다 — 이미 있던 논문은 그대로 두었다. 웹 서버가 떠 있으면 인입 워커가 PDF부터 받는다.`);
process.exit(0);
