import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // dev 인디케이터(N 배지)를 우하단으로 — 좌하단은 지도 방출 도크 자리(F-1 §6.6 ③).
  //   기본 bottom-left가 도크 필과 정확히 겹쳐 "도크가 안 보이는" 실사고(07-16) 원인이었다.
  devIndicators: { position: "bottom-right" },
  // Cloudflare 터널(ah.lhs-v.com)로 dev 서버를 볼 때: Next 16은 허용 목록 밖 출처의 dev 자원·HMR 웹소켓을
  // 막아 클라이언트 하이드레이션이 조용히 멈춘다(그래프 캔버스·PDF 뷰어 등 클라이언트 전용 요소가 안 보임 —
  // 2026-09-19 실측: 로컬은 하이드레이션·WS 정상, 터널은 둘 다 없음). 운영 빌드(next start)에는 영향 없음.
  allowedDevOrigins: ["ah.lhs-v.com"],
};

export default nextConfig;
