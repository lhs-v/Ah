import { redirect } from "next/navigation";

// W1-A3: 위키 동결(2026-07-13 사용자 결정) — 개별 페이지 라우트도 /library로 봉인.
//   위키 2.0(D-2c) 부활 시 redirect 제거 후 본문 렌더(구현은 git 이력 6c85e22 이전 참조)를 복원할 것.
//   attach-pdf.tsx(수동 PDF 구제 UI)는 부활 대비로 파일 보존(현재 미사용).
export default function WikiPage() {
  redirect("/library");
}
