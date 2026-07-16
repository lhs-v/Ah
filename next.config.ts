import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // dev 인디케이터(N 배지)를 우하단으로 — 좌하단은 지도 방출 도크 자리(F-1 §6.6 ③).
  //   기본 bottom-left가 도크 필과 정확히 겹쳐 "도크가 안 보이는" 실사고(07-16) 원인이었다.
  devIndicators: { position: "bottom-right" },
};

export default nextConfig;
