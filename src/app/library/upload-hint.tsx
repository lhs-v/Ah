// 서재 업로드 안내 한 줄(감사 B5 A114 — 사용자 판정 2026-09-25 "서재 업로드 폼 → 홈 업로드 독"). 구 서재 폼(upload-form.tsx)은
// PDF 1개만 받고 도착 추적·?from이 없어, 이 경로로 올리면 인박스 여정 안내가 사라졌다. 업로드 입구를 홈 독 하나로 모은다.
import Link from "next/link";
import { t } from "@/app/terms";
import { FS } from "@/app/home/home-scale";

export function UploadAtHomeHint() {
  return (
    <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 10px" }}>
      업로드는 <Link href="/" style={{ color: "var(--link)" }}>{t("home")}</Link>에서 — PDF 여러 개·arXiv를 한 번에 올리고 도착까지 따라갑니다.
    </p>
  );
}
