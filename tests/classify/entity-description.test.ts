import { describe, it, expect } from "vitest";
import { entityDescription, descriptionSourceLabel, loadEntitySections } from "@/classify/entity-description";
import { entitySections } from "@/db/schema";
import { createTestDb } from "../helpers/db";

/**
 * 개념·task 설명의 두 층(CWC 원천 `description` ↔ 우리 층 `curated`)을
 * 소비처가 직접 읽지 않고 이 함수 하나로만 읽는다는 계약.
 * 재수확은 `description`만 덮으므로, 우리 층이 있으면 언제나 그쪽이 이긴다.
 * 우리 층의 출처는 컬럼이 아니라 절(`entity_sections`)이다 — 키 이름 `curated`가 그것을 드러낸다.
 */
describe("entityDescription — 우리 층 우선·CWC 폴백·출처 표기", () => {
  it("우리 층이 있으면 그것을 쓰고 출처를 curated로 알린다", () => {
    expect(entityDescription({ description: "CWC 원문", curated: "우리가 정리한 설명" }))
      .toEqual({ text: "우리가 정리한 설명", source: "curated" });
  });

  it("우리 층이 없으면 CWC 원천으로 폴백하고 출처를 cwc로 알린다", () => {
    expect(entityDescription({ description: "CWC 원문", curated: null }))
      .toEqual({ text: "CWC 원문", source: "cwc" });
  });

  it("둘 다 없으면 text=null·source=null", () => {
    expect(entityDescription({ description: null, curated: null }))
      .toEqual({ text: null, source: null });
  });

  it("빈 문자열·공백만 있는 값은 내용으로 취급하지 않는다", () => {
    // 우리 층이 빈 값이면 있는 것으로 치지 않고 CWC로 내려간다
    expect(entityDescription({ description: "CWC 원문", curated: "" }))
      .toEqual({ text: "CWC 원문", source: "cwc" });
    expect(entityDescription({ description: "CWC 원문", curated: "   \n " }))
      .toEqual({ text: "CWC 원문", source: "cwc" });
    // CWC도 빈 값이면 아무 층도 없는 것
    expect(entityDescription({ description: "", curated: null }))
      .toEqual({ text: null, source: null });
    expect(entityDescription({ description: "  ", curated: "  " }))
      .toEqual({ text: null, source: null });
  });

  it("원문을 잘라내거나 다듬지 않는다(마크다운 원형 보존)", () => {
    const md = "  # 제목\n\n본문 $x^2$  \n";
    expect(entityDescription({ description: md, curated: null }).text).toBe(md);
  });

  it("화면 출처 배지 문구를 단일 원천에서 준다", () => {
    expect(descriptionSourceLabel("curated")).toBe("정리됨");
    expect(descriptionSourceLabel("cwc")).toBe("CWC 원문");
    expect(descriptionSourceLabel(null)).toBeNull();
  });
});

/**
 * 절 로더 — 소비처가 `entity_sections`를 직접 조회하지 않게 하는 단일 진입점.
 * id 배열을 받는 이유는 목록 소비처가 엔티티마다 한 번씩 조회(N+1)하지 않게 하기 위함이다.
 */
describe("loadEntitySections — 엔티티 id 배열 → 절 맵", () => {
  it("엔티티별·절별로 묶어 돌려준다", async () => {
    const db = await createTestDb();
    const a = crypto.randomUUID(), b = crypto.randomUUID();
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: a, sectionKey: "definition", text: "A정의", actor: "llm" },
      { entityKind: "method", entityId: a, sectionKey: "usage", text: "A쓰임", actor: "llm" },
      { entityKind: "method", entityId: b, sectionKey: "definition", text: "B정의", actor: "user" },
    ]);
    const map = await loadEntitySections(db, "method", [a, b]);
    expect(map.get(a)?.definition?.text).toBe("A정의");
    expect(map.get(a)?.usage?.text).toBe("A쓰임");
    expect(map.get(b)?.definition?.actor).toBe("user");
    expect(map.get(b)?.usage).toBeUndefined();
  });

  // 다형 설계라 같은 uuid가 method·task 양쪽에 존재할 수 있고 FK가 막아주지 않는다.
  // 로더가 kind를 안 걸면 조용히 섞인다 — 참조 무결성이 애플리케이션 층에만 있는 대가다.
  it("kind가 다르면 섞이지 않는다", async () => {
    const db = await createTestDb();
    const id = crypto.randomUUID();
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: id, sectionKey: "definition", text: "개념", actor: "llm" },
      { entityKind: "task", entityId: id, sectionKey: "definition", text: "분야", actor: "llm" },
    ]);
    expect((await loadEntitySections(db, "task", [id])).get(id)?.definition?.text).toBe("분야");
  });

  it("빈 id 목록이면 조회 없이 빈 맵", async () => {
    const db = await createTestDb();
    await db.insert(entitySections).values({
      entityKind: "method", entityId: crypto.randomUUID(), sectionKey: "definition", text: "x", actor: "llm",
    });
    expect((await loadEntitySections(db, "method", [])).size).toBe(0);
  });
});
