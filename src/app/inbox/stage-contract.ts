/**
 * 인박스 카드 무대 계약(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H4·H5 · §3) — 흐름 카드가 지켜야 할 것의 정본.
 *
 * 무대(inbox-stage.tsx)와 흐름 카드 여섯(repair·author·alias·citation·venue·concept — 무대 등록표 CARDS)은 이 타입으로만 만난다.
 * 흐름 카드는 무대의 상태·API 배선을 모른다. 무대는 카드의 근거 모양·API 주소를 모른다.
 *
 * ── 카드가 하는 것(네 가지뿐) ─────────────────────────────────────────────────────────
 *   ① 근거 렌더 — `Evidence` 컴포넌트. 질문 아래·행동 위에 들어간다. 카드 틀(테두리·질문·i / N·버튼 줄·"판단하면" 줄)은
 *      무대가 그리므로 Evidence는 근거(와 카드 안 단계 — 입력칸·확인 단계)만 그린다. Evidence는 지금 카드에만 마운트되고
 *      카드가 바뀌면 다시 마운트된다(카드 id가 key).
 *   ② 행동 목록 선언 — `actions(item)`. 배열 순서가 버튼 순서다(최대 4개 — 넘치면 무대가 자른다). 판정은 클릭으로만.
 *      · label         버튼 글자
 *      · emphasis      강조 여부 — **첫 행동만** 강조될 수 있다(스펙 §3 "강조는 하나"). 첫 행동의 기본값은 true,
 *                      false로 끌 수 있다. 둘째 이후의 true는 무대가 무시한다.
 *      · irreversible  되돌릴 수 없는 행동이면 true — 무대가 버튼 옆에 "되돌릴 수 없음"을 누르기 **전에** 적는다(H5).
 *      · 동작은 둘 중 하나:
 *          run()       바로 결정한다 — Promise<StageResult>를 돌려준다. 무대가 낙관 갱신을 맡는다(아래).
 *          local: 키   카드 안 단계로 넘어간다(입력칸 포커스·확인 단계 열기·파일 선택 열기·입력값으로 제출).
 *                      Evidence가 `registerLocal(키, 처리기)`로 등록한 처리기를 무대가 부른다. 처리기는 Evidence의 상태·ref에
 *                      닿을 수 있고, 결정이 나면 `decide()`로 보고한다. **이것이 행동 → 카드 안 상태의 유일한 통로다**
 *                      (모듈 전역 맵·document.getElementById 우회 금지). 무대는 등록을 카드 id별로 보관하고, Evidence가
 *                      내려가면(registerLocal이 돌려준 해제 함수 — useEffect 정리) 지운다.
 *   ③ 결정 보고 — run()의 Promise 또는 Evidence가 받은 `decide(promise)`로. 결과는 StageResult:
 *      · { ok: true, summary, undo? } — summary = 최근 결정 줄의 한 줄 요약("A → B 맞다").
 *                                       undo = 되돌리기 콜백(없으면 그 결정은 되돌릴 수 없다 — 최근 결정 줄에 그렇게 적힌다).
 *      · { ok: false, error }          — 저장 실패 한 줄(서버 문구).
 *      `decide()`는 제출 시점에 **동기로** 부른다 — 요청 Promise를 만들자마자 넘긴다. await 뒤에 부르면 그 사이 지금 카드가
 *      바뀌었을 수 있어(다음/이전·다른 결정) 무대가 엉뚱한 카드를 숨긴다.
 *   ④ 카드 이름 — `label(item)`. 한 줄 요약(논문 제목·저자 이름·표기 등). 결정이 실패했을 때 사용자가 이미 다른 카드로
 *      넘어갔으면 무대가 오류 줄에 "저장 실패: {label}"로 어느 카드였는지 적는다.
 *   (선택) question(item)·effect(item) — 한 흐름에 질문이 둘인 카드(인용 신원·중요도 · 저자 신원·지금 소속)의 질문과 "판단하면" 줄.
 *      없으면 STREAM_META의 것.
 *   (선택) optional(item) — 대기 수에 들지 않는 선택 카드(인용 중요도 · 출처 scope=arxiv)면 true. 무대가 "i / N"을 대기 구간과
 *      "선택 i / M" 구간으로 따로 센다. 선택 카드는 대기 카드 뒤에 선다(로더가 그렇게 싣고 무대도 그 순서로 세운다).
 *   (선택) optionalTrailing(item) — 이 선택 카드가 대기 카드 **뒤에 같은 덱으로** 이어지는 종류(인용 중요도)면 true. 대기가 0건이고
 *      남은 선택 카드에 그런 카드가 있으면 무대가 카드 위에 "진행할 목록 없음"(대기 기준 — 레일과 같은 말)을 먼저 적는다. 선택 목록이
 *      따로인 덱(출처 scope=arxiv · 인용 scope=llm — page가 위 줄을 그린다)의 카드는 false(출처는 두지 않는다).
 *
 * ── 무대가 하는 것(카드는 하지 않는다) ─────────────────────────────────────────────────
 *   · 다음/이전: [← 이전]·[다음 →] 버튼(카드가 2장 이상일 때). 순서는 그대로 커서만 한 칸(끝에서는 감는다 — "i / N"이
 *     넘어간다). 키는 ←/→ 하나뿐이고 화면에 적지 않는다 — 입력 포커스 중·⌘/Ctrl/Alt 조합은 무시(journey-keys 규칙 — 카드의
 *     입력칸 커서 이동은 그 칸의 것). 판정·되돌리기에는 키가 없다(10-04 써 본 뒤 사용자 결정).
 *   · 낙관 갱신: 결정을 보고받는 즉시 다음 카드(커서는 그 카드 id에 고정 — 재조회로 서버 순서가 바뀌어도 보던 카드가 남는다).
 *     실패하면 그 카드를 덱에 되돌리고 오류 한 줄(흐름별) — 사용자가 아직 넘기지 않았으면 그 카드가 다시 지금 카드, 이미 다른
 *     카드를 보고 있으면 커서는 그대로("저장 실패: {label}"). 성공·실패 모두 router.refresh()로 레일 수·서버 목록을 맞춘다.
 *     결정한 카드는 방문 동안 숨김에 남는다(재조회에 남아 있어도 다시 서지 않는다 — 두 번째 판정을 막는다).
 *   · 최근 결정(이번 방문, 최대 10) + [되돌리기]. 되돌린 카드는 덱에 돌아오고(줄에 "덱으로 돌아옴") 보고 있는 카드는 그대로다.
 *     되돌리기 실패는 흐름과 무관하게 그 결정 줄 아래 한 줄.
 *   · "i / N"(선택 구간은 "선택 i / M")·빈 상태("진행할 목록 없음" + STREAM_META.emptyNote)·"판단하면: …"(STREAM_META.effect).
 *   · 행동 버튼 줄은 카드마다 다시 그리고 누른 버튼의 포커스를 놓는다(포커스가 남으면 브라우저 기본 동작으로 Enter·Space가
 *     다음 카드의 같은 자리 버튼을 눌러 읽지 않은 카드를 판정한다).
 *
 * ── 흐름 단위 칸(page.tsx → InboxStage props) ────────────────────────────────────────
 *   above·below — 카드 상자 위·아래에 서는 흐름 단위 줄(서버가 그린다). 카드 상태와 무관해 빈 상태에도 선다.
 *     예: 수집 복구의 흡수 알림(above)·노트 대기 상태(below), 출처 확정의 선택 목록 링크(below — load-venue venueOptionalLabel).
 *     카드 하나에 딸린 것은 여기가 아니라 Evidence에 둔다.
 *
 * 카드 데이터는 서버 로더(src/inbox/load-*.ts)가 직렬화 가능한 배열로 싣고, 무대는 idOf로 카드를 식별한다
 * (흐름 안에서 유일하고 서버 재조회 뒤에도 같은 값 — 낙관 갱신·되돌리기·registerLocal이 이 값으로 카드를 찾는다).
 * 계약 타입만 둔다(import는 타입뿐 — 서버·클라 어디서 읽어도 런타임 의존이 없다).
 */
