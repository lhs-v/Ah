/**
 * 엔티티 지도 응답 계약(스펙 §2 types) — **순수 타입**(값 import 0개 — 타입 import는 지워지므로 클라 번들이 안전하다: 오간 사람 카드의 사람 카드 형상은
 * 자리 줄 부품의 것 하나 — institutions/position-view.ts PersonCard · 합쳐진 기관은 position-words.ts MergeFact).
 * 서버(build·load·API)와 클라(entity-map-client·ui·legend·card)가 같은 형상을 본다. 앵커 비율·연도·편수는
 * 전체 기간 값이고, 연도 슬라이더 재계산은 클라가 paperIds·evidence·papers 사전으로 한다(서버 재요청 없음).
 */

import type { PersonCard } from "@/institutions/position-view";
import type { MergeFact } from "@/institutions/position-words";

export type Lens = "institution" | "author";
export type LayoutKind = "time" | "force";
export type XY = { x: number; y: number };

export type EntityNode = {
  id: string; kind: Lens; slug: string; name: string;
  /** 접은 뒤 중복 제거한 논문 수 — 산하를 접어 받은 기관이면 계열 전체(두 자식에 걸린 논문 1편) */
  papers: number;
  /** 산하를 접어 받은 기관 노드(접기 켜짐)만 — 그 기관 자신의 링크 수(카드 "계열 전체 N편 · 직접 M편"). 그 밖은 없다. */
  directPapers?: number;
  fractional: number; paperIds: string[]; years: number[];
  medianYear: number | null; span: [number, number] | null;
  /** anchors.position 순, 합 1(앵커 있는 논문 기준) · 전부 잔여면 [] */
  anchorShare: number[];
  /** anchorShare argmax · 잔여 null */
  dominant: number | null;
  parentId: string | null;
  /** 저자 렌즈: 현재 소속 기관 id(별칭 원장으로 해소) · 없으면 null */
  hullGroup: string | null;
  /** 옛 지도 선 합계(edges.ts — 하중 인용 한 건마다 노드 쌍 하나씩) — 옛 지도 카드 `load 유입`·`유출`. 사람 수가 아니고 인용 수도 아니다. */
  selfCites: number; inLoad: number; outLoad: number;
  /** 서재 인용 — 이 엔티티 논문(접으면 계열)을 인용한 서재 논문 수. 확정 인용이면 하중·명목 모두 · 자기 논문 제외(citations/library-cited-by.ts 한 셈 —
   *  홈의 논문 "서재 인용"과 같은 뜻). 지도 `기관·저자로 찾기` 줄·카드의 `서재 인용`이 이 수다(2026-11-26 — 전엔 inLoad를 적었다). */
  citedBy: number;
  /** 서재 안에서 오간 인용 — 상대 노드마다 인용한 논문 수(같은 셈 — citations/library-cited-by.ts libraryCitesBetween) · 많은 순 → 이름 →
   *  나가는 쪽 먼저, 상위 CITE_RELATIONS_PER_NODE. 지도 카드 `서재 안에서 오간 인용`의 줄(2026-11-26 — 전엔 하중 선의 논문 쌍 수를 "N편"이라 적었다). */
  citeRelations: CiteRelation[];
  /** 저자 렌즈만 — 목록 줄의 소속 한 마디(institutions/position-view.ts affiliationGlance: 확인된 지금 소속이면 기관만 · 아니면 소속 이력 마지막 줄의
   *  그때 이름과 해). 자리가 없는 저자는 없다(줄에 아무것도 붙이지 않는다). */
  affiliation?: { name: string; years: string | null; checked: boolean };
  /** 기관 렌즈만 — 논문마다 이 기관(접기 켜짐이면 계열) 소속으로 적힌 저자: 저자 순서가 가장 앞인 이름 + 나머지 수.
   *  지도 찾기의 별 카드 맥락 줄 "이 별의 OpenAI 저자 · Alec Radford 외 2명"의 재료(지도 보기 구조 2026-11-18 §4.3). 적힌 저자가 없는 논문은 빠진다. */
  leads?: Record<string, { first: string; more: number }>;
};

/** 카드 `서재 안에서 오간 인용` 한 줄 — id = 상대 노드 · out = 이 엔티티의 논문이 상대를 인용(아니면 상대의 논문이 이 엔티티를) · papers = 인용한 논문 수. */
export type CiteRelation = { id: string; out: boolean; papers: number };

