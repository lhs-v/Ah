"use client";

// 서재 필터 바 — 검색·앵커 칩·정렬·출처. 정렬 셀렉트는 구 sort-select.tsx를 흡수했다.
// 2026-11-26(사용자 "앵커를 눌렀을 때 리스트가 바뀌는 부분에 부하"): 바는 질의만 바꾼다(onChange) — 거르기·정렬·주소는 서재 목록
//   (library/library-list.tsx — library-view.ts 한 벌)이 브라우저 안에서 한다. 전엔 바꿀 때마다 라우터 이동(replace)으로 서버가 목록을 다시 그렸다
//   (검색은 그 왕복 때문에 300ms 디바운스였다 — 이제 글자마다 거른다).
// 앵커 묶음: 칩 = 앵커(+잔여) — 값은 anchorId | "residual"(R17). 주소 이름은 ?anchor=(감사 B5 A101 — 옛 ?lane=·?area=는 주소를 질의에서 다시 지으며 사라진다).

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

/** 질의 한 칸 바꾸기 — 서재 목록(library-list)이 받아 거르고 주소를 고친다. */
export type LibraryFilterPatch = Partial<{ sort: SortKey; q: string; anchor: string | null; venue: string | null }>;

export default function LibraryFilters({
  sort,
  q,
  anchor,
  areas,
  venue,
  venueOptions,
  onChange,
}: {
  sort: SortKey;
  q: string;
  anchor: string | null;
  areas: AreaChip[];
  venue: string | null;
  venueOptions: VenueOption[];
  onChange: (patch: LibraryFilterPatch) => void;
}) {

  return (
    // 필터 묶음과 목록 사이는 블록 간격 GAP.block 24(게슈탈트 1:3:4 — 16은 8pt 격자의 1:3:4 밖, 옛 "1rem", 4묶음).
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: GAP.block }}>
      {/* flexWrap(07-19 리뷰): 375px에서 셀렉트 2개 고정폭이 검색 입력을 붕괴시키지 않게 —
          좁으면 셀렉트가 둘째 줄로(Area 칩 줄과 같은 문법). 검색 최소폭 140 확보. */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <input
          value={q}
          onChange={(e) => onChange({ q: e.target.value })}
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
          onChange={(e) => onChange({ sort: e.target.value as SortKey })}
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
          onChange={(e) => onChange({ venue: e.target.value || null })}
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
          onClick={() => onChange({ anchor: null })}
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
              onClick={() => onChange({ anchor: active ? null : a.key })}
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
