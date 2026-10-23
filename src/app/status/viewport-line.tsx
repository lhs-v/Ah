"use client";
/**
 * "이 화면" 한 줄(2026-10-23 지도 UX 스펙 §3.1) — 이 기기의 브라우저가 보는 CSS 뷰포트(폭×높이)와 배율.
 * 폴드 8을 Beacon(앱 안 전체 화면 WebView)으로 쓸 때 레이아웃 분기(960·600)의 기준값을 사용자가 Status 탭에서 바로 읽게 한다.
 * 서버 렌더는 빈 칸 — 하이드레이션 뒤 1회 측정 + 리사이즈(회전·폴드) 반영. 값은 어디에도 보내지 않는다.
 */
import { useEffect, useState } from "react";
import { FS_BADGE } from "@/app/home/home-scale";

export default function ViewportLine() {
  const [text, setText] = useState<string>("");
  useEffect(() => {
    // 진단(시안 ?stars=light 깜박임 — 2026-10-23): 움직임 줄이기(prefers-reduced-motion)면 지도 연출(깜박임·흐름·공전)이 전부 멈춘다 —
    //   폴드 Android "애니메이션 제거" 설정이면 WebView가 reduce를 보고할 수 있어 여기서 읽게 한다.
    const read = () => {
      const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      setText(`이 화면 ${window.innerWidth}×${window.innerHeight} @${Math.round(window.devicePixelRatio * 100) / 100} · 움직임 줄이기 ${reduced ? "켜짐" : "꺼짐"}`);
    };
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return <p style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: 0 }} title="브라우저가 보는 CSS 픽셀 폭×높이 @기기 배율 — 레이아웃 분기(960·600)의 기준">{text}</p>;
}
