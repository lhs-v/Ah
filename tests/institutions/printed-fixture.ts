// tests/institutions/printed-fixture.ts
// 첫 쪽 소속 읽기 원본(papers.printed_affiliations — 기관 스펙 §15) 시드 한 벌. 재구축·씨앗·인박스 카드·기관 검증 프롬프트 테스트가
// 같이 쓴다(바이라인 = 저자 위치 없는 논문 당시 기관 — printed-shape bylineNames). fixture.ts의 seedPaper로 만든 논문에 UPDATE 1문장.
import { eq } from "drizzle-orm";
import { papers, type PrintedInstitution, type PrintedKind } from "@/db/schema";
import type { TestDb } from "../helpers/db";

/** 첫 쪽 기관 한 줄 — 위치를 비우면 바이라인(팀 바이라인·목록 밖 저자의 소속). printed는 name 그대로, unit 없음. */
export const printed = (name: string, authorPositions: number[] = [], kind: PrintedKind = "affiliation"): PrintedInstitution =>
  ({ name, unit: null, printed: name, kind, authorPositions });

/** 읽은 결과(status read · source llm)로 그 논문의 printed_affiliations를 덮는다. */
export async function seedPrintedRead(db: TestDb, paperId: string, institutions: PrintedInstitution[]): Promise<void> {
  await db.update(papers).set({
    printedAffiliations: {
      v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null,
      hasInfo: institutions.length > 0, authorListMatches: true, unassigned: [], institutions,
    },
  }).where(eq(papers.id, paperId));
}

/** 실패 기록 — 이름이 들어 있어도 재구축·씨앗·집계가 읽지 않아야 하는 값(readOf가 null). */
export async function seedPrintedFailed(db: TestDb, paperId: string): Promise<void> {
  await db.update(papers).set({
    printedAffiliations: { v: 1, status: "failed", attempts: 1, at: "2026-11-15T00:00:00.000Z", error: "parse" },
  }).where(eq(papers.id, paperId));
}
