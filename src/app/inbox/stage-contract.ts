/**
 * 인박스 카드 무대 계약(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H4·H5 · §3) — 흐름 카드가 지켜야 할 것의 정본.
 *
 * 무대(inbox-stage.tsx)와 흐름 카드(citation-card.tsx · 이후 author·venue·repair·concept·alias)는 이 타입으로만 만난다.
 * 흐름 카드는 무대의 상태·키·API 배선을 모른다. 무대는 카드의 근거 모양·API 주소를 모른다.
 *
 * ── 카드가 하는 것(세 가지뿐) ─────────────────────────────────────────────────────────
 *   ① 근거 렌더 — `Evidence` 컴포넌트. 질문 아래·행동 위에 들어간다. 카드 틀(테두리·질문·i / N·버튼 줄·"판단하면" 줄)은
 *      무대가 그리므로 Evidence는 근거만 그린다. 한 화면에 카드는 한 장이라 Evidence는 지금 카드에만 마운트된다.
 *   ② 행동 목록 선언 — `actions(item)`. 배열 순서가 숫자 키다(0번 = 키 1, … 최대 4개 — 넘치면 무대가 자른다).
 *      · label         버튼 글자(무대가 숫자 키를 앞에 붙인다)
 *      · emphasis      강조 여부 — **1번만** 강조될 수 있다(스펙 §3 "강조는 1번 하나"). 1번의 기본값은 true,
 *                      false로 끌 수 있다. 2번 이후의 true는 무대가 무시한다.
 *      · irreversible  되돌릴 수 없는 행동이면 true — 무대가 버튼 옆에 "되돌릴 수 없음"을 누르기 **전에** 적는다(H5).
 *      · run()         누르면(클릭·숫자 키·Enter=1번) 무대가 부른다.
 *                        Promise<StageResult> → 결정이다. 무대가 낙관 갱신을 맡는다(아래).
 *                        "local"            → 결정이 아니라 카드 안의 다음 단계(입력칸 포커스·확인 단계 열기 등).
 *                                             무대는 아무것도 하지 않는다 — 카드가 나중에 decide()로 보고한다.
 *   ③ 결정 보고 — run()의 Promise 또는 Evidence가 받은 `decide(promise)`로. 결과는 StageResult:
 *      · { ok: true, summary, undo? } — summary = 최근 결정 줄의 한 줄 요약("A → B 맞다").
 *                                       undo = 되돌리기 콜백(없으면 그 결정은 되돌릴 수 없다 — 최근 결정 줄에 그렇게 적힌다).
 *      · { ok: false, error }          — 저장 실패 한 줄(서버 문구).
 *
 * ── 무대가 하는 것(카드는 하지 않는다) ─────────────────────────────────────────────────
 *   · 키: j 건너뛰기(이번 방문 동안 맨 뒤로) · k 이전 · h/l 흐름 이동 · 1~4 행동 · Enter = 1번 · u 마지막 결정 되돌리기 ·
 *     Esc = ?from 또는 홈. 입력 포커스 중·⌘/Ctrl/Alt 조합은 무시(journey-keys 규칙 — 카드의 입력칸에 그대로 타이핑된다).
 *   · 낙관 갱신: 결정을 보고받는 즉시 다음 카드. 실패하면 그 카드를 제자리로 되돌리고 오류 한 줄.
 *     성공하면 router.refresh()로 레일 수·내비 뱃지·서버 목록을 맞춘다.
 *   · 최근 결정(이번 방문, 최대 10) + [되돌리기]. 되돌린 카드는 다시 지금 카드가 된다.
 *   · "i / N"·빈 상태("진행할 목록 없음" + STREAM_META.emptyNote)·"판단하면: …"(STREAM_META.effect).
 *
 * 카드 데이터는 서버 로더(src/inbox/load-*.ts)가 직렬화 가능한 배열로 싣고, 무대는 idOf로 카드를 식별한다
 * (흐름 안에서 유일하고 서버 재조회 뒤에도 같은 값 — 낙관 갱신·되돌리기가 이 값으로 카드를 찾는다).
 * 계약 타입만 둔다(import는 타입뿐 — 서버·클라 어디서 읽어도 런타임 의존이 없다).
 */
import type { ComponentType } from "react";

/** 되돌리기 결과. */
export type UndoResult = { ok: true } | { ok: false; error: string };

/** 결정 보고. */
export type StageResult =
  | { ok: true; summary: string; undo?: () => Promise<UndoResult> }
  | { ok: false; error: string };

/** 행동 하나(배열 순서 = 숫자 키). */
export type StageAction = {
  label: string;
  /** 버튼 툴팁(선택) — 행동의 결과를 한 줄로. */
  title?: string;
  /** 1번만 의미가 있다(기본 true). */
  emphasis?: boolean;
  irreversible?: boolean;
  run: () => Promise<StageResult> | "local";
};

/** Evidence가 받는 것. from = 지금 흐름의 인박스 주소(카드 안 링크의 ?from= 값). */
export type EvidenceProps<T> = {
  item: T;
  from: string;
  /** 카드 안 단계(입력·확인)를 거친 결정을 보고한다 — run()의 Promise와 같은 경로로 처리된다. */
  decide: (pending: Promise<StageResult>) => void;
};

/** 흐름 카드 — 무대의 카드 등록표(inbox-stage.tsx CARDS)에 흐름 키로 오른다. */
export type StreamCard<T> = {
  idOf: (item: T) => string;
  /** 카드별 질문(없으면 STREAM_META[stream].question). 한 흐름에 질문이 둘인 경우(인용 신원·중요도). */
  question?: (item: T) => string;
  /** 질문 옆 작은 꼬리표(선택 카드 표시 등). null이면 없음. */
  tag?: (item: T) => string | null;
  actions: (item: T) => StageAction[];
  Evidence: ComponentType<EvidenceProps<T>>;
};
