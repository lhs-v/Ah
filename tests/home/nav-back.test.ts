// ?from= 반응형 백링크 규약(G-2a W2-1) — 순수 함수 검증.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { backLabel, backLinkRedundant, backTarget, isInternalFrom, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";

describe("isInternalFrom", () => {
  it("허용 목록의 내부 경로만 인정한다", () => {
    expect(isInternalFrom("/library")).toBe(true);
    expect(isInternalFrom("/library?venue=neurips&sort=year")).toBe(true);
    expect(isInternalFrom("/papers/abc-123")).toBe(true);
    // 벤치마크 플랜 Task 6: /benchmarks가 허용 목록에 없으면 벤치마크 상세발 링크의 ?from이
    // withFrom에서 조용히 탈락해 논문 허브 백링크가 복귀를 잃는다(개념 페이지 동형 계약).
    expect(isInternalFrom("/benchmarks/aime-2024")).toBe(true);
    expect(isInternalFrom("/")).toBe(true);
    expect(isInternalFrom("/graph?mode=venue&h=2019")).toBe(true);
    // /review(기억 회수)는 2026-10-20 은퇴 — 복귀처가 아니다(옛 주소는 next.config redirect로 홈).
    expect(isInternalFrom("/review?paper=p1")).toBe(false);
  });
  it("외부 URL·스킴 상대·미지 경로를 거부한다(주입 방지)", () => {
    expect(isInternalFrom("https://evil.example")).toBe(false);
    expect(isInternalFrom("//evil.example")).toBe(false);
    expect(isInternalFrom("javascript:alert(1)")).toBe(false);
    expect(isInternalFrom("/admin")).toBe(false);
    expect(isInternalFrom("\\library")).toBe(false);
    expect(isInternalFrom("")).toBe(false);
    expect(isInternalFrom(null)).toBe(false);
    // "/libraryX"처럼 접두만 같은 미지 경로도 거부(세그먼트 경계 검사)
    expect(isInternalFrom("/libraryX")).toBe(false);
    // 구 처리 화면은 인박스 redirect라 복귀처가 아니다(2026-10-04 인박스 — 받은 ?from=만 인박스로 잇는다).
    expect(isInternalFrom("/reconcile")).toBe(false);
  });
});

describe("withFrom", () => {
  it("쿼리 없는 목적지엔 ?from=, 있는 목적지엔 &from=", () => {
    expect(withFrom("/papers/p1", "/library")).toBe("/papers/p1?from=%2Flibrary");
    expect(withFrom("/papers/p1?tab=refs", "/library")).toBe("/papers/p1?tab=refs&from=%2Flibrary");
  });
  it("서재 필터 쿼리스트링을 통째로 인코딩해 보존한다", () => {
    const href = withFrom("/papers/p1", "/library?venue=neurips&q=attention");
    expect(href).toBe("/papers/p1?from=%2Flibrary%3Fvenue%3Dneurips%26q%3Dattention");
  });
  it("해시(#hl-…)는 쿼리 뒤로 보존한다", () => {
    expect(withFrom("/papers/p1#hl-h1", "/")).toBe("/papers/p1?from=%2F#hl-h1");
  });
  it("목록 화면을 원문에서 돌아올 컨텍스트로 보존한다(해시와 함께)", () => {
    expect(withFrom("/papers/p1#hl-h1", "/spotlight?kind=highlight")).toBe("/papers/p1?from=%2Fspotlight%3Fkind%3Dhighlight#hl-h1");
  });
  it("무효 current면 원본 href 그대로", () => {
    expect(withFrom("/papers/p1", "https://evil.example")).toBe("/papers/p1");
  });
});

describe("기관 복귀(audit A24)", () => {
  it("/institutions와 그 하위를 허용하고 라벨을 준다 — 없으면 기관 화면발 ?from이 조용히 탈락한다", () => {
    expect(isInternalFrom("/institutions")).toBe(true);
    expect(isInternalFrom("/institutions/mit")).toBe(true);
    expect(withFrom("/papers/p1", "/institutions/mit")).toBe("/papers/p1?from=%2Finstitutions%2Fmit");
    expect(backTarget("/institutions/mit", "/library")).toBe("/institutions/mit");
    expect(backLabel("/institutions")).toBe("← Institutions");
    expect(backLabel("/institutions/mit")).toBe("← Institutions");
  });
});

describe("앵커 관리 복귀(앵커 공간)", () => {
  it("/anchors를 허용하고 라벨을 준다 — 관리 페이지발 엔티티 링크의 ?from", () => {
    expect(isInternalFrom("/anchors")).toBe(true);
    expect(withFrom("/tasks/reasoning", "/anchors")).toBe("/tasks/reasoning?from=%2Fanchors");
    expect(backLabel("/anchors")).toBe("← Anchors");
  });
});

describe("스포트라이트 점수 내역 복귀(2026-10-02 홈 재설계 §7)", () => {
  it("/spotlight를 허용하고 라벨을 준다 — 표 행 링크의 ?from이 살아남는다", () => {
    expect(isInternalFrom("/spotlight")).toBe(true);
    expect(withFrom("/papers/p1", "/spotlight")).toBe("/papers/p1?from=%2Fspotlight");
    expect(backLabel("/spotlight")).toBe("← Spotlight");
  });
});

