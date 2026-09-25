// 용어 단일 원천(G-3) — 키 전수 en/ko 비어있지 않음 + 헬퍼 계약.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ACTION, TERM, t, tFull, tKo } from "@/app/terms";
import { QUEUE_DECKS } from "@/ops/queue-cycle";

describe("TERM", () => {
  it("모든 키의 en/ko가 비어 있지 않다", () => {
    for (const [key, v] of Object.entries(TERM)) {
      expect(v.en.trim().length, `${key}.en`).toBeGreaterThan(0);
      expect(v.ko.trim().length, `${key}.ko`).toBeGreaterThan(0);
    }
  });
});

describe("t / tFull", () => {
  it("t는 영어 Base, tFull은 'En(한글)' 형태", () => {
    expect(t("library")).toBe("Library");
    expect(t("gaps")).toBe("Citation Gaps");
    expect(tFull("library")).toBe("Library(서재)");
    expect(tFull("citationReview")).toBe("Citation Review(인용 확인)");
  });
});

describe("문구 통일표(감사 B5 항목 4 — A98·A99·A100·A102·A104)", () => {
  it("판정: 메뉴 '지도' · task '태스크' · 출처 확정 · 잡 관리", () => {
    expect(tFull("graph")).toBe("Graph(지도)");
    expect(tFull("fields")).toBe("Tasks(태스크)");
    expect(tKo("fields")).toBe("태스크");
    expect(tKo("venueConfirm")).toBe("출처 확정");
    expect(tFull("jobs")).toBe("Jobs(잡 관리)");
  });

  it("논문 열기 동작 문구는 한 라벨", () => {
    expect(ACTION.openPaper).toBe("논문 열기 →");
  });

  it("덱 순환 라벨은 terms에서 온다(구 하드코딩 '출처 확정'이 terms '게재처 확정'과 갈렸다)", () => {
    expect(QUEUE_DECKS.map((d) => d.label)).toEqual([tKo("citationReview"), `${tKo("inbox")} 여정`, tKo("venueConfirm")]);
  });

  it("화면 코드에 옛 문구·CLI 명령이 남지 않는다(주석 제외)", () => {
    const files = (function walk(dir: string): string[] {
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? (e.name === "api" ? [] : walk(p)) : /\.tsx$/.test(e.name) ? [p] : [];
      });
    })(path.join(process.cwd(), "src", "app"));
    const bad: string[] = [];
    for (const f of files) {
      fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*") || code.startsWith("{/*")) return;
        // "본문에서 보기"는 리더 안 하이라이트 점프(다른 동작)라 표에서 뺐다.
        if (/npm run|institutions:seed|허브 열기|논문 보기|게재처|분야색|분야 구성/.test(code)) {
          bad.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});
