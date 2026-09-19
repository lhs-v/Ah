/**
 * /status 정책 폼의 POST — **직렬화를 타입이 있는 자리에 가둔다.**
 *
 * 왜 함수로 감싸는가. 폼이 `body: JSON.stringify({ ...필드 나열... })`을 직접 쓰면 타입이 아무것도
 * 지키지 않는다(`JSON.stringify`는 무엇이든 받는다) — 정책에 필드가 늘 때 입력 컨트롤만 추가하고
 * 이 목록을 빠뜨리면 **화면은 바뀌는데 저장이 조용히 무시된다.**
 *
 * 이 리포엔 컴포넌트 테스트 인프라가 없어(vitest environment=node) "화면이 올바른 본문을 보내는가"를
 * 런타임으로 잡을 수 없다. 그래서 **컴파일러로 막는다**: `savePolicy`의 인자가 전 필드 필수인 정확한
 * 타입이라 손 나열에서 하나만 빠져도 `tsc`가 거절한다. 본문 만들기는 `policySavePayload` 하나가
 * 책임지고 그 완전성은 구조 테스트가 지킨다 — 두 장치가 각각 다른 실패를 막는다(헬퍼의 누락 /
 * 헬퍼를 안 쓰는 손 나열).
 *
 * DB를 import하지 않는다 — 클라이언트 컴포넌트가 부르는 모듈이라 drizzle이 브라우저 번들에 실리면 안 된다.
 */
import type { NoteRunPolicy } from "./run-policy";

/** 저장 폼이 보내는 본문. `runNowRequested`만 빠진다("지금 실행" 버튼의 몫 — 아래 requestRunNow). */
export type PolicySavePayload = Omit<NoteRunPolicy, "runNowRequested">;

const ENDPOINT = "/api/notes/policy";
const JSON_HEADERS = { "Content-Type": "application/json" };

/** 정책 저장(부분 갱신 API지만 폼은 전 필드를 보낸다 — 화면에 보이는 값이 곧 저장될 값이다). */
export async function savePolicy(payload: PolicySavePayload): Promise<Response> {
  return fetch(ENDPOINT, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(payload) });
}

/**
 * "지금 실행" 요청. 이 한 필드만 보낸다 — 저장 본문과 섞으면 버튼이 화면의 미저장 값까지 함께
 * 반영해 버린다(API가 부분 갱신이라 안 보낸 필드는 그대로 남는 것이 여기선 옳은 동작이다).
 */
export async function requestRunNow(): Promise<Response> {
  return fetch(ENDPOINT, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ runNowRequested: true }) });
}

/**
 * GET /api/notes/policy가 돌려주는 한도 3컬럼의 **JSON 형태** — Date가 아니라 ISO 문자열이다.
 * 화면은 fetch 응답을 그대로 상태에 넣으므로 형을 정직하게 적어 둔다(Date로 적으면 `.getTime()`이
 * 런타임에만 터진다). DB 형(PolicyPause)은 policy-store 쪽에 있다.
 */
export type PolicyPauseJson = { pausedReason: string | null; pausedAt: string | null; resetAt: string | null };

/**
 * 재개(§8.4). 이 한 필드만 보낸다 — 저장 본문과 섞으면 버튼이 화면의 미저장 값까지 함께 반영한다
 * (requestRunNow와 같은 규율). 서버가 3컬럼을 내리고 러너에 NOTIFY까지 보낸다.
 */
export async function resumeRun(): Promise<Response> {
  return fetch(ENDPOINT, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ resume: true }) });
}
