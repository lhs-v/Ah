import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { ingestNote } from "@/notes/ingest-note";
import { loadSuggestInput } from "@/notes/suggest-input";
import { buildSectionsDigest } from "@/notes/prompts";
import { parseNoteOutput } from "@/notes/types";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

const RAW_A = JSON.stringify({
  summary: { md: "요약 리드", anchors: [{ quote: "scaling laws" }] },
  sections: {
    background: { md: "배경 본문 ".repeat(40), anchors: [{ quote: "scaling laws" }], status: "ok" },
    prior_limits: { md: "한계 없음", anchors: [], status: "na" }, // digest에서 제외돼야
    problems: { md: "핵심 문제 본문", anchors: [], status: "insufficient" },
  },
  signals: { concepts: ["scaling law"], methods: ["transformer"], problems: ["long context"] },
});

describe("loadSuggestInput", () => {
  // 🔴 이 테스트가 "--stage suggest가 저장된 노트에서 재구성한 입력 == 러너가 Pass A 직후 만드는 입력"을 못박는다.
  //    양쪽이 같은 buildSectionsDigest를 쓰되, 저장 왕복(jsonb)이 md/status를 건드리지 않음을 실제로 확인한다.
  it("저장된 노트에서 재구성한 digest·signals가 Pass A 직후 산출과 동일하다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });

    const fromRun = parseNoteOutput(RAW_A); // 러너가 `both` 모드에서 Pass B에 넘기는 것과 같은 경로
    const loaded = await loadSuggestInput(db, p.id);

    expect(loaded).not.toBeNull();
    expect(loaded!.sectionsDigest).toBe(buildSectionsDigest(fromRun.sections));
    expect(loaded!.signals).toEqual(fromRun.signals);
  });

  it("digest에 na 섹션은 없고 200자 컷이 적용된다(형식 회귀)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const loaded = await loadSuggestInput(db, p.id);
    expect(loaded!.sectionsDigest).toBe(
      `## 연구 배경·동기\n${"배경 본문 ".repeat(40).slice(0, 200)}\n## 핵심 문제\n핵심 문제 본문`,
    );
    expect(loaded!.sectionsDigest).not.toContain("기존 접근법 한계"); // na 제외
    expect(loaded!.sectionsDigest).not.toContain("_summary"); // 리드 요약은 섹션 순회 대상 아님
  });

  it("노트가 없으면 null(러너가 건너뛴다 — Pass A 없이 B만 돌릴 수는 없다)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    expect(await loadSuggestInput(db, p.id)).toBeNull();
  });
});
