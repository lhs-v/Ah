// 엔티티 링크 카드(저자 스펙 §9 ②) — benchmarks/link-cards.tsx의 BenchmarkLinkCards를 **kind 집합 인자화**한
// 일반형. 둘째 소비자(저자 links: homepage/scholar/github/affiliation)가 생기며 승격했다(defaultHttpCheck의
// http-check.ts 승격과 같은 조건 — 소비자 2 = 일반화 조건. 하나일 때 미리 일반화하지 않았던 것이 맞다).
// BenchmarkLinkCards는 이 컴포넌트의 래퍼로 남고 렌더 출력은 **바이트 동일**(tests/home/benchmark-link-cards-
// render.test.tsx 무변 + entity-link-cards-render.test.tsx의 toBe 짝이 그 증명).
//
// 계약(BenchmarkLinkCards 머리주석 계승 — 바이트 이동):
//   • links는 null | 비어 있지 않은 배열 뿐(인입이 []를 저장하지 않는다 — benchmarks.links·authors.links 동형).
//     null = 미탐색/못 찾음 → 블록째 생략(빈 틀은 정보가 없다 — entity-feed 0건 생략과 같은 판단).
//   • labels Record 밖 kind는 렌더 전에 버린다 — 수동 SQL·미래 동기화로 미지 kind 행이 와도 라벨 없는 "↗" 필이
//     조용히 서지 않게. 소속 검사는 라벨 Record 그 자체(Record<K, string>이 SSOT 타입 전수의 런타임 집합).
//     전부 미지면 null과 같은 결말.
//   • key에 index를 덧붙이는 이유: 파서가 (kind,url) 중복을 안 걸러 동일 항목 2건이 인입될 수 있다 —
//     데이터 문제를 렌더에서 숨기지 않으면서 React key 계약만 회복한다.
// 클라 안전(schema 값 import 0 — 타입만 소비처가 가져온다). 페이지가 아니라 컴포넌트인 이유: async 서버
// 페이지는 renderToStaticMarkup이 못 돌고, 이 경계가 렌더 테스트의 경계다.

import { FS } from "@/app/home/home-scale";

export type EntityLinkItem<K extends string> = { kind: K; url: string; reason: string };

export function EntityLinkCards<K extends string>(props: {
  links: readonly EntityLinkItem<K>[] | null;
  /** kind → 화면 라벨. Record<K, string>이 kind 전수성을 컴파일에서 강제한다(소비처의 kind 집합이 늘거나
   *  줄면 그쪽 라벨 표가 tsc에서 깨진다 — 리터럴 재선언 금지 규율). */
  labels: Record<K, string>;
}) {
  const { links, labels } = props;
  if (links == null) return null;
  const shown = links.filter((l) => (labels as Record<string, string | undefined>)[l.kind] != null);
  if (shown.length === 0) return null; // 전부 미지 kind면 null과 같은 결말 — 빈 틀은 정보가 없다
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
      {shown.map((l, i) => (
        <a
          key={`${l.kind}:${l.url}:${i}`}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          title={l.reason}
          style={{
            display: "inline-block",
            fontSize: FS[0],
            color: "var(--link)",
            border: "1px solid var(--border)",
            borderRadius: 999,
            padding: "4px 14px",
            textDecoration: "none",
            whiteSpace: "nowrap",
          }}
        >
          {labels[l.kind]} ↗
        </a>
      ))}
    </div>
  );
}
