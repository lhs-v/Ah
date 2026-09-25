// 홈 상태 한 줄(audit A96 · B5 항목 3) — 무염색 muted 타이포, 0인 항목은 문구에서 생략.
// "대기열 N"은 /status 링크다: 운영 상태·잡 관리는 nav에 칸이 없어(nav.tsx 주석) 홈의 이 한 줄과 ⌘K가 진입로다.
// 전엔 클릭할 수 없는 텍스트라 /status에 닿는 길이 ⌘K뿐이었다. 페이지(async·DB)에서 떼어 정적 렌더 테스트 경계로 둔다.
import Link from "next/link";
import { FS } from "./home-scale";

export function HomeStatusLine({ total, weekNew, opsQueue }: { total: number; weekNew: number; opsQueue: number }) {
  return (
    <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)", letterSpacing: 0.2 }}>
      논문 {total}편
      {weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}
      {opsQueue > 0 && (
        <>
          {" · "}
          <Link href="/status" style={{ color: "inherit" }} title="운영 상태 — 대기열·잡 관리">대기열 {opsQueue}</Link>
        </>
      )}
    </p>
  );
}