export type CiteEvidence = { citing: string; cited: string };
export type PaperEvidence = { paper: string };
/** 이동 근거 — 누가(authorSlug·authorName) 어느 논문(도착 기관 논문)으로 옮겼나. paper null = 도착이 현재 소속(서재 논문 없음). */
export type MoveEvidence = { paper: string | null; authorSlug: string; authorName: string };

export type EntityEdge = {
  source: string; target: string; kind: "cite" | "move" | "coauthor";
  count: number; weight: number; norm: number; shown: boolean;
  /** cite: 논문 쌍 · coauthor: 논문 · move: 근거 논문 + 옮긴 저자 */
  evidence: CiteEvidence[] | PaperEvidence[] | MoveEvidence[];
};

export type EntityMap = {
  lens: Lens; collapsed: boolean; nodes: EntityNode[]; edges: EntityEdge[];
  /** 문턱 미달 엔티티 전부(상한 없음) — 편수 desc → 이름 asc(코드유닛). slug는 엔티티 페이지 링크용. */
  others: { count: number; list: { name: string; slug: string; papers: number }[] };
  years: { min: number; max: number; histogram: Record<number, number> };
  anchors: { id: string; name: string; hue: string }[];
  /** 논문 사전(노드 논문 ∪ 근거 논문). slug = id. anchorIdx = 1순위 앵커의 `anchors` 위치 인덱스, null = 잔여(연도 범위 색 재계산 재료 — E9). */
  papers: Record<string, { title: string; year: number | null; slug: string; anchorIdx: number | null }>;
  layouts: { time: Record<string, XY>; force: Record<string, XY> };
  hulls: { group: string; name: string; members: string[]; path: XY[] }[];
  /** 사람 보기 `오간 사람` 렌즈 재료 — 기관 렌즈 응답에만 싣는다(load.ts · entity-map/moves.ts). */
  moveLog?: MoveLog;
};

// ── 오간 사람(사람 보기 셋째 렌즈 — 엔티티 지도 스펙 §9.6 · 기관 스펙 §15.6) ─────────────────────────────

/** 그 끝의 날짜가 무엇의 날짜인가 — 첫 쪽(논문 당시 · 발행일) · 뒤 판 첫 쪽(그 판의 날짜) · 각주(첫 쪽 "Now at") · 확인(현 소속 확인한 날). */
export type MoveBasis = "first_page" | "later_page" | "footnote" | "confirmed";

/** 이동 한 끝 — 출발 = 출발 기관의 마지막 근거 · 도착 = 도착 기관의 첫 근거(옮긴 날은 모른다 — 화면은 두 날짜 "사이"로 쓴다). */
export type MoveEnd = {
  /** 계열 맨 위(무리의 축 — institutions 사전의 키) */
  familyId: string;
  /** 그 칸의 기관(접기 전 · 지금 그 기관 — 흡수 해소 · 기관 페이지 링크 · institutions 사전의 키) */
  instId: string;
  /** 그 칸의 그때 이름(positions.ts thenId — 2020년 칸의 Google Brain · instId와 다르면 그 이름이 그 뒤 instId로 흡수됐다 · institutions 사전의 키) */
  thenId: string;
  /** YYYY-MM-DD(연도뿐인 값 허용) · null = 확인한 날을 모르는 옛 현 소속 */
  date: string | null;
  basis: MoveBasis;
  /** 판("v9") — 뒤 판 첫 쪽·각주만 */
  version: string | null;
  /** 근거 논문(확인이면 null) */
  paperId: string | null;
  title: string;
  /** 그 쪽 무리의 서재 논문 별(열 순서 — 출발은 마지막이, 도착은 첫째가 선의 끝) — 논문 칸만(관찰·확인 칸은 그 논문의 별이 논문 당시 자리에 있다) */
  stars: string[];
};

export type MoveEntry = {
  authorId: string; authorSlug: string; authorName: string;
  /** 저자 신원 검증을 지났나(confirmed·corrected) — 아니면 화면이 `확인 전`을 붙인다(흔한 이름은 동명이인일 수 있다) */
  verified: boolean;
  from: MoveEnd; to: MoveEnd;
  /** 함께 적힘 — 도착(또는 출발) 쪽에 상대 기관이 같은 쪽에 남았다(주 소속은 바뀌었다) */
  coListed: boolean;
  /** 옮긴 것이 처음 보인 해(positions.ts transitionYear — 도착 쪽 첫 근거가 인쇄 근거일 때만) · null = 해 모름(도착 쪽 첫 근거가 확인) */
  year: string | null;
  /** 확인으로만 — 도착 쪽을 현 소속 확인으로만 안다(시작 날짜가 없다) */
  asOfOnly: boolean;
  /** 카드 자리 줄의 재료(기관 스펙 §17.2 지도 카드 — `이름` / `A 소속으로 적힌 해 → B 소속으로 적힌 해(또는 B 확인 달)` — 해 사슬을 누르면 사람 카드) */
  line: MoveLine;
};

