"use client";

/**
 * 주기 새로고침 공용 부품 — 서버 컴포넌트를 router.refresh()로 다시 읽는다(클라 상태 — 편집 중인 폼·펼친 행·이력 필터·안내
 * 문구 — 는 보존된다). 처음은 /status/jobs 30초 새로고침(실행 구조 리뉴얼 §6)이었고, 개념 제안 화면(/concepts/proposals)이
 * 같이 쓴다 — [지금 큐레이션]을 누른 뒤 데몬이 회차를 끝내면 목록이 저절로 채워져야 "끝나면 이 목록이 채워집니다"가 참이다.
 * 주기는 소비처가 넘긴다(지금 둘 다 JOBS_REFRESH_MS). 현행 /status 본 화면에는 주기 새로고침이 없고 갱신은 조작 뒤
 * router.refresh()뿐이다.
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
