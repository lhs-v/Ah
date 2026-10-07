"use client";

// 라우트 단위 오류 화면(audit A95 · B5 항목 2) — 서버 컴포넌트가 던지면 전엔 Next 기본 화면이었다.
// [다시 시도](reset — 같은 세그먼트를 다시 렌더) + 홈 링크. 오류 문구는 digest만 보인다(서버 메시지는 운영 로그 몫).
// import는 react·next 클라 API + 순수 상수 모듈(home-scale — 다른 클라 부품과 같은 예외)뿐(클라 번들 규율).
import Link from "next/link";
// 폭은 앱 공통 CONTENT_MAX_W(2026-10-07 통일 2묶음 — 옛 860): 목록 화면에서 본문 → 오류로 바뀔 때 틀 폭이 튀지 않게(loading.tsx와 같은 이유).
import { CONTENT_MAX_W, FS, PAGE_PAD } from "@/app/home/home-scale";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      <h1 style={{ marginTop: 0, fontSize: FS[1] }}>이 화면을 불러오지 못했습니다</h1>
      <p style={{ fontSize: FS[0], color: "var(--muted)" }}>
        잠시 뒤 다시 시도하세요. 계속되면 운영 상태에서 실패한 작업을 확인할 수 있습니다.
        {error.digest && <span> (오류 코드 {error.digest})</span>}
      </p>
      <p style={{ display: "flex", gap: 12, alignItems: "center", fontSize: FS[0] }}>
        <button
          type="button"
          onClick={() => reset()}
          style={{ fontSize: FS[0], padding: "4px 12px", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer" }}
        >
          다시 시도
        </button>
        <Link href="/" style={{ color: "var(--link)" }}>홈으로</Link>
        <Link href="/status" style={{ color: "var(--link)" }}>운영 상태</Link>
      </p>
    </main>
  );
}
