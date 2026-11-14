"use client";

// 서재 필터 바 — 검색(300ms 디바운스)·앵커 칩·정렬. 모든 갱신은 기존 URL 파라미터를 보존한 채
// 해당 키만 바꿔 router.replace(빈 값은 키 삭제). 정렬 셀렉트는 구 sort-select.tsx를 흡수했다.
// 앵커 묶음: 칩 = 앵커(+잔여) — URL 파라미터는 ?anchor=(감사 B5 A101 — 구 ?lane=), 값은 anchorId | "residual"(R17).
//   칩을 누를 때 옛 lane 키도 지운다(anchorPatch) — 옛 링크로 들어온 뒤 "전체"를 눌러도 옛 필터가 되살아나지 않게.
// E-3 T4: 서재가 /library로 이동 — replace 경로를 usePathname으로 유도(홈 /와 미충돌).

import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { anchorPatch } from "./anchor-param";
import { FS, GAP } from "@/app/home/home-scale";
import { anchorInks } from "@/graph/light-color";
import { anchorBarStyle } from "@/app/anchor-star";

const SORT_OPTIONS = [
  { value: "added", label: "최신 추가순" },
  { value: "citations", label: "인용수" },
  { value: "year", label: "연도" },
] as const;

export type SortKey = (typeof SORT_OPTIONS)[number]["value"];

// 앵커 칩 데이터(서버 library-anchors.ts가 조립 — 서재에 소속 논문이 있는 앵커만 + 잔여) — key=필터 값, name=라벨, hue=활성 색.
export type AreaChip = { key: string; name: string; hue: string };
// 출처 옵션(§9, 07-18 사용자: 필터는 서재 안에서 직접) — 서버가 편수 있는 정본+미게재만 전달.
//   slug "none"=미게재 — /venues·지도 ?venue=와 같은 예약 키.
export type VenueOption = { slug: string; shortName: string; n: number };

export default function LibraryFilters({
  sort,
  q,
  anchor,
  areas,
  venue,
  venueOptions,
}: {
  sort: SortKey;
  q: string;
  anchor: string | null;
  areas: AreaChip[];
  venue: string | null;
  venueOptions: VenueOption[];
}) {
  const router = useRouter();
  // 서재는 /library로 이동 — 현재 경로 기준으로 replace(구 하드코드 "/" 폐기, 홈과 미충돌).
  const pathname = usePathname();
  const [query, setQuery] = useState(q);

  // URL이 밖에서(뒤로가기·칩 클릭) 바뀌면 입력도 동기화
  useEffect(() => {
    setQuery(q);
  }, [q]);

  // 현재 URL의 파라미터를 읽어 patch를 적용(빈 값은 삭제)한 뒤 replace. 서버 렌더 파라미터만이
  // 아니라 실제 주소창 기준으로 병합해야 다른 필터가 유실되지 않는다.
  function apply(patch: Record<string, string>) {
    const params = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v) params.set(k, v);
      else params.delete(k);
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  }

  // 검색 디바운스 300ms — 최신 apply를 ref로 잡아 stale 클로저를 피한다.
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  function onSearch(next: string) {
    setQuery(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => applyRef.current({ q: next.trim() }), 300);
  }

  return (
    // 필터 묶음과 목록 사이는 블록 간격 GAP.block 24(게슈탈트 1:3:4 — 16은 8pt 격자의 1:3:4 밖, 옛 "1rem", 4묶음).
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: GAP.block }}>
      {/* flexWrap(07-19 리뷰): 375px에서 셀렉트 2개 고정폭이 검색 입력을 붕괴시키지 않게 —
          좁으면 셀렉트가 둘째 줄로(Area 칩 줄과 같은 문법). 검색 최소폭 140 확보. */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <input
          value={query}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="제목·1저자 검색"
          style={{
            flex: 1,
            minWidth: 140,
            background: "var(--surface)",
            color: "var(--text)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            fontSize: FS[0],
            padding: "5px 9px",
          }}
        />
        <select
          value={sort}
          onChange={(e) => apply({ sort: e.target.value === "added" ? "" : e.target.value })}
          style={{
            background: "var(--surface)",
            color: "var(--muted)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            fontSize: FS[0],
            padding: "5px 8px",
            cursor: "pointer",
          }}
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {/* 출처 셀렉트 — 미지 slug(URL 수기 오타)는 옵션에 없어 "전체 출처" 표시·필터도 미적용(page와 합치). */}
        <select
          value={venueOptions.some((o) => o.slug === venue) ? venue! : ""}
          onChange={(e) => apply({ venue: e.target.value })}
          style={{
            background: "var(--surface)",
            color: venue ? "var(--text)" : "var(--muted)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            fontSize: FS[0],
            padding: "5px 8px",
            cursor: "pointer",
            maxWidth: 200, // "미게재(arXiv 직행) · 40" 닫힌 표시 무절단(07-19 리뷰)
          }}
        >
          <option value="">전체 출처</option>
          {venueOptions.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.shortName} · {o.n}
            </option>
          ))}
        </select>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {/* 전체 칩 = Area 미선택 */}
        <button
          onClick={() => apply(anchorPatch(null))}
          style={{
            fontSize: FS[0],
            padding: "3px 9px",
            borderRadius: 999,
            border: "1px solid var(--border)",
            background: anchor == null ? "var(--text)" : "var(--surface)",
            color: anchor == null ? "#0b0d10" : "var(--muted)",
            cursor: "pointer",
          }}
        >
          전체
        </button>
        {areas.map((a) => {
          const active = anchor === a.key;
          return (
            <button
              key={a.key}
              onClick={() => apply(anchorPatch(active ? null : a.key))}
              style={{
                fontSize: FS[0],
                padding: "3px 9px",
                borderRadius: 999,
                border: `1px solid ${active ? anchorInks(a.hue).mid : "var(--border)"}`,
                background: active ? anchorInks(a.hue).mid : "var(--surface)",
                ...(active ? { boxShadow: anchorBarStyle(a.hue).boxShadow } : {}), // 활성 칩은 앵커 빛으로 옅게 번진다
                color: active ? "#0b0d10" : "var(--muted)",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {a.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
