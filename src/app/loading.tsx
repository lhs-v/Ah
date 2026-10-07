// 라우트 단위 로딩 화면(audit A95 · B5 항목 2) — 페이지가 모두 force-dynamic 서버 컴포넌트라, 전엔 쿼리가 끝날 때까지
// 빈 화면으로 기다렸다. 루트 한 벌이 모든 세그먼트의 Suspense 경계가 된다(nav·⌘K는 layout이라 그대로 보인다).
// 기존 토큰(--muted)만 쓴다.
// 폭은 앱 공통 CONTENT_MAX_W(2026-10-07 통일 2묶음 — 옛 860): 목록 화면(서재·렌즈·인박스)에서 로딩 → 본문으로 바뀔 때 틀 폭이 튀지 않게.
// 깊이 읽기 화면(상세 5면·/review — READ_FRAME_W 864)은 어차피 본문이 좁아지는 쪽이라 한 벌로 둔다.
import { CONTENT_MAX_W, FS, PAGE_PAD } from "@/app/home/home-scale";

export default function Loading() {
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }} aria-busy="true">
      <p style={{ fontSize: FS[0], color: "var(--muted)" }}>불러오는 중…</p>
    </main>
  );
}
