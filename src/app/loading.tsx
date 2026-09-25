// 라우트 단위 로딩 화면(audit A95 · B5 항목 2) — 페이지가 모두 force-dynamic 서버 컴포넌트라, 전엔 쿼리가 끝날 때까지
// 빈 화면으로 기다렸다. 루트 한 벌이 모든 세그먼트의 Suspense 경계가 된다(nav·⌘K는 layout이라 그대로 보인다).
// 기존 토큰(--muted)만 쓴다.
export default function Loading() {
  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }} aria-busy="true">
      <p style={{ fontSize: 13, color: "var(--muted)" }}>불러오는 중…</p>
    </main>
  );
}
