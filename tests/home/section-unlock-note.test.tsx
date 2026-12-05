/**
 * 잠금 해제 확인창의 뒷말(section-editor.tsx unlock — 2026-12-06 멈춤 뒤 바로잡음).
 * 옛 한 문장 "해제하면 새 논문이 붙거나 프롬프트가 개정될 때 LLM이 이 절을 다시 다듬을 수 있습니다"는 개념·분야·벤치마크(주기 보강)에만 맞다 —
 * 저자·기관은 소개만 프로필 갱신을 요청할 때 다시 쓰고, 그 밖의 절('내 서재에서' 포함 — 호출 종류 설계 §4)은 프롬프트가 묻지 않아
 * 어떤 일로도 다시 쓰이지 않는다. 확인창은 눌러야 떠서 렌더로 못 본다 — 말을 만드는 함수(unlockNoteOf)와, 서버 컴포넌트가 에디터에 싣는 값을 본다.
 * 말은 서버 표(PROMPT_SECTION_KEYS · ENRICH_SCHEDULE)에서 가른다 — 표를 고치면 말이 따라오고, 사람이 손으로 맞출 문구가 없다.
 */
import { describe, it, expect } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { EntitySectionsView, unlockNoteOf } from "@/app/entity-sections-view";
import { SectionEditor } from "@/app/section-editor";
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import { ENTITY_KINDS, PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { SECTION_KEYS } from "@/db/schema";

/** 옛 문장 그대로 — 개념·분야·벤치마크는 바뀌지 않는다. */
const NOTE_CONCEPT = "해제하면 새 논문이 붙거나 프롬프트가 개정될 때 LLM이 이 절을 다시 다듬을 수 있습니다.";
/** 저자·기관 소개 — 프로필 갱신을 요청할 때만(화면 말: 사람·기관 화면에 LLM을 쓰지 않는다 — 기관 스펙 §17.1 규칙 3). */
const NOTE_REQUEST = "해제하면 프로필 갱신을 요청할 때 이 절도 다시 쓰일 수 있습니다.";
/** 저자·기관의 그 밖의 절 — 쓰지 않는다. */
const NOTE_NONE = "이 절은 자동으로 쓰이지 않아 해제해도 글은 그대로입니다.";

const PROFILE_KINDS: EntityKind[] = ["author", "institution"];
const CONCEPT_KINDS: EntityKind[] = ["method", "task", "benchmark"];

describe("unlockNoteOf — 확인창 뒷말", () => {
  it("개념·분야·벤치마크는 옛 문장 그대로 — 어느 절이든 새 논문·프롬프트 개정이 다시 다듬는다", () => {
    for (const kind of CONCEPT_KINDS) for (const key of SECTION_KEYS) expect(unlockNoteOf(kind, key), `${kind}/${key}`).toBe(NOTE_CONCEPT);
  });

  it("저자·기관 소개는 프로필 갱신을 요청할 때만 — 새 논문·프롬프트 개정으로 다시 쓰인다는 말이 없다", () => {
    for (const kind of PROFILE_KINDS) {
      const note = unlockNoteOf(kind, "definition");
      expect(note, kind).toBe(NOTE_REQUEST);
      for (const gone of ["새 논문이 붙거나", "프롬프트가 개정", "LLM"]) expect(note, `${kind} ${gone}`).not.toContain(gone);
    }
  });

  it("저자·기관의 그 밖의 절('내 서재에서' 포함)은 자동으로 쓰이지 않는다 — 해제해도 글은 그대로", () => {
    for (const kind of PROFILE_KINDS) {
      for (const key of ["usage", "history", "related"] as const) {
        const note = unlockNoteOf(kind, key);
        expect(note, `${kind}/${key}`).toBe(NOTE_NONE);
        expect(note, `${kind}/${key} 거짓 약속`).not.toMatch(/다시 (다듬을|쓰일) 수 있습니다/);
      }
    }
  });

  it("말은 서버 표에서 가른다 — 프롬프트가 묻는 절이면 다시 쓰일 수 있다고, 묻지 않는 절이면 안 쓰인다고(kind × 절 전수)", () => {
    for (const kind of ENTITY_KINDS) {
      for (const key of SECTION_KEYS) {
        const asked = PROMPT_SECTION_KEYS[kind].includes(key);
        const claimsRewrite = /다시 (다듬을|쓰일) 수 있습니다/.test(unlockNoteOf(kind, key));
        expect({ kind, key, claimsRewrite }).toEqual({ kind, key, claimsRewrite: asked });
      }
    }
  });
});

// ── 서버 컴포넌트가 에디터에 싣는 값 ───────────────────────────────────────────────────────────────────────
type EditorProps = { kind: EntityKind; sectionKey: SectionKey; unlockNote: string };
/** 트리 안의 SectionEditor 요소들(위에서 아래로). EntitySectionsView는 훅 없는 순수 함수 컴포넌트라 바로 불러 요소 트리를 받는다. */
function editorsOf(node: ReactNode, found: ReactElement<EditorProps>[] = []): ReactElement<EditorProps>[] {
  if (Array.isArray(node)) { for (const n of node) editorsOf(n, found); return found; }
  if (!isValidElement(node)) return found;
  if (node.type === SectionEditor) found.push(node as ReactElement<EditorProps>);
  return editorsOf((node.props as { children?: ReactNode }).children, found);
}

const at = new Date("2026-12-06T00:00:00Z");
const view = { provenance: {}, updateCandidates: {}, history: [] };
const locked = (text: string, actor: "user" | "llm") => ({ text, actor, lockedAt: at, updatedAt: at });

describe("EntitySectionsView — 에디터가 받는 unlockNote", () => {
  it("저자 페이지: 소개 에디터는 갱신 요청 말, 관리 안에 남은 '내 서재에서' 에디터는 안 쓰인다는 말", () => {
    const editors = editorsOf(EntitySectionsView({
      kind: "author", id: "00000000-0000-4000-8000-000000000001", slug: "probe", descriptionSource: "curated", cwcDescription: null,
      sections: { definition: locked("소개 본문", "user"), usage: locked("저장된 글", "llm") }, view,
    }));
    expect(editors.map((e) => [e.props.sectionKey, e.props.unlockNote])).toEqual([["definition", NOTE_REQUEST], ["usage", NOTE_NONE]]);
  });

  it("기관 페이지도 같다", () => {
    const editors = editorsOf(EntitySectionsView({
      kind: "institution", id: "00000000-0000-4000-8000-000000000002", slug: "probe", descriptionSource: "curated", cwcDescription: null,
      sections: { definition: locked("소개 본문", "user"), usage: locked("저장된 글", "llm") }, view,
    }));
    expect(editors.map((e) => [e.props.sectionKey, e.props.unlockNote])).toEqual([["definition", NOTE_REQUEST], ["usage", NOTE_NONE]]);
  });

  it("개념 페이지는 옛 문장 그대로 — 소개(정의)도 쓰임 절도", () => {
    const editors = editorsOf(EntitySectionsView({
      kind: "method", id: "00000000-0000-4000-8000-000000000003", slug: "probe", descriptionSource: "curated", cwcDescription: null,
      sections: { definition: locked("정의 본문", "user"), usage: locked("쓰임 본문", "llm") }, view,
    }));
    expect(editors.map((e) => [e.props.sectionKey, e.props.unlockNote])).toEqual([["definition", NOTE_CONCEPT], ["usage", NOTE_CONCEPT]]);
  });
});
