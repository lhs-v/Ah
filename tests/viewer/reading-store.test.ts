import { describe, it, expect, beforeEach } from "vitest";
import { saveProgress, loadProgress, latestReading, readingKey } from "@/viewer/reading-store";

// vitest 환경은 node라 localStorage가 없다 — 모듈은 주입 가능한 storage 인자를 받는다.
// 테스트는 Storage 인터페이스를 최소 구현한 인메모리 맵을 주입한다(브라우저 localStorage 대역).
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe("reading-store", () => {
  let store: Storage;
  beforeEach(() => {
    store = memStorage();
  });

  it("readingKey는 paperId를 read: 접두 키로 만든다", () => {
    expect(readingKey("abc")).toBe("read:abc");
  });

  it("저장한 진행을 그대로 읽어온다 (왕복)", () => {
    saveProgress("p1", { ratio: 0.42, page: 3 }, store);
    expect(loadProgress("p1", store)).toEqual({ ratio: 0.42, page: 3 });
  });

  it("저장이 없으면 loadProgress는 null", () => {
    expect(loadProgress("missing", store)).toBeNull();
  });

  it("손상된 JSON이면 loadProgress는 null (throw 금지)", () => {
    store.setItem(readingKey("bad"), "{not json");
    expect(loadProgress("bad", store)).toBeNull();
  });

  it("ratio/page 필드가 없는 값은 loadProgress가 null", () => {
    store.setItem(readingKey("shape"), JSON.stringify({ foo: 1 }));
    expect(loadProgress("shape", store)).toBeNull();
  });

  it("latestReading은 가장 최근(at 최대) 저장 1건을 반환한다", () => {
    // 저장 시각을 결정적으로 만들기 위해 at을 명시 주입(saveProgress의 3번째 필드).
    saveProgress("old", { ratio: 0.1, page: 1 }, store, 1000);
    saveProgress("new", { ratio: 0.9, page: 9 }, store, 5000);
    saveProgress("mid", { ratio: 0.5, page: 5 }, store, 3000);
    const latest = latestReading(store);
    expect(latest).not.toBeNull();
    expect(latest!.paperId).toBe("new");
    expect(latest!.ratio).toBe(0.9);
    expect(latest!.at).toBe(5000);
  });

  it("저장이 하나도 없으면 latestReading은 null", () => {
    expect(latestReading(store)).toBeNull();
  });

  it("latestReading은 read: 접두가 아닌 키를 무시한다", () => {
    store.setItem("other:x", JSON.stringify({ ratio: 1, page: 1, at: 9999 }));
    saveProgress("real", { ratio: 0.3, page: 2 }, store, 100);
    const latest = latestReading(store);
    expect(latest!.paperId).toBe("real");
  });
});
