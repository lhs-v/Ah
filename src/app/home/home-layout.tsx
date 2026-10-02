/**
 * 홈 배치(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 시안 D) — 순수 배치. 데이터는 하나도 모른다.
 *
 * page.tsx에서 떼어 낸 이유는 둘이다. ① 페이지는 async 서버 컴포넌트라 정적 렌더로 배치를 잡을 수 없다.
 * ② 배치 규칙 자체가 근거의 산물이라 데이터 로딩과 섞여 있으면 다음 사람이 "여기 왜 이것이 먼저인가"를 읽을 자리가 없다.
 *
 * 마크업은 **한 벌**이다(2026-09-20 비율 설계 §3.4): 단일 열에서는 `.home-col { display: contents }`로 블록이 곧
 * 그리드 항목이 되고, 그때만 order 클래스가 산다(2단에서는 order를 0으로 되돌려 마크업 순서 = 세로 순서).
 * 폭·간격 값은 globals.css가, 그 근거는 home-scale 표가 갖는다.
 *
 * 자리의 근거(SP10):
 *   맨 위 전폭  경보 줄(이상 있을 때만 — 전역 사항은 페이지 맨 위, 한 화면에 1개) → 상태 한 줄
 *   왼쪽 62%   서재가 말하는 것 — 스포트라이트 + 서재 소식(근접 = 한 묶음). F/Z의 첫 고정점에 후킹
 *   오른쪽 38% 내가 하는 것 — 읽기(홈의 유일한 강조 버튼, Z의 둘째 고정점) → 판단 대기 → 정리 칩 → 업로드(가끔 하는 행동)
 *   단일 열     읽기 → 판단 대기 → 정리 칩 → 스포트라이트+목록 → 업로드 — 위가 전부라 행동이 먼저다
 *   덱·목록 0장 스포트라이트 자리를 그리지 않고 왼쪽 열을 읽기에 내준다(§4). 단일 열 순서는 그대로
 */
import type { ReactNode } from "react";
import { GAP } from "./home-scale";

export type HomeLayoutProps = {
  /** 경보 줄 — 이상이 없으면 부품이 null을 그린다. */
  alert: ReactNode;
  status: ReactNode;
  /** 스포트라이트 + 서재 소식 한 덩어리(SpotlightStage). 덱·목록이 모두 0장이면 null — 그때 왼쪽 열은 읽기에 내준다. */
  spotlight: ReactNode | null;
  /** 다음 읽기 + 읽기 큐 — 단일 열에서 한 덩어리로 움직이므로 한 슬롯이다. */
  read: ReactNode;
  pending: ReactNode;
  triage: ReactNode;
  upload: ReactNode;
};

/** 블록 래퍼 — 단일 열 order는 클래스로만 준다(인라인 style로 주면 2단에서도 살아 버린다). */
function Block({ order, children }: { order: number; children: ReactNode }) {
  return <div className={`home-block home-o-${order}`}>{children}</div>;
}

export default function HomeLayout({ alert, status, spotlight, read, pending, triage, upload }: HomeLayoutProps) {
  const hasSpotlight = spotlight != null;
  const readBlock = <Block order={1}>{read}</Block>;
  return (
    <>
      {/* 맨 위 전폭 — 경보 줄과 상태 한 줄은 요소 간격으로 붙는다(둘 다 "지금 서재 상태"의 한 묶음). */}
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
        {alert}
        {status}
      </div>
      <div className="home-cols">
        <div className="home-col">{hasSpotlight ? <Block order={4}>{spotlight}</Block> : readBlock}</div>
        <div className="home-col">
          {hasSpotlight && readBlock}
          <Block order={2}>{pending}</Block>
          <Block order={3}>{triage}</Block>
          <Block order={5}>{upload}</Block>
        </div>
      </div>
    </>
  );
}
