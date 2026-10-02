// 홈 상태 한 줄(audit A96 · 2026-10-02 홈 재설계 §5 요소 1 · 판정 R21·R31) — 13px --muted 타이포, 0인 항목은 문구에서 생략.
// "대기열 N" 합계는 뺐다: 합계는 무엇이 기다리는지 말하지 않는다 — 판단 대기 블록(PendingBlock)이 이름으로 말한다.
// /status 진입로는 남긴다: 운영 상태·잡 관리는 nav에 칸이 없어(nav.tsx 주석) 이 한 줄의 "운영 상태 →"와 ⌘K·경보 줄이
// 진입로다(감사 A96이 만든 길). 그래서 이 링크는 수치와 달리 항상 있다. 같은 --muted라 정상일 때 조용하다(calm technology).
// 페이지(async·DB)에서 떼어 정적 렌더 테스트 경계로 둔다.
import Link from "next/link";
import { tKo } from "@/app/terms";
import { FS } from "./home-scale";

export function HomeStatusLine({ total, weekNew }: { total: number; weekNew: number }) {
  return (
    <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)", letterSpacing: 0.2 }}>
      논문 {total}편
      {weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}
      {" · "}
      {/* 낱말은 /status h1·⌘K와 같은 용어 표(terms "status")에서 — 진입로와 목적지가 같은 이름을 쓴다. */}
      <Link href="/status" style={{ color: "inherit" }}>{`${tKo("status")} →`}</Link>
    </p>
  );
}
