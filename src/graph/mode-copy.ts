// 지도 왼쪽 창의 말 한 벌(지도 보기 구조 2026-11-18 — 사용자 결정 S1 "배치 2개(계보 · 출처) + 찾기 + 겹쳐 보기"). 말의 정본은 기관 스펙 §17.1 용어집
//   "지도 구조" 절 — 새 말은 거기 먼저 올린다. 라벨 하나만 떼어 읽어도 뜻이 서게(규칙 1), 상대 시간어 없이(규칙 2).
//
// "geneology"는 철자(genealogy)가 틀렸지만 **의도된 고정 id**다 — 쓰는 곳 전부 같은 철자라 고치면 URL·저장값만 깨진다.
// GraphMode의 entity는 배치가 아니다: 옛 엔티티 지도(`?people=0` 비교용)를 여는 값으로만 남는다. 옛 주소 `?mode=entity&lens=&ent=`는
//   계보 위 기관·저자 찾기를 연다. 군집·개념은 걷었다 — `?mode=cluster`·`?mode=concept`는 계보로 연다.
export type GraphMode = "geneology" | "venue" | "entity";
/** 하늘의 배치 — 별의 자리를 정하는 것은 이 둘뿐이다(세그먼트 2칸, 하나만 고른다). */
export type LayoutMode = "geneology" | "venue";
export const LAYOUT_MODES: readonly LayoutMode[] = ["geneology", "venue"];

/** 배치 이름과 설명 — 설명은 그 배치가 무엇을 자리로 쓰는지 말한다(누르면 무엇이 되는지가 아니라 — 검토 §2.1). */
export const GRAPH_MODE_COPY: Record<LayoutMode, { label: string; description: string }> = {
  geneology: { label: "계보", description: "가운데가 옛날, 바깥이 최근 · 칸마다 앵커 · 별을 누르면 인용으로 이어진 별이 켜집니다" },
  venue: { label: "출처", description: "왼쪽 옛날에서 오른쪽 최근으로 흐르는 은하수 · 물줄기마다 학회·저널(두께 = 그해 편수) · 맨 아래 미게재는 아직 게재 전(arXiv)" },
};

/** 왼쪽 창의 묶음 머리. */
export const MAP_GROUP = {
  layout: "배치",
  find: "찾기",
  overlay: "겹쳐 보기",
  time: "시간",
  trial: "시안 비교",
} as const;
/** 묶음 머리 옆 덧말(무엇을 하는 묶음인가). 시간은 덧말이 없다(지평선·리플레이 — 버튼 말이 스스로 선다). */
export const MAP_GROUP_HELP: Partial<Record<keyof typeof MAP_GROUP, string>> = {
  layout: "별의 자리를 정합니다",
  find: "하늘은 그대로 두고 맞는 별만 켭니다 · 여럿이면 모두 맞는 별만",
  overlay: "같은 자리에 겹쳐 그립니다 · 여럿 켤 수 있습니다",
  trial: "견주는 중 — 고르면 지웁니다",
};

/** 찾기 넷의 말. */
export const FIND_COPY = {
  searchPlaceholder: "제목·저자·태스크·개념으로 찾기",
  people: "기관·저자로 찾기",
  peopleTitle: "앵커마다 이끄는 기관·저자 — 고르면 그 별들이 켜집니다(옛 사람 보기 탭)",
  venueAll: "출처: 전체",
  anchors: "앵커만",
  clear: "찾기 모두 풀기",
} as const;

/** 겹쳐 보기 셋의 말 — 라벨과 무엇을 그리는지(줄 아래 덧말 — 호버 전용으로 숨기지 않는다). */
export const OVERLAY_COPY = {
  questions: { label: "질문 별자리", help: "어떤 질문이 이 별들을 담아 왔나" },
  comets: { label: "혜성과 빛살", help: "꼬리 = 제 규모보다 인용이 빨리 느는 별 · 빛살 = 영향력 인용 상위" },
  trace: { label: "읽은 곳", help: "읽은 만큼 별 둘레에 청록 호" },
} as const;
