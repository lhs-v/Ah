// 읽기 위치 스토어 — 단일 사용자 로컬 저장(localStorage 단독, 서버 저장은 YAGNI).
// SSR 안전: 서버(typeof window === "undefined")에선 localStorage가 없으므로 모든 읽기는 null,
// 쓰기는 무동작. 소비자(홈 "이어 읽기" 뱃지·리더 진행 저장)는 클라이언트에서만 의미가 있다.
//
// 주입 설계: vitest 환경은 node라 전역 localStorage가 없다. 기본값으로 브라우저 localStorage를
// 늦게(호출 시점) 조회하되, 테스트·비브라우저는 Storage 대역을 3번째 인자로 주입한다.
// 이 지연 조회가 SSR 가드와 테스트 주입을 동시에 만족시킨다(모듈 로드 시점에 window를 만지지 않음).

export type Progress = { ratio: number; page: number };
export type Reading = { paperId: string; ratio: number; at: number };

const PREFIX = "read:";

/** paperId → localStorage 키 (`read:{paperId}`). */
export function readingKey(paperId: string): string {
  return PREFIX + paperId;
}

/** 브라우저 localStorage를 지연 조회. 서버·비브라우저는 null(무동작). */
function defaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // localStorage 접근이 막힌 환경(프라이버시 모드 등) 방어
    return null;
  }
}

/** 읽기 위치 저장. at 미지정 시 Date.now()를 기록해 latestReading의 최근성 판정에 쓴다. */
export function saveProgress(
  paperId: string,
  progress: Progress,
  storage: Storage | null = defaultStorage(),
  at: number = Date.now(),
): void {
  if (!storage) return;
  const payload: Reading = { paperId, ratio: progress.ratio, at };
  // page는 복원용, ratio·at은 목록/최근성용 — 한 레코드에 함께 저장.
  const record = { ...payload, page: progress.page };
  try {
    storage.setItem(readingKey(paperId), JSON.stringify(record));
  } catch {
    // 용량 초과(QuotaExceeded) 등은 무시 — 진행 저장은 부가 기능이라 실패해도 앱은 계속.
  }
}

/** 저장된 읽기 위치. 부재·손상 JSON·형식 불일치는 모두 null(throw 금지). */
export function loadProgress(
  paperId: string,
  storage: Storage | null = defaultStorage(),
): Progress | null {
  if (!storage) return null;
  const raw = storage.getItem(readingKey(paperId));
  if (raw == null) return null;
  const parsed = safeParse(raw);
  if (!parsed) return null;
  return { ratio: parsed.ratio, page: parsed.page };
}

/** 전 read: 키를 스캔해 at이 가장 큰(최근) 1건. 없으면 null. */
export function latestReading(storage: Storage | null = defaultStorage()): Reading | null {
  if (!storage) return null;
  let best: Reading | null = null;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key == null || !key.startsWith(PREFIX)) continue;
    const raw = storage.getItem(key);
    if (raw == null) continue;
    const parsed = safeParse(raw);
    if (!parsed) continue;
    const paperId = key.slice(PREFIX.length);
    if (best == null || parsed.at > best.at) {
      best = { paperId, ratio: parsed.ratio, at: parsed.at };
    }
  }
  return best;
}

type Stored = { ratio: number; page: number; at: number };

/** JSON 파싱 + 필수 숫자 필드 검증. 실패 시 null. at은 구 레코드 호환으로 없으면 0. */
function safeParse(raw: string): Stored | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof obj !== "object" || obj === null) return null;
  const o = obj as Record<string, unknown>;
  if (typeof o.ratio !== "number" || typeof o.page !== "number") return null;
  const at = typeof o.at === "number" ? o.at : 0;
  return { ratio: o.ratio, page: o.page, at };
}
