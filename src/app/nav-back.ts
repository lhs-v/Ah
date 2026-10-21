// ?from= 반응형 백링크 규약 (G-2a W2-1 · 수렴점 C1)
//
// 문제: 허브·운영 덱의 백링크가 정적 1곳 고정("← 서재")이라 어디서 왔든 복귀가 붕괴했다(감사 46건 중 8건 수렴).
// 규약(1단계 복귀만 — 스택·히스토리·referrer 폴백 없음, 규약 단일성):
//   • 발신: withFrom(목적지, 현재경로) — 현재 경로(쿼리 포함)를 ?from=에 실어 보낸다.
//     서재발 링크는 현재 쿼리스트링을 그대로 실어("/library?venue=…") 복귀 시 필터가 보존된다.
//   • 수신: backTarget(from, 폴백) — 허용 목록의 내부 경로만 인정(임의 URL 주입 방지),
//     from이 없거나 무효면 정적 폴백. backLabel(대상)이 복귀처에 맞는 문구를 준다.
// 서버·클라 공용 순수 모듈(react 미의존).
// G-3: backLabel은 terms.ts(용어 단일 원천)를 소비 — "← Library" 등 영어 Base.

import { t, type TermKey } from "./terms";

/** 내부 라우트 허용 목록 — from으로 인정하는 경로의 1차 세그먼트(외부 URL·미지 경로 차단). */
const ALLOWED_PREFIXES = [
  "/library",
  "/graph",
  "/tasks",
  "/concepts",
  "/benchmarks", // 벤치마크 플랜 Task 6 — 상세발 ?from이 여기 없으면 withFrom에서 조용히 탈락한다
  "/venues",
  "/inbox",
  // /review(기억 회수)는 2026-10-20 은퇴(next.config redirect → 홈) — 복귀처가 아니다.
  // 구 처리 화면(/reconcile·/venues/confirm·/concepts/proposals)은 인박스가 대신하고 2026-10-05에 지워져 복귀처가 아니다 — 인박스
  // 흐름(/inbox?stream=…)이 그 자리다(라벨 "← Inbox").
  // /gaps(인용 빈틈)는 2026-10-21 은퇴(next.config redirect → /recommend#src-gap) — 그 표는 /recommend "원천별 보기"가 맡아 복귀처도 /recommend다.
  "/authors",
  "/status", // 하위 경로(/status/jobs·/status/events·/status/feed — 2026-10-19 드릴다운)도 이 접두로 인정된다
  "/papers",
  "/institutions", // audit A24 — 기관 목록·상세발 ?from이 여기 없으면 조용히 탈락한다
  "/anchors", // 앵커 공간 — 관리 페이지발 엔티티 링크의 ?from
  "/spotlight", // 스포트라이트 점수 내역 — 행 링크(?from=/spotlight)가 여기 없으면 상세 페이지 백링크가 조용히 탈락한다
  "/recommend", // 추천(2026-10-21) — 수집한 편의 "논문 열기"(?from=/recommend)
] as const;

/** from 값이 허용된 내부 경로인가 — "/" 시작·"//"(스킴 상대 URL) 금지·허용 목록 매칭. */
export function isInternalFrom(v: unknown): v is string {
  if (typeof v !== "string" || v.length === 0) return false;
  if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\")) return false;
  const path = v.split(/[?#]/)[0];
  if (path === "/") return true; // 홈
  return ALLOWED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** 목적지 href에 ?from=현재경로 부착. 해시(#hl-…)는 쿼리 뒤로 보존. current가 무효면 원본 그대로. */
export function withFrom(href: string, current: string): string {
  if (!isInternalFrom(current)) return href;
  const hashIdx = href.indexOf("#");
  const base = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const hash = hashIdx >= 0 ? href.slice(hashIdx) : "";
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}from=${encodeURIComponent(current)}${hash}`;
}

/** 복귀처 해석 — from(searchParams 값)이 유효한 내부 경로면 그곳, 아니면 정적 폴백. */
export function backTarget(from: string | string[] | null | undefined, fallback: string): string {
  const v = Array.isArray(from) ? from[0] : from;
  return isInternalFrom(v) ? v : fallback;
}

/** 복귀처에 맞는 백링크 문구("← Library" 등, TERM 소비) — 경로 1차 세그먼트로 판정. */
export function backLabel(target: string): string {
  const path = target.split(/[?#]/)[0];
  if (path === "/") return `← ${t("home")}`;
  // 두 세그먼트 목적지(감사 B5 리뷰): 잡 관리(/status/jobs)발 복귀가 "← Status"로 읽히면 다른 화면으로 가는 것처럼 보인다.
  if (path === "/status/jobs" || path.startsWith("/status/jobs/")) return `← ${t("jobs")}`;
  // /status 드릴다운(2026-10-19 한 화면) — 거기서 논문·엔티티로 간 뒤의 복귀가 "← Status"로 읽히면 목록이 아니라 요약으로 가는 것처럼 보인다.
  if (path === "/status/events") return `← ${t("events")}`;
  if (path === "/status/feed") return `← ${t("pageUpdates")}`;
  // 관측 일지(2026-10-21) — /graph 접두로 이미 허용되지만 "← Graph"로 읽히면 지도로 가는 것처럼 보인다.
  if (path === "/graph/journal") return `← ${t("journal")}`;
  const seg = `/${path.split("/")[1] ?? ""}`;
  const KEY: Record<string, TermKey> = {
    "/library": "library",
    "/graph": "graph",
    "/tasks": "fields",
    "/concepts": "concepts",
    "/benchmarks": "benchmarks",
    "/venues": "venues",
    "/inbox": "inbox",
    "/authors": "authors",
    "/status": "status",
    "/papers": "paper",
    "/institutions": "institutions",
    "/anchors": "anchors",
    "/spotlight": "spotlight",
    "/recommend": "recommend",
  };
  const key = KEY[seg];
  return key ? `← ${t(key)}` : "← Back";
}

/** G-3(07-22 사용자 "왜 ← Library가 또 있나"): 백링크 자신에게도 규약 2 적용 —
 *  복귀처가 "나열된 nav 탭의 맨 경로"와 정확히 같으면(쿼리·해시·하위 경로 없음) 백링크는 순수 중복이라 숨긴다.
 *  탭이 못 하는 복귀(필터 쿼리 보존·렌즈 상세·다른 논문)일 때만 생존. coveredTabs=그 화면에 실제 보이는 탭 목록. */
export function backLinkRedundant(target: string, coveredTabs: readonly string[]): boolean {
  return coveredTabs.includes(target); // 쿼리/해시/하위 경로가 있으면 문자열이 달라져 자동 생존
}

/** 클라 전용 — 현재 경로+쿼리(?from 값용). SSR·window 부재 시 폴백. */
export function currentPathWithQuery(fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return `${window.location.pathname}${window.location.search}`;
}
