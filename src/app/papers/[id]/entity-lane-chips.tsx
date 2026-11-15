/**
 * 허브 헤더 레인 칩 — 태스크/개념/벤치마크 pill 블록 3벌의 공통 골격(E-Task 4 · 스펙 §5).
 * page.tsx가 라벨(terms.ts tKo — G-3 사용자 확정 단일 원천이라 여기 kind→명사 맵을 두지 않는다,
 * E-Task 1 리뷰의 ENTITY_NOUN 제거와 같은 근거)·href 빌더(ENTITY_PAGE_HREF[kind] — 경로 하드코딩
 * 3벌 제거)·항목만 다르게 넘긴다. 넷째 기관 레인은 이 골격이 아니다 — 칩이 링크가 아니라 저자를 펼치는 버튼이라
 * InstitutionLane(institution-lane.tsx)이 따로 맡는다(기관 스펙 §15). 저자 칩 레인은 두지 않는다(page.tsx 저자 줄이 그 자리).
 *
 * 표시 전용: 소스 정렬(cwc→note_auto 결정론)·교차분야 판별·title 조립 등 데이터 로직은
 * paper-hub-data/page.tsx에 남는다. 세 레인의 실제 차이는 전부 props로 표면화한다(숨은 kind 분기
 * 금지 — 스펙 §8):
 *   - variant: task=solid(실선 pill·surface 배경) vs 개념·벤치마크=dashed(점선·투명·muted).
 *   - title: 항목 필드 — task는 교차분야 분기 전용이고 "· 분야" 접미가 없으며, 개념·벤치마크는
 *     "· 개념"/"· 벤치마크" 접미를 단다. 조립은 호출부의 몫, 컴포넌트는 그대로 단다.
 *   - dot: 교차분야 색점 hue(task 전용 신호 — defect ⓑ 해소의 "평소 무점, 다를 때만 예외").
 *   - badge: 꼬리 배지 문구(주 태스크 근거 — display-helpers primarySourceBadge). 컴포넌트는 문구를
 *     만들지도 지우지도 않고 넘어온 항목에만 단다(dot과 같은 "항목 필드로만 선다" 규율).
 * 스타일 객체는 page.tsx 3벌에서 바이트 이동(시각 산출 불변) — 렌더 계약은
 * tests/home/entity-lane-chips-render.test.tsx.
 */
import Link from "next/link";
import type { CSSProperties } from "react";
import { withFrom } from "@/app/nav-back";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { AnchorStar } from "@/app/anchor-star";

export type LaneChipItem = {
  key: string; // React key(엔티티 id)
  slug: string; // href 빌더 입력
  name: string; // 칩 본문
  title: string; // 툴팁·aria-label — 호출부가 조립(위 비대칭 참조)
  dot?: string; // 앞머리 색점 hue — 넘긴 항목에만 색점이 선다(task 교차분야 전용)
  /** 꼬리 배지 한 마디 — 넘긴 항목에만 선다(주 태스크 근거: primarySourceBadge. 문구는 호출부 소유). */
  badge?: string;
};

// 칩 pill 2문법 — page.tsx에서 바이트 이동. solid(태스크: 실선·surface·text, 색점 자리를 위한
// inline-flex) vs dashed(개념·벤치마크: 점선·투명·muted — "개념 레인 문법 그대로").
const CHIP_STYLE: Record<"solid" | "dashed", CSSProperties> = {
  solid: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    fontSize: FS[0],
    padding: "6px 10px",
    borderRadius: 999,
    border: "1px solid var(--border)",
    background: "var(--surface)",
    color: "var(--text)",
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
  dashed: {
    fontSize: FS[0],
    padding: "6px 10px",
    borderRadius: 999,
    border: "1px dashed var(--border)",
    background: "transparent",
    color: "var(--muted)",
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
};

/** 레인 1줄: 라벨 + wrap 칩 목록. 빈 레인은 블록 자체를 생략한다(기존 length > 0 가드의 이설). */
export function EntityLaneChips(props: {
  label: string;
  href: (slug: string) => string;
  variant: "solid" | "dashed";
  items: LaneChipItem[];
  /** 복귀처(`/papers/<id>`) — 넘기면 칩 href에 ?from=을 싣는다(audit A90: 칩→엔티티→← 가 서재로 떨어졌다). */
  from?: string;
}) {
  if (props.items.length === 0) return null;
  const chipStyle = CHIP_STYLE[props.variant];
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
      <span style={{ flex: "0 0 auto", minWidth: 34, fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3 }}>
        {props.label}
      </span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
        {props.items.map((item) => (
          <Link key={item.key} href={props.from ? withFrom(props.href(item.slug), props.from) : props.href(item.slug)} title={item.title} aria-label={item.title} style={chipStyle}>
            {item.dot && (
              <AnchorStar hue={item.dot} size={7} />
            )}
            {item.name}
            {item.badge && (
              <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>{item.badge}</span>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}
