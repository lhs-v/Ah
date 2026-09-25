"use client";

// 서재 처리 중 폴링(감사 B5 리뷰 — 구 서재 업로드 폼이 품고 있던 3초 router.refresh()가 폼 삭제와 함께 사라져
// "처리 중…" 행이 멈춰 보였다). 서버 페이지가 처리 중 행이 있을 때만 이 컴포넌트를 단다 — 모두 끝나면 다음 새로 고침의
// 서버 렌더가 이 컴포넌트를 빼고, 언마운트가 타이머를 지운다. import는 react·next 클라 API뿐(클라 번들 규율).
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function ProcessingRefresh() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 3000); // 구 upload-form의 주기 그대로
    return () => clearInterval(t);
  }, [router]);
  return null;
}

/** 서버 페이지의 마운트 판정 — 처리 중 행이 하나라도 있을 때만(순수). */
export function LibraryRefreshWhileProcessing({ processing }: { processing: boolean }) {
  return processing ? <ProcessingRefresh /> : null;
}
