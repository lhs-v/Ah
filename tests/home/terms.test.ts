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

  it("스포트라이트(2026-10-02 홈 재설계) — Spotlight(서재 소식) · 판단 대기", () => {
    expect(tFull("spotlight")).toBe("Spotlight(서재 소식)");
    expect(tKo("spotlight")).toBe("서재 소식");
    expect(t("pending")).toBe("Pending");
    expect(tKo("pending")).toBe("판단 대기");
  });

  it("논문 열기 동작 문구는 한 라벨", () => {
    expect(ACTION.openPaper).toBe("논문 열기 →");
  });

  it("덱 순환 라벨은 terms에서 온다(구 하드코딩 '출처 확정'이 terms '게재처 확정'과 갈렸다)", () => {
    expect(QUEUE_DECKS.map((d) => d.label)).toEqual([tKo("citationReview"), `${tKo("inbox")} 여정`, tKo("venueConfirm")]);
  });

  it("화면 코드에 옛 문구·CLI 명령이 남지 않는다(주석 제외)", () => {
    // 화면 코드 = src/app의 .ts/.tsx(api 라우트 제외 — ⌘K 검색 별칭 "분야"·"게재처"는 의도된 옛 이름) + 잡 설명(registry-meta).
    const files = [
      ...(function walk(dir: string): string[] {
        return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
          const p = path.join(dir, e.name);
          return e.isDirectory() ? (e.name === "api" ? [] : walk(p)) : /\.tsx?$/.test(e.name) ? [p] : [];
        });
      })(path.join(process.cwd(), "src", "app")),
      path.join(process.cwd(), "src", "jobs", "registry-meta.ts"),
    ];
    // 감사 B5 리뷰: 따로 선 "분야"(→ 태스크)와 UI 문자열 속 소문자 "venue"(→ 출처)도 잡는다. 식별자(venueId·?venue=·card.venue)는
    // 한글 문자열·JSX 텍스트 밖이라 걸리지 않는다. "본문에서 보기"는 리더 안 하이라이트 점프(다른 동작)라 표에서 뺐다.
    const OLD = /npm run|institutions:seed|허브 열기|허브 ↗|논문 보기|서재에서 보기|게재처|분야|✍ 앵커/;
    const VENUE_JSX = />[^<>{}]*\bvenue\b[^<>{}]*</;
    const VENUE_STR = /(["'`])(?:(?!\1).)*[가-힣](?:(?!\1).)*\bvenue\b(?!=)(?:(?!\1).)*\1|(["'`])(?:(?!\2).)*\bvenue\b(?!=)(?:(?!\2).)*[가-힣](?:(?!\2).)*\2/;
    // 패턴 자체의 핀 — 잡아야 할 것과 흘려야 할 것.
    expect(VENUE_JSX.test("<th style={th}>venue</th>")).toBe(true);
    expect(VENUE_JSX.test('<option value="">기존 venue…</option>')).toBe(true);
    expect(VENUE_STR.test('title="이 논문의 venue를 연결"')).toBe(true);
    expect(VENUE_STR.test('href={`/library?venue=${slug}`} title="서재"')).toBe(false);
    expect(VENUE_JSX.test("{card.venue}")).toBe(false);
    const bad: string[] = [];
    for (const f of files) {
      // 블록 주석(여러 줄 JSX 주석 포함)은 줄 수를 지키며 공백으로 지운다 — 줄 번호가 그대로 남는다.
      const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
      src.split("\n").forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith("//")) return;
        const stripped = code.replace(/\s\/\/\s.*$/, "");
        if (OLD.test(stripped) || VENUE_JSX.test(stripped) || VENUE_STR.test(stripped)) {
          bad.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});