import type { ComponentType } from "react";

/** 되돌리기 결과. */
export type UndoResult = { ok: true } | { ok: false; error: string };

/** 결정 보고. */
export type StageResult =
  | { ok: true; summary: string; undo?: () => Promise<UndoResult> }
  | { ok: false; error: string };

type ActionBase = {
  label: string;
  /** 버튼 툴팁(선택) — 행동의 결과를 한 줄로. */
  title?: string;
  /** 첫 행동만 의미가 있다(기본 true). */
  emphasis?: boolean;
  /** true면 버튼 옆에 "되돌릴 수 없음"을 적는다. */
  irreversible?: boolean;
};
/** 행동 하나(배열 순서 = 버튼 순서) — 바로 결정(run)하거나 카드 안 단계(local)로. */
export type StageAction =
  | (ActionBase & { run: () => Promise<StageResult>; local?: undefined })
  | (ActionBase & { local: string; run?: undefined });

/** Evidence가 local 행동의 처리기를 등록한다. 돌려준 함수 = 해제(useEffect 정리에서 부른다). */
export type RegisterLocal = (key: string, handler: () => void) => () => void;

/** Evidence가 받는 것. from = 지금 흐름의 인박스 주소(카드 안 링크의 ?from= 값). */
export type EvidenceProps<T> = {
  item: T;
  from: string;
  /** 결정 보고 — 제출 시점에 동기로 부른다(머리 주석). run()의 Promise와 같은 경로로 처리된다. */
  decide: (pending: Promise<StageResult>) => void;
  registerLocal: RegisterLocal;
};

/** 흐름 카드 — 무대의 카드 등록표(inbox-stage.tsx CARDS)에 흐름 키로 오른다. */
export type StreamCard<T> = {
  idOf: (item: T) => string;
  /** 카드 이름 한 줄(머리 주석 ④) — 저장 실패 줄이 어느 카드인지 적는다. */
  label: (item: T) => string;
  /** 카드별 질문(없으면 STREAM_META[stream].question). 한 흐름에 질문이 둘인 경우(인용 신원·중요도 · 저자 신원·지금 소속). */
  question?: (item: T) => string;
  /** 카드별 "판단하면: …" 줄(없으면 STREAM_META[stream].effect) — 질문이 다른 카드는 바뀌는 것도 다르다(저자 지금 소속). */
  effect?: (item: T) => string;
  /** 질문 옆 작은 꼬리표(선택 카드 표시 등). null이면 없음. */
  tag?: (item: T) => string | null;
  /** 대기 수에 들지 않는 선택 카드인가(없으면 전부 대기). */
  optional?: (item: T) => boolean;
  /** 이 선택 카드가 대기 카드 뒤에 같은 덱으로 이어지는 종류인가(머리 주석 — 대기 0건이면 무대가 위에 "진행할 목록 없음"). */
  optionalTrailing?: (item: T) => boolean;
  actions: (item: T) => StageAction[];
  Evidence: ComponentType<EvidenceProps<T>>;
};
