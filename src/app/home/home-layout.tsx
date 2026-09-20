/**
 * 홈 2단 뼈대(스펙 §3·§3.4) — 순수 배치. 데이터는 하나도 모른다.
 *
 * page.tsx에서 떼어 낸 이유는 둘이다. ① 페이지는 async 서버 컴포넌트라 정적 렌더로 배치를 잡을
 * 수 없다(§6 "페이지 2단 마크업 순서"). ② 배치 규칙 자체가 근거의 산물이라(F/Z 패턴·계열 위치
 * 효과) 데이터 로딩과 섞여 있으면 다음 사람이 "여기 왜 배너가 먼저인가"를 읽을 자리가 없다.
 *
 * 마크업은 **한 벌**이다(§3.4): 모바일용 두 번째 블록 더미를 만들지 않는다. 단일 열에서는
 * `.home-col { display: contents }`로 블록이 곧 그리드 항목이 되고, 그때만 order 클래스가 산다
 * (2단에서는 order를 0으로 되돌려 마크업 순서 = 세로 순서). 실제 폭·간격 값은 globals.css가,
 * 그 근거는 home-scale 표가 갖는다.
 *
 * 자리의 근거(§1):
 *   좌상 배너   F 패턴 첫 고정점 — 정체성·상태("지금 이 서재가 어떤 상태인가")
 *   우상 업로드 Z의 두 번째 고정점 — 행동(능력이 높은 행동은 문턱을 없애면 일어난다)
 *   좌중 읽기   주 행동. 홈의 유일한 큰 버튼이 여기 있다(Fogg B=MAP)
 *   좌하 피드   첫 카드의 절반이 첫 화면에 걸쳐 "아래가 있다"를 말한다(스크롤 단서)
 *   우하 정리   마지막 고정점 — 계열 위치 효과로 "끝에 본 것"이 잡무로 남는다
 */
import type { ReactNode } from "react";

export type HomeLayoutProps = {
  banner: ReactNode;
  /** 읽기 히어로 + Pinned/Later 한 줄 — 단일 열에서 한 덩어리로 움직이므로 한 슬롯이다. */
  read: ReactNode;
  feed: ReactNode;
  upload: ReactNode;
  revisit: ReactNode;
  triage: ReactNode;
};

/** 블록 래퍼 — 단일 열 order는 클래스로만 준다(인라인 style로 주면 2단에서도 살아 버린다). */
function Block({ order, children }: { order: number; children: ReactNode }) {
  return <div className={`home-block home-o-${order}`}>{children}</div>;
}

export default function HomeLayout({ banner, read, feed, upload, revisit, triage }: HomeLayoutProps) {
  return (
    <div className="home-cols">
      <div className="home-col">
        <Block order={3}>{banner}</Block>
        <Block order={2}>{read}</Block>
        <Block order={4}>{feed}</Block>
      </div>
      <div className="home-col">
        <Block order={1}>{upload}</Block>
        <Block order={5}>{revisit}</Block>
        <Block order={6}>{triage}</Block>
      </div>
    </div>
  );
}
