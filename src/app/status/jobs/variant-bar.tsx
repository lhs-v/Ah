/**
 * 시안 막대 — /status/jobs의 호출 종류 보이기(`?kinds=`)와 모델 근거(`?model=`) 시안을 실제 주소에서 견주는 장치(호출 종류 설계 §7.2 · §7.3).
 * 사용자가 운영 서버에서 열어 고르면 고른 시안만 남기고 이 파일과 나머지 시안은 지운다(지도 시안 `?spread=0`·`?cam=0` · 기관 시안 `?later=`와 같은 관례).
 * 고르기는 URL 한 칸(링크 전환 — 클라 상태 없음)이고, 다른 묶음의 시안과 그 밖의 검색 칸은 그대로 지킨다(protoHref).
 * 서버 부품(훅 없음). 새 색 없음(CSS 변수만) · 글자 FS[0]·FS_BADGE · 누르는 높이 TOUCH_TARGET 44 · 호버 전용 없음 · 좁으면 줄을 바꾼다.
 * 30초 새로고침(AutoRefresh → router.refresh())은 지금 주소를 그대로 다시 읽으므로 시안 선택이 유지된다.
 * 막대는 고정(fixed)이라 페이지 맨 아래를 가린다 — page가 VARIANT_BAR_RESERVE만큼 아래를 비워 둔다. 링크는 미리 받지 않는다(prefetch={false} — AGENTS.md §7: 페이지가 force-dynamic이고 무겁다).
 */
import Link from "next/link";
import {
  KINDS_BAR_TITLE, KINDS_VARIANTS, KINDS_VARIANT_LABEL, MODEL_BAR_TITLE, MODEL_VARIANTS, MODEL_VARIANT_LABEL, protoHref,
  type KindsVariant, type ModelVariant,
} from "./labels";
import { FS, FS_BADGE, PAGE_PAD, RADIUS, TOUCH_TARGET } from "@/app/home/home-scale";

export default function VariantBar(props: {
  path: string;
  /** 지금 주소의 검색 칸(다른 칸을 지키려고 받는다). */
  params: Record<string, string | string[] | undefined>;
  kinds: KindsVariant;
  model: ModelVariant;
}) {
  const item = (on: boolean): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, padding: "0 10px", fontSize: FS[0], whiteSpace: "nowrap",
    textDecoration: "none", color: on ? "var(--text)" : "var(--link)", fontWeight: on ? 600 : 400,
    borderBottom: on ? "2px solid var(--text)" : "2px solid transparent",
  });
  const group = (key: "kinds" | "model", title: string, options: readonly { value: string; label: string }[], current: string) => (
    <div role="group" aria-label={title} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 2 }}>
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3, padding: "0 4px", whiteSpace: "nowrap" }}>시안 · {title}</span>
      {options.map((o) => (
        <Link key={o.value} href={protoHref(props.path, props.params, { [key]: o.value })} prefetch={false} aria-current={o.value === current ? "page" : undefined} style={item(o.value === current)}>
          {o.label}
        </Link>
      ))}
    </div>
  );
  return (
    <nav
      aria-label="시안 고르기"
      style={{
        position: "fixed", right: PAGE_PAD, bottom: PAGE_PAD, zIndex: 30, maxWidth: `calc(100vw - ${PAGE_PAD * 2}px)`,
        display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 12, padding: "0 8px",
        background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS,
      }}
    >
      {group("kinds", KINDS_BAR_TITLE, KINDS_VARIANTS.map((v) => ({ value: v, label: KINDS_VARIANT_LABEL[v] })), props.kinds)}
      {group("model", MODEL_BAR_TITLE, MODEL_VARIANTS.map((v) => ({ value: v, label: MODEL_VARIANT_LABEL[v] })), props.model)}
    </nav>
  );
}