/** 옮김 한 줄의 재료 — 두 자리(계열 단계)의 인쇄 근거 해 · 확인 달 · 그때 이름 · 합쳐진 기관(서버가 자리 한 벌에서 세운다 — 화면은 그리기만).
 *  출처는 그 사람의 사람 카드(MoveLog.cards)가 진다. */
export type MoveLine = {
  /** 출발 자리·도착 자리의 인쇄 근거(논문·개정판·각주) 해 — 첫 해·마지막 해(같으면 같은 해) · 인쇄 근거가 없으면 null */
  fromYears: [string, string] | null;
  toYears: [string, string] | null;
  /** 그 자리의 확인 달(우리가 확인한 날 YYYY-MM-DD — positions.ts checkedOn) · 확인이 없으면 null */
  fromChecked: string | null;
  toChecked: string | null;
  /** 두 자리의 그때 이름(칸 순서 · 서로 다른 것만 — institutions 사전의 키) */
  fromThen: string[];
  toThen: string[];
  /** 두 자리의 그때 이름 중 그 뒤 흡수된 기관(Google Brain → 2023년 4월 Google DeepMind) — 카드 끝 덧말 한 번의 재료(§17.1 규칙 6) */
  merged: MergeFact[];
};

/** 함께 적힘 — 뒤 판 첫 쪽이 그 저자에게 주 소속과 함께 적은 새 기관. 옮김으로 세지 않는다(무리·사람 수 밖). */
export type CoListingEntry = {
  authorId: string; authorSlug: string; authorName: string;
  /** 함께 적힌 새 기관(계열 맨 위 · 접기 전 · 그때 이름) — 표기가 원장에 없으면 셋 다 null(raw만) */
  familyId: string | null; instId: string | null; thenId: string | null; raw: string;
  /** 그 쪽의 주 소속(계열 맨 위 · 접기 전 · 그때 이름) */
  withFamilyId: string; withInstId: string; withThenId: string;
  date: string; version: string | null; paperId: string | null; title: string;
};

/** 무리 — 같은 계열 쌍으로 옮긴 사람들. year 무리는 옮긴 것이 처음 보인 해마다(해 모름은 따로), pair 무리는 해를 가리지 않는다. */
export type MoveGroup = {
  /** 주소 키 — year "2022:openai~anthropic"(해 모름은 "none:…") · pair "openai~anthropic"(계열 맨 위 slug) */
  key: string;
  fromId: string; toId: string;
  /** 옮긴 것이 처음 보인 해(year 무리 — MoveEntry.year) · pair 무리 = null · 해 모름(확인으로만 아는 도착)만 모인 year 무리 = null */
  year: string | null;
  /** 서로 다른 사람 수(movement.ts moversByPair) */
  people: number;
  /** 그중 해 모름인 사람 수 — 이 무리 안의 옮김이 전부 해 모름(확인으로만 아는 도착)인 사람 */
  unknownYear: number;
  /** 이 무리의 이동 — moves 인덱스(도착 날짜 내림 → 저자 slug) */
  moves: number[];
  /** 사이의 해 — 인쇄 근거의 해만(출발 쪽 마지막 근거 · 옮김의 해 — 확인한 날은 넣지 않는다) · 해를 하나도 모르면 null */
  span: [number, number] | null;
};

export type MoveLog = {
  /** 도착 날짜 내림(모름은 맨 뒤) → 저자 slug */
  moves: MoveEntry[];
  /** 날짜 내림 → 저자 slug */
  coListings: CoListingEntry[];
  /** year = 해마다(최근 해 먼저 · 해 모름은 맨 뒤 — 해 안에서 사람 수 내림 → 가장 늦은 근거 날짜 내림 → 이름) · pair = 계열 쌍마다(사람 수 내림 → 가장 늦은 근거 날짜 내림 → 이름) */
  groups: { year: MoveGroup[]; pair: MoveGroup[] };
  /** 이름 사전 — moves·coListings가 가리키는 기관(계열 맨 위·접기 전 모두) */
  institutions: Record<string, { name: string; slug: string }>;
  /** 옮긴 사람마다 사람 카드(저자 id → 카드 · 기관 스펙 §17.3 — 카드의 해 사슬을 누르면 뜬다). 자리 책을 받지 못한 빌드(시험 무대)는 빈 사전 */
  cards: Record<string, PersonCard>;
};
