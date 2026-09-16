// 벤치마크 원본 링크 카드(벤치마크 플랜 Task 6) — 상세 페이지에서 분리한 순수 렌더 컴포넌트.
// entity-feed.tsx와 같은 이유의 경계: 페이지는 async 서버 컴포넌트라 renderToStaticMarkup이 못 돌고,
// 이 경계가 렌더 테스트(tests/home/benchmark-link-cards-render.test.tsx)의 대상이 된다.
//
// kind 라벨은 schema의 links $type(← BENCHMARK_LINK_KINDS)에서 **타입만** 파생한 Record —
// notes/types.ts BENCHMARK_LINK_KIND_SET·prompts.ts BENCHMARK_LINK_KIND_LABEL과 같은 규율:
// 리터럴 재선언 대신 Record<K, string>이 전수성을 강제한다(kind가 늘거나 줄면 여기가 컴파일에서
// 깨진다). 값 배열이 필요 없는 소비처라 schema를 값으로 물지 않는다(타입 import만 — 번들 무결).

import type { benchmarks } from "@/db/schema";

export type BenchmarkLink = NonNullable<(typeof benchmarks.$inferSelect)["links"]>[number];
export type BenchmarkLinkKind = BenchmarkLink["kind"];

/** kind → 화면 라벨(공식/HF/GitHub/논문 — 플랜 Task 6 Step 1). prompts.ts의 프롬프트용 문구와
 *  별개인 이유는 entity-labels.ts SECTION_LABEL_BY_KIND 주석과 같다 — 화면은 짧은 이름이 맞다. */
const LINK_KIND_LABEL: Record<BenchmarkLinkKind, string> = {
  official: "공식", hf: "HF", github: "GitHub", paper: "논문",
};

/**
 * 링크 카드 블록 — kind 라벨 필 앵커(새 탭·reason 툴팁).
 * DB 계약(schema.ts links 주석): links는 null | 비어 있지 않은 배열 뿐(인입이 []를 저장하지 않는다).
 * null = 미탐색/못 찾음 → 블록째 생략(빈 틀은 정보가 없다 — entity-feed 0건 생략과 같은 판단).
 */
export function BenchmarkLinkCards({ links }: { links: BenchmarkLink[] | null }) {
  if (links == null) return null;
  // SSOT(4종) 밖 kind는 렌더 전에 버린다 — 수동 SQL·미래 동기화로 미지 kind 행이 와도 라벨 없는
  // "↗" 필이 조용히 서지 않게(Task 6 리뷰 minor 5). 소속 검사는 라벨 Record 그 자체다 —
  // Record<K, string>이 이미 SSOT 타입 전수의 런타임 집합이라(notes/types.ts BENCHMARK_LINK_KIND_SET과
  // 같은 규율) 별도 집합 재선언 없이 키 존재로 판정한다.
  const shown = links.filter((l) => (LINK_KIND_LABEL as Record<string, string | undefined>)[l.kind] != null);
  if (shown.length === 0) return null; // 전부 미지 kind면 null과 같은 결말 — 빈 틀은 정보가 없다
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
      {shown.map((l, i) => (
        <a
          // index를 덧붙이는 이유(리뷰 minor 2): 파서가 (kind,url) 중복을 안 걸러 동일 항목 2건이
          // 인입될 수 있다 — 데이터 문제를 렌더에서 숨기지 않으면서 React key 계약만 회복한다.
          key={`${l.kind}:${l.url}:${i}`}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          title={l.reason}
          style={{
            display: "inline-block",
            fontSize: 13,
            color: "var(--link)",
            border: "1px solid var(--border)",
            borderRadius: 999,
            padding: "4px 14px",
            textDecoration: "none",
            whiteSpace: "nowrap",
          }}
        >
          {LINK_KIND_LABEL[l.kind]} ↗
        </a>
      ))}
    </div>
  );
}
