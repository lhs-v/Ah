// 출처 검증 프롬프트(2026-10-04 인박스 스펙 §7 verify.venue) — 재료: 제목·저자(앞 5명 + 수)·연도·arXiv id·원문 출처 문자열·
// 기존 출처 목록(id = slug · 약칭 · 정식 이름 · 종류) · 지난 확인(재확인일 때). 출력 스키마. 화이트리스트 id 목록을 함께 돌려준다.
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, paperAuthors } from "@/db/schema";
import { buildVenuePrompt, loadVenuePromptInput } from "@/verify/venue/prompt";
import { selectVenueTargets } from "@/verify/venue/select";
import { seedVenuePaper, seedVenueRow } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

describe("buildVenuePrompt", () => {
  it("논문 재료 · 저자 앞 5명 + 외 N명 · 기존 출처 목록(slug 순) · 출력 스키마 · 화이트리스트 id", async () => {
    await seedVenueRow(db, "NeurIPS");
    await seedVenueRow(db, "ICML");
    await seedVenueRow(db, "TMLR", "journal");
    const id = await seedVenuePaper(db, { title: "Scaling Laws", venue: "Proc. ICML 2023", arxivId: "2301.00001" });
    const names = ["A", "B", "C", "D", "E", "F", "G"];
    const rows = await db.insert(authors).values(names.map((n) => ({ name: `Author ${n}`, slug: `author-${n.toLowerCase()}` }))).returning({ id: authors.id });
    await db.insert(paperAuthors).values(rows.map((r, i) => ({ paperId: id, authorId: r.id, position: i })));

    const [t] = (await selectVenueTargets(db, 1)).verify;
    const { prompt, venueIds } = await buildVenuePrompt(db, t);
    expect(venueIds).toEqual(["icml", "neurips", "tmlr"]);
    expect(prompt).toContain('- 제목: "Scaling Laws"');
    expect(prompt).toContain("- 저자: Author A, Author B, Author C, Author D, Author E 외 2명");
    expect(prompt).toContain("- 연도: 2023(arXiv 게시 기준");
    expect(prompt).toContain("- arXiv: 2301.00001");
    expect(prompt).toContain('- 원문 출처 표기(수집 채널이 준 문자열): "Proc. ICML 2023"');
    expect(prompt).toContain("# 기존 출처 목록(3곳");
    expect(prompt).toContain("- id tmlr · TMLR · TMLR full · journal");
    expect(prompt.indexOf("id icml")).toBeLessThan(prompt.indexOf("id neurips"));
    expect(prompt).toContain('"verdict": "assigned|unpublished|unsure"');
    expect(prompt).toContain("프리프린트 저장소는 출처가 아니다");
    expect(prompt).not.toContain("지난 확인");
  });

  it("출처가 없는 논문의 재확인 — 지난 답을 참고로 싣는다 · 원문 없음", async () => {
    await seedVenuePaper(db, { venue: null, checkedAt: new Date(Date.now() - 100 * 86_400_000), check: { verdict: "unpublished", reason: "프리프린트뿐" } });
    const [t] = (await selectVenueTargets(db, 1)).verify;
    const input = await loadVenuePromptInput(db, t);
    expect(input.previous).toEqual({ verdict: "unpublished", reason: "프리프린트뿐" });
    const { prompt } = await buildVenuePrompt(db, t);
    expect(prompt).toContain("- 지난 확인(90일 전 이상): 게재처 없음 — 프리프린트뿐"); // LLM이 읽는 말(화면 용어 규칙 밖)
    expect(prompt).toContain("원문 출처 표기(수집 채널이 준 문자열): 없음");
    expect(prompt).toContain("# 기존 출처 목록(0곳");
  });

  it("논문이 사라졌으면 던진다(러너 종 단위 실패 → noteAttempt)", async () => {
    await expect(loadVenuePromptInput(db, { paperId: "00000000-0000-0000-0000-000000000000", section: "unlinked", title: null, venueText: "", recheck: false }))
      .rejects.toThrow("논문 없음");
  });
});
