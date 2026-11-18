"use client";

/**
 * 몇 줄까지 보이고 `더 보기`로 펴는 글 묶음(기관 스펙 §17.4 — 기관 소개 두 줄 · 논문 머리 "왜 보는가" 두 줄, 사용자 11-18). 본문은 부르는 쪽이
 * 그린다(children — 서버 마크다운도 된다). 이 부품은 높이 제한과 펼침 상태만 든다. 넘치지 않으면 단추를 감춘다 — 처음 그림(서버)은 넘친다고
 * 보고, 붙은 뒤 실제 높이를 잰다. extra = 단추 줄 끝에 함께 서는 것(왜 보는가의 `고치기`). 높이 = 한 줄 높이(px) × 줄 수(기본 읽기 글자
 * FS_READ × READ_LINE_H × 2 — home-scale 정본).
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FS, FS_READ, GAP, READ_LINE_H, TOUCH_TARGET } from "@/app/home/home-scale";
import { moreText } from "@/institutions/position-words";

export function ClampMore(props: { id: string; children: ReactNode; lineHeightPx?: number; lines?: number; extra?: ReactNode }) {
  const maxHeight = Math.ceil((props.lineHeightPx ?? FS_READ * READ_LINE_H) * (props.lines ?? 2));
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 폭이 바뀌면(화면 돌림 · 창 크기) 다시 잰다. 접힌 동안만 잰다 — 펼친 동안 재면 넘침 없음이 되어 `접기`를 누른 순간 단추가
    // 한 번 사라졌다 돌아온다(초점을 잃는다).
    const measure = () => { if (el.style.maxHeight) setOverflows(el.scrollHeight > el.clientHeight + 1); };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const showButton = overflows || open;
  return (
    <div>
      <div ref={ref} id={props.id} className="pl-intro" style={open ? undefined : { maxHeight, overflow: "hidden" }}>
        {props.children}
      </div>
      {(showButton || props.extra) && (
        <div style={{ display: "flex", alignItems: "center", gap: GAP.inner * 2 }}>
          {showButton && (
            <button type="button" aria-expanded={open} aria-controls={props.id} onClick={() => setOpen(!open)}
              style={{
                display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, padding: 0, border: 0, background: "transparent",
                fontFamily: "inherit", fontSize: FS[0], color: "var(--link)", cursor: "pointer",
              }}>
              {moreText(open)}
            </button>
          )}
          {props.extra}
        </div>
      )}
    </div>
  );
}
