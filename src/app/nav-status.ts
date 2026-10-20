/**
 * 전역 내비 우상단 유틸리티 자리 = 운영 상태 점(2026-10-20 사용자 결정 "추천대로" — NN/g utility navigation:
 * 운영 상태는 "자주 하는 일"이 아니라 탭에 넣지 않고(G-3 결정 유지) 바 오른쪽 끝 작은 자리에 둔다).
 *
 * 판단은 홈 경보 줄과 **같은 함수**(src/spotlight/alerts.ts loadHomeAlert)다 — 점이 초록인데 홈 경보 줄이 빨간
 * 일이 없게(같은 화면 군이 같은 사실을 다르게 말하지 않는다). 색만으로 말하지 않는다: 낱말("운영 상태")을 병기하고
 * 경보 문구는 title·aria-label에 싣는다(WCAG 1.4.1).
 *
 * 서버 전용 — layout.tsx가 부르고 nav.tsx(클라)에는 { tone, text } 값만 props로 넘긴다(nav.tsx는 이 모듈을 type만 import).
 */
import type { Db } from "@/db/client";
import { loadHomeAlert, type HomeAlert } from "@/spotlight/alerts";

/** ok = 경보 없음 · warn = 참고(info) 경보 · bad = 행동 필요(action) 경보. */
export type NavStatusTone = "ok" | "warn" | "bad";
export type NavStatus = { tone: NavStatusTone; text: string };

export const NAV_STATUS_OK: NavStatus = { tone: "ok", text: "이상 없음" };

/** 순수 — 홈 경보(가장 심각한 것 하나 + 외 N건)를 점의 톤·문구로. 문구는 홈 경보 줄의 title과 같은 모양. */
export function navStatusOf(alert: HomeAlert | null): NavStatus {
  if (!alert) return NAV_STATUS_OK;
  const more = alert.more > 0 ? ` · 외 ${alert.more}건` : "";
  return { tone: alert.severity === "action" ? "bad" : "warn", text: `${alert.label} — ${alert.text}${more}` };
}

/**
 * 60초 모듈 캐시 — 근거: 레이아웃은 모든 화면 요청(RSC 이동 포함)마다 돈다. loadHomeAlert는 홈 한 화면용으로 짜인 순차 질의
 * 묶음(데몬 2 + 정책 1 + 켜진 잡 수만큼 + 수집 1 + 한도 1, alerts.ts 머리 주석)이라 전 화면에 그대로 얹으면 웹 풀을 화면 이동마다
 * 그만큼 잡는다. 점은 "대략 지금"이면 충분하다 — 누르면 /status가 실시간으로 다시 읽고, 홈 경보 줄은 캐시 없이 돈다.
 * 실패는 캐시하지 않는다(다음 요청이 다시 시도) — 실패면 ok로 조용히(홈 경보 줄이 이미 말한다).
 */
export const NAV_STATUS_TTL_MS = 60_000;
let cache: { at: number; value: NavStatus } | null = null;

export async function loadNavStatus(db: Db, now: Date): Promise<NavStatus> {
  if (cache && now.getTime() - cache.at < NAV_STATUS_TTL_MS) return cache.value;
  try {
    const value = navStatusOf(await loadHomeAlert(db, now));
    cache = { at: now.getTime(), value };
    return value;
  } catch {
    return NAV_STATUS_OK;
  }
}

/** 테스트 전용 — 모듈 캐시 비우기. */
export function resetNavStatusCache(): void {
  cache = null;
}
