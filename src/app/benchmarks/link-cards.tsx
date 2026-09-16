// 벤치마크 원본 링크 카드(벤치마크 플랜 Task 6) — 저자 사이클(스펙 §9 ②)에서 EntityLinkCards로 일반화됐고
// 이 파일은 **라벨 표 + 래퍼**만 남는다. 렌더 출력은 일반화 전과 바이트 동일(tests/home/benchmark-link-cards-
// render.test.tsx 무변·entity-link-cards-render.test.tsx toBe 짝). 렌더 규칙(null 생략·미지 kind 폐기·
// key 인덱스)의 정본은 entity-link-cards.tsx 머리주석.
//
// kind 라벨은 schema의 links $type(← BENCHMARK_LINK_KINDS)에서 **타입만** 파생한 Record —
// notes/types.ts BENCHMARK_LINK_KIND_SET·prompts.ts BENCHMARK_LINK_KIND_LABEL과 같은 규율:
// 리터럴 재선언 대신 Record<K, string>이 전수성을 강제한다(kind가 늘거나 줄면 여기가 컴파일에서
// 깨진다). 값 배열이 필요 없는 소비처라 schema를 값으로 물지 않는다(타입 import만 — 번들 무결).

import type { benchmarks } from "@/db/schema";
import { EntityLinkCards } from "@/app/entity-link-cards";

export type BenchmarkLink = NonNullable<(typeof benchmarks.$inferSelect)["links"]>[number];
export type BenchmarkLinkKind = BenchmarkLink["kind"];

/** kind → 화면 라벨(공식/HF/GitHub/논문 — 플랜 Task 6 Step 1). prompts.ts의 프롬프트용 문구와
 *  별개인 이유는 entity-labels.ts 주석과 같다 — 화면은 짧은 이름이 맞다. */
const LINK_KIND_LABEL: Record<BenchmarkLinkKind, string> = {
  official: "공식", hf: "HF", github: "GitHub", paper: "논문",
};

/** 벤치마크 링크 카드 블록 — EntityLinkCards에 벤치마크 라벨 표를 꽂은 래퍼. */
export function BenchmarkLinkCards({ links }: { links: BenchmarkLink[] | null }) {
  return <EntityLinkCards links={links} labels={LINK_KIND_LABEL} />;
}
