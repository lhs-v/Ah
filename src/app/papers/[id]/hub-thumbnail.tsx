"use client";

import { useState } from "react";

// CWC 썸네일(허브 헤더 우측 소형). E-3 §3.
//  - CWC 도메인 상대경로(/api/thumbnails/…·/media/…)면 https://paperswithcode.co 프리픽스.
//  - 로드 실패 시 숨김(onError → null 렌더) — 깨진 이미지 아이콘 방지.
// 절대 URL(https?://)은 그대로 사용.
function resolveSrc(url: string): string {
  if (/^https?:\/\//.test(url)) return url;
  if (url.startsWith("/")) return `https://paperswithcode.co${url}`;
  return url;
}

export function HubThumbnail({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 외부 CWC 도메인·실패 시 숨김 필요(next/image 부적합)
    <img
      src={resolveSrc(url)}
      alt={alt}
      onError={() => setFailed(true)}
      style={{
        width: 96,
        height: 72,
        objectFit: "cover",
        borderRadius: 8,
        border: "1px solid var(--border)",
        flex: "0 0 auto",
        background: "var(--surface)",
      }}
    />
  );
}
