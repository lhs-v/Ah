"use client";

/**
 * /status/jobs 30초 새로고침(스펙 §6 "30초 새로고침"). 현행 /status에는 주기 새로고침이 없고 갱신은 조작 뒤
 * router.refresh()뿐이다(run-controls·curate-proposals·note-policy) — 그 방식을 그대로 두고 주기만 얹는다:
 * 서버 컴포넌트가 상태 로더를 다시 부르고, 클라 상태(편집 중인 폼·펼친 행·이력 필터)는 보존된다.
 * 탭이 안 보이면 건너뛴다(보지 않는 화면이 30초마다 hasWork 집계를 돌리지 않게).
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { JOBS_REFRESH_MS } from "./labels";

export default function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, JOBS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
