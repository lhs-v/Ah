"use client";

/**
 * 주기 새로고침 공용 부품 — 서버 컴포넌트를 router.refresh()로 다시 읽는다(클라 상태 — 편집 중인 폼·펼친 행·이력 필터·안내
 * 문구 — 는 보존된다). /status/jobs 30초 새로고침(실행 구조 리뉴얼 §6)이 소비처다(구 개념 제안 화면 /concepts/proposals도
 * 썼으나 2026-10-04 인박스로 옮기며 redirect가 됐다). 주기는 소비처가 넘긴다(JOBS_REFRESH_MS). 현행 /status 본 화면에는
 * 주기 새로고침이 없고 갱신은 조작 뒤 router.refresh()뿐이다.
 * 탭이 안 보이면 건너뛴다(보지 않는 화면이 주기마다 서버 로더를 돌리지 않게).
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function AutoRefresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [router, everyMs]);
  return null;
}
