// 404 화면(audit A95 · B5 항목 2) — notFound()(논문·엔티티 상세·경로 id 404)가 전엔 Next 기본 영어 화면으로 갔다.
// 한국어 한 줄 + ⌘K 안내 + 홈·서재 링크. 기존 토큰만 쓴다.
import Link from "next/link";
import { t } from "./terms";

export default function NotFound() {
  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <h1 style={{ marginTop: 0, fontSize: 17 }}>찾는 페이지가 없습니다</h1>
      <p style={{ fontSize: 13, color: "var(--muted)" }}>
        병합·삭제됐거나 주소가 바뀌었을 수 있습니다. ⌘K(Ctrl+K)로 논문·저자·개념을 바로 찾을 수 있습니다.
      </p>
      <p style={{ display: "flex", gap: 12, fontSize: 13 }}>
        <Link href="/" style={{ color: "var(--link)" }}>{t("home")}</Link>
        <Link href="/library" style={{ color: "var(--link)" }}>{t("library")}</Link>
      </p>
    </main>
  );
}
