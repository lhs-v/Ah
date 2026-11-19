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
  // 출처 은하수(2단계 · 2026-11-18 사용자 결정 안 ①·② — 지도 UX 스펙 §13): 시간 자가 별이 많은 달을 넓히고, 게재 전은 맨 아래 물줄기가 아니라
  //   띠 아래 성간 가스(새 별이 태어나는 곳)이며, arXiv 뒤 해를 넘겨 실린 논문은 가스에서 제 물줄기로 오르는 빛줄기를 남긴다.
  venue: {
    label: "출처",
    description: "왼쪽 옛날에서 오른쪽 최근으로 흐르는 은하수(별이 많은 달은 넓게) · 물줄기마다 학회·저널(두께 = 그해 편수) · 아래 가스는 아직 게재 전(arXiv) · 가스에서 물줄기로 오르는 빛줄기 = arXiv에 먼저 나오고 해를 넘겨 실린 논문",
  },
};

/** 가스 안 별의 확인 결과 수(venue-sky gasSplitOf). */
export type GasSplit = { none: number; unsure: number; unchecked: number };
function gasSplitText(s: GasSplit): string {
  return [
    s.none > 0 ? `출처 없음 ${s.none}편` : null,
    s.unsure > 0 ? `출처 못 정함 ${s.unsure}편` : null,
    s.unchecked > 0 ? `아직 찾아보지 않음 ${s.unchecked}편` : null,
  ].filter(Boolean).join(" · ");
}

/** 출처 은하수의 말(지도 UX 스펙 §13 · 기관 스펙 §17.1 용어집 "출처 은하수" 줄) — 지도 이름표 · 눈금 · 가스 수 · 폴드 목록 · 카드. */
export const VENUE_COPY = {
  /** 왼쪽 창 배치 설명 아래 한 줄(데스크톱) — 누르면 무엇이 되나. */
  laneHint: "물줄기를 누르면 그 학회·저널 카드가 열리고 지도가 그 물줄기로 갑니다",
  /** 물줄기 이름표 — 이름 + 편수(옛 "NeurIPS 17"이 17년인지 17편인지 모호해 단위를 붙였다, 07-22). */
  laneLabel: (name: string, n: number) => `${name} · ${n}편`,
  minorName: (members: number) => `기타 ${members}곳`,
  /** 가스(옛 "미게재(arXiv)" 레인) — 이름 · 지도 이름표 · 해마다 수(가스 면적은 편수를 정확히 읽게 하지 않는다 — 수는 글로). */
  gasName: "아직 게재 전(arXiv)",
  gasLabel: (n: number) => `아직 게재 전(arXiv) · ${n}편`,
  gasYear: (year: number, n: number, total: number) => `${year}년 ${n}편 · 그해 논문의 ${Math.round((n / Math.max(1, total)) * 100)}%`,
  gasAbout: "아직 학회·저널에 실리지 않은 논문입니다(arXiv에만 있습니다). 실린 곳이 확인되면 그 학회·저널 물줄기로 옮겨 갑니다.",
  gasYears: "해마다 아직 게재 전",
  /** 가스 안 별의 확인 결과(v8.8 · 2026-11-19) — 찾아봤지만 출처 없음 · 기록이 엇갈리거나 모자라 출처를 못 정함 · 아직 찾아보지 않음(0인 칸은 뺀다).
   *  "출처 없음"과 "못 정함"을 한 덩어리 "아직 게재 전"으로 세지 않는다 — 못 정한 별은 실렸을 수 있다. */
  gasSplit: gasSplitText,
  /** 범례 줄(가스 줄 아래) — 나눔 + 별을 누르면 무엇이 보이나. */
  gasLegend: (s: GasSplit) => `가스 안 별 — ${gasSplitText(s)}(별을 누르면 확인한 날과 다음 재확인 날짜)`,
  /** 가스 카드의 절 이름(못 정한 별 목록) — 고르면 그 별로. */
  gasUnsureTitle: (n: number) => `출처 못 정함 ${n}편`,
  /** 가스 별 카드 한 줄 — 무엇이 아직 게재 전인가 + 확인한 날(자동 확인) + 다음 재확인 날짜 또는 멈춘 까닭(인박스 선택 카드와 같은 한 마디). */
  gasStar: (state: "none" | "unsure" | "unchecked", checkedDay: string | null, note: string | null) => {
    if (state === "unchecked") return "아직 게재 전 — 출처를 아직 찾아보지 않음";
    const head = `아직 게재 전 — ${state === "none" ? "출처 없음" : "출처 못 정함"}${checkedDay ? `(${checkedDay} 자동 확인)` : ""}`;
    return note ? `${head} · ${note}` : head;
  },
  minorAbout: "1~2편씩 실린 학회·저널을 한 물줄기로 묶었습니다.",
  /** 눈금 달 이름. */
  month: (m: number) => `${m}월`,
  /** 폴드 칩 · 목록 시트(이름표의 짝 — 학회를 보는 표준 형식은 목록이다, 검토 R24·R4). */
  listChip: "학회·저널",
  listChipTitle: "학회·저널 목록 — 물줄기마다 편수 · 해마다 막대 · 발표 시기가 가장 늦은 논문 둘 · 고르면 지도가 그 물줄기로 갑니다",
  listTitle: "어디에 실렸나",
  listMeta: (lanes: number, gas: number) =>
    `물줄기 ${lanes}개 · 아직 게재 전 ${gas}편 · 줄마다 발표 시기가 가장 늦은 논문 둘 · 고르면 지도가 그 물줄기로 갑니다`,
  listBack: "← 학회·저널 목록",
  /** 발표 시기 → "2026년 10월"(절대 날짜 — 용어집 규칙 2). */
  when: (t: number | null) => {
    if (t == null) return "날짜 없음";
    const y = Math.floor(t);
    return `${y}년 ${Math.min(12, Math.max(1, Math.round((t - y) * 12 + 0.5)))}월`;
  },
  /** 별을 고른 카드 맥락이 아닌, 빛줄기 별의 시기 한 줄(카드 메타) — arXiv 달과 학회 해. */
  condensed: (arxivMonth: string, venue: string, year: number) => `arXiv ${arxivMonth} → ${venue} ${year}`,
  /** 첫 구도로(구도 카메라 `전체`와 같은 말). */
  home: "전체",
  homeTitle: "은하수 전체로 — 선택을 거두고 첫 구도로",
} as const;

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