describe("backTarget", () => {
  it("유효 from이면 그곳, 아니면 폴백(1단계 복귀·referrer 없음)", () => {
    expect(backTarget("/library?venue=neurips", "/library")).toBe("/library?venue=neurips");
    expect(backTarget(undefined, "/library")).toBe("/library");
    expect(backTarget(null, "/status")).toBe("/status");
    expect(backTarget("https://evil.example", "/library")).toBe("/library");
    expect(backTarget(["/status", "/x"], "/library")).toBe("/status");
  });
});

describe("backLabel", () => {
  it("복귀처 1차 세그먼트로 문구를 정한다(G-3: terms.ts 영어 Base)", () => {
    expect(backLabel("/library?venue=neurips")).toBe("← Library");
    expect(backLabel("/")).toBe("← Home");
    expect(backLabel("/graph?mode=venue")).toBe("← Graph");
    expect(backLabel("/status")).toBe("← Status");
    expect(backLabel("/tasks/nlp")).toBe("← Tasks");
    expect(backLabel("/papers/p1")).toBe("← Paper");
    expect(backLabel("/inbox?stream=citation")).toBe("← Inbox"); // 구 /reconcile 등 처리 화면은 인박스 흐름이 됐다(2026-10-04)
    expect(backLabel("/benchmarks/aime-2024")).toBe("← Benchmarks");
    expect(backLabel("/review?paper=p1")).toBe("← Back"); // 2026-10-20 은퇴 — 라벨 표에서도 빠졌다
    expect(backLabel("/status/jobs")).toBe("← Jobs"); // 두 세그먼트 목적지(감사 B5 리뷰) — "← Status"가 아니다
    expect(backLabel("/status")).toBe("← Status");
    // /status 드릴다운(2026-10-19) — 거기서 간 논문·엔티티의 복귀는 요약(/status)이 아니라 그 목록으로 읽힌다.
    expect(backLabel("/status/events")).toBe("← Events");
    expect(backLabel("/status/feed")).toBe("← Page Updates");
  });
  it("드릴다운 두 화면은 ?from= 복귀처로 인정된다(허용 목록 /status 접두)", () => {
    expect(isInternalFrom("/status/events")).toBe(true);
    expect(isInternalFrom("/status/feed")).toBe(true);
    expect(withFrom("/papers/p1", "/status/events")).toBe(`/papers/p1?from=${encodeURIComponent("/status/events")}`);
  });
});

describe("backLinkRedundant (G-3 3라운드 — 운영면 dedup 전면화)", () => {
  it("nav 탭이 커버하는 맨 경로 복귀는 중복(숨김)", () => {
    expect(backLinkRedundant("/", NAV_TAB_HREFS)).toBe(true); // 구 inbox "← Home"
    expect(backLinkRedundant("/library", NAV_TAB_HREFS)).toBe(true); // 구 reconcile·gaps·authors 폴백
    expect(backLinkRedundant("/graph", NAV_TAB_HREFS)).toBe(true);
    expect(backLinkRedundant("/concepts", NAV_TAB_HREFS)).toBe(true); // Explore 정면 목적지(2026-10-20, 전엔 /tasks)
  });
  it("컨텍스트 실린 복귀·nav 밖 경로는 생존", () => {
    expect(backLinkRedundant("/library?venue=neurips", NAV_TAB_HREFS)).toBe(false); // 필터 보존
    expect(backLinkRedundant("/status", NAV_TAB_HREFS)).toBe(false); // venues/confirm·gaps 폴백(nav 밖)
    expect(backLinkRedundant("/papers/p1", NAV_TAB_HREFS)).toBe(false); // 다른 논문 복귀
    expect(backLinkRedundant("/tasks", NAV_TAB_HREFS)).toBe(false); // 렌즈 칸(Explore href는 /concepts)
  });
});

describe("수신 목록(audit A91 — B5 항목 1)", () => {
  // 엔티티 상세 3곳이 백링크를 고정해 두고 ?from을 버렸다. 저자·기관 상세와 같은 규약(backTarget·backLabel)으로 받는다.
  // 페이지는 async 서버 컴포넌트(DB)라 정적 렌더 대신 소스로 잡는다(status-jobs-structure 관례).
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), "src", "app", p), "utf8");
  it.each([
    ["concepts/[slug]/page.tsx", '"/concepts"'],
    ["tasks/[slug]/page.tsx", '"/tasks"'],
    ["benchmarks/[slug]/page.tsx", '"/benchmarks"'],
    ["authors/[slug]/page.tsx", '"/authors"'],
  ])("%s — searchParams.from을 backTarget(from, %s)로 받고 backLabel로 적는다", (file, fallback) => {
    const src = read(file);
    expect(src).toMatch(new RegExp(`backTarget\\(.*from.*, ${fallback}\\)`));
    expect(src).toContain("backLabel(back)");
  });
});
