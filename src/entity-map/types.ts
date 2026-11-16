/**
 * 엔티티 지도 응답 계약(스펙 §2 types) — **순수 타입, import 0개**.
 * 서버(build·load·API)와 클라(entity-map-client·ui·legend·card)가 같은 형상을 본다. 앵커 비율·연도·편수는
 * 전체 기간 값이고, 연도 슬라이더 재계산은 클라가 paperIds·evidence·papers 사전으로 한다(서버 재요청 없음).
 */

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
  selfCites: number; inLoad: number; outLoad: number;
};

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
};
