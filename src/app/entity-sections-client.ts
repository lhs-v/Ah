/**
 * 절 편집 폼의 POST — **직렬화를 타입이 있는 자리에 가둔다**(이 리포의 클라 래퍼 관례 — entity-refresh-client.ts도 같다).
 *
 * 에디터가 `body: JSON.stringify({...손 나열...})`을 직접 쓰면 타입이 아무것도 지키지 않는다 —
 * 필드 하나가 빠져도 전 스위트가 초록인 채 검증(logic.ts)이 400을 돌려주고, 사용자는 저장이
 * 안 되는 이유를 모른다. 이 리포엔 컴포넌트 테스트 인프라가 없어(vitest environment=node)
 * **컴파일러로 막는다**: 인자 타입이 전 필드 필수라 손 나열 누락을 tsc가 거절한다.
 *
 * 반환은 throw가 아니라 `{ok:false, error}`다 — 에디터가 버튼 옆 인라인 문구로 보여줘야 하는데,
 * throw면 호출부마다 try/catch가 따라붙고 하나만 빠져도 콘솔로 사라진다.
 *
 * DB를 import하지 않는다 — 클라이언트 컴포넌트가 부르는 모듈이라 drizzle이 번들에 실리면 안 된다
 * (@/classify/entity-description은 type-only import라 런타임에 지워진다).
 */
import type { EntityKind, SectionKey } from "@/classify/entity-description";

export type SectionSavePayload = { kind: EntityKind; id: string; sectionKey: SectionKey; text: string };
export type SectionUnlockPayload = { kind: EntityKind; id: string; sectionKey: SectionKey };
export type SectionClientResult = { ok: true } | { ok: false; error: string };

const ENDPOINT = "/api/entity-sections";
const JSON_HEADERS = { "Content-Type": "application/json" };

async function post(body: Record<string, unknown>): Promise<SectionClientResult> {
  try {
    const res = await fetch(ENDPOINT, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: data.error ?? `저장 실패 (HTTP ${res.status})` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 절 저장(= 잠금, §6). action은 여기서 붙인다 — 화면은 무엇을 보낼지만 알고 어떻게 보낼지는 모른다. */
export async function saveSection(payload: SectionSavePayload): Promise<SectionClientResult> {
  return post({ action: "save", ...payload });
}

/** 잠금 해제. text를 싣지 않는다 — 해제는 본문과 무관하고, 섞으면 미저장 편집분이 함께 갈 수 있다. */
export async function unlockSection(payload: SectionUnlockPayload): Promise<SectionClientResult> {
  return post({ action: "unlock", ...payload });
}
