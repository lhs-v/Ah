/**
 * 브라우저 저장소(localStorage) 한 칸의 켜짐/꺼짐 — 렌더 중에 저장소를 읽지 않는다(2026-11-18 실측: 원문 접힘 · PDF 다크 · 근거 밑줄을 useState
 * 초기화자에서 읽어, 저장소에 값이 있는 사용자는 논문 페이지마다 수화가 어긋났다 — "Hydration failed … regenerated on the client" · "attributes … won't be
 * patched up"). useSyncExternalStore: 서버 그림과 수화 첫 그림은 serverValue(같은 HTML), 수화 뒤에 저장소 값으로 다시 그린다. 다른 창이 바꾸면(storage
 * 사건) 따라간다. 저장소가 막힌 창(프라이빗 모드 등)에서는 바꾼 값을 이 창의 메모리에 들어 세션 동안 유지한다(옛 동작과 같다).
 * 클라 컴포넌트만 부른다(reader-shell.tsx · collapsible-viewer.tsx).
 */
import { useCallback, useSyncExternalStore } from "react";

/** 이 창에서 바꾼 값 — 저장소 쓰기가 막혀도 남는다. 다른 창의 바꿈(storage 사건)이 오면 그 키는 지운다(저장소를 따른다). */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function readRaw(key: string): string | null {
  if (memory.has(key)) return memory.get(key)!;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key == null) memory.clear();
    else memory.delete(e.key);
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** 클라 스냅숏(수화 뒤 · 클라 이동) — 이 창에서 바꾼 값, 없으면 저장소. */
export const readStoredFlag = (key: string, isOn: (raw: string | null) => boolean): boolean => isOn(readRaw(key));

/** 쓰기 — "1"|"0"을 적고(막히면 이 창 메모리에만) 구독자에게 알린다. */
export function writeStoredFlag(key: string, next: boolean): void {
  const raw = next ? "1" : "0";
  memory.set(key, raw);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // 프라이빗 모드 등 — 세션 안에서만(memory)
  }
  listeners.forEach((l) => l());
}

/** [값, 쓰기] — isOn = 저장소 글자(없으면 null) → 켜짐 · serverValue = 서버 그림의 값(수화 첫 그림도 이 값). */
export function useStoredFlag(key: string, isOn: (raw: string | null) => boolean, serverValue: boolean): [boolean, (next: boolean) => void] {
  const value = useSyncExternalStore(subscribe, () => readStoredFlag(key, isOn), () => serverValue);
  const write = useCallback((next: boolean) => writeStoredFlag(key, next), [key]);
  return [value, write];
}
