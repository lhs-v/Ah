// 404 화면(audit A95 · B5 항목 2) — notFound()(논문·엔티티 상세·경로 id 404)가 전엔 Next 기본 영어 화면으로 갔다.
// 한국어 한 줄 + ⌘K 안내 + 홈·서재 링크. 기존 토큰만 쓴다.
import Link from "next/link";
import { t } from "./terms";
// 폭은 앱 공통 CONTENT_MAX_W(2026-10-07 통일 2묶음 — 옛 860): 로딩(loading.tsx)과 같은 틀이라 로딩 → 404 전환에 폭이 튀지 않는다.
import { CONTENT_MAX_W, FS, PAGE_PAD } from "@/app/home/home-scale";

export default function NotFound() {
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      <h1 style={{ marginTop: 0, fontSize: FS[1] }}>찾는 페이지가 없습니다</h1>
      <p style={{ fontSize: FS[0], color: "var(--muted)" }}>
        병합·삭제됐거나 주소가 바뀌었을 수 있습니다. ⌘K(Ctrl+K)로 논문·저자·개념을 바로 찾을 수 있습니다.
      </p>
      <p style={{ display: "flex", gap: 12, fontSize: FS[0] }}>
        <Link href="/" style={{ color: "var(--link)" }}>{t("home")}</Link>
        <Link href="/library" style={{ color: "var(--link)" }}>{t("library")}</Link>
      </p>
    </main>
  );
}
