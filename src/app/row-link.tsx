import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * 목록 줄의 링크 — 화면에 들어올 때 미리 받지 않는다(누를 때 받는다 · 2026-11-26). 실측(1440 · 끝까지 넘김): next/link 기본(화면에 들면 미리 받기)으로
 * 스포트라이트 3,022건 · 서재 1,898건 · 저자 1,549건 · 기관 1,278건 · 벤치마크 987건 · 출처 622건 · 개념 404건이 나갔다(링크 하나가 구획마다 따로 받아
 * 링크 수의 약 3배). 바깥(터널)에서는 넘길 때마다 회선과 서버를 붙잡는다. 상단 탭·버튼처럼 몇 개뿐인 링크는 next/link 그대로 둔다(미리 받아 빠르게).
 * 목록 부품이 쓰는지는 tests/home/row-link.test.ts가 지킨다. prefetch는 넘겨받아도 덮지 못한다(뒤에 둔다).
 */
export default function RowLink(props: ComponentProps<typeof Link>) {
  return <Link {...props} prefetch={false} />;
}
