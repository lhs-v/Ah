import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // dev 인디케이터(N 배지)를 우하단으로 — 좌하단은 지도 방출 도크 자리(F-1 §6.6 ③).
  //   기본 bottom-left가 도크 필과 정확히 겹쳐 "도크가 안 보이는" 실사고(07-16) 원인이었다.
  devIndicators: { position: "bottom-right" },
  // Cloudflare 터널(ah.lhs-v.com)로 dev 서버를 볼 때: Next 16은 허용 목록 밖 출처의 dev 자원·HMR 웹소켓을
  // 막아 클라이언트 하이드레이션이 조용히 멈춘다(그래프 캔버스·PDF 뷰어 등 클라이언트 전용 요소가 안 보임 —
  // 2026-09-19 실측: 로컬은 하이드레이션·WS 정상, 터널은 둘 다 없음). 운영 빌드(next start)에는 영향 없음.
  allowedDevOrigins: ["ah.lhs-v.com"],
  // 은퇴한 화면의 옛 주소 — 404 대신 홈으로(임시 redirect: 그 주소를 다시 쓸 여지를 남긴다).
  //   /review(기억 회수) 2026-10-20 은퇴: 진입 링크가 논문 페이지 "다음 행동" 한 곳뿐이었고(같은 페이지 하이라이트 탭으로 옮김),
  //   하이라이트 회수는 홈 스포트라이트 "하이라이트 회수" 카드가 맡는다. ?paper= 같은 옛 쿼리는 홈이 무시한다.
  //   /gaps(인용 빈틈) 2026-10-21 은퇴(추천 2묶음 C): 인용 겹침은 추천의 원천 하나라 /recommend "원천별 보기 — 빈틈" 절(#src-gap)이 그 표를 맡는다.
  async redirects() {
    return [
      { source: "/review", destination: "/", permanent: false },
      { source: "/gaps", destination: "/recommend#src-gap", permanent: false },
    ];
  },
};

export default nextConfig;
