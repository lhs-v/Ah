"use client";

/**
 * 인용 확인 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 citation 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 근거 표시부는 구 /reconcile 화면의 신원 카드·성격 카드에서 옮겼다(07-18 대조 UI — 그 화면은 이 흐름으로 redirect).
 *
 *   신원(identity, 대기 수에 든다): "이 참고문헌이 서재의 이 논문인가?" — 좌 PDF 참고문헌 발췌(매칭 성 금색) · 우 서재 서지
 *     (저자·연도·arXiv) · 아래 3층 매칭 근거 칩(성·연도·제목 토큰 — detect FuzzyEvidence). 1 맞다(승인 — 지도 인용 선) · 2 아니다
 *     (거절 — 재구축이 다시 만들지 않는다).
 *   중요도(importance, 선택 — 수 밖): "하중인가 명목인가?" — 연결은 확실, 규칙이 성격을 못 정한 쌍. 근거 = 카드 체크리스트와 같은
 *     공식 용어 칩(Highly Influential·Methods·Mentions)+빗변·구 LLM 기울기 + 본문 멘션 문장. 1 하중 · 2 명목(연결은 그대로, 티어만 —
 *     07-18 결정 2형: 승인/거절을 재사용하면 거절이 실존 간선을 파괴했다).
 *   LLM 판정(llm, `?scope=llm` 선택 목록 — 수 밖, 2026-10-04 스펙 §7): LLM(verify.citation)이 최근 30일에 승인·거절한 쌍. 근거는 신원과
 *     같고 LLM의 판정·사유 한 줄이 붙는다. 행동은 [LLM 판정 취소] 하나(기존 undo — 취소한 쌍은 overruled가 서 LLM이 다시 묻지 않고 신원
 *     카드로 온다). 최근 결정 줄의 [되돌리기]는 그 취소를 무르는 것 — 같은 판정을 사람 판정으로 다시 낸다(이름이 다른 이유).
 *     카드 id는 `llm|` 접두 — 같은 흐름 키(citation)의 무대 숨김이 두 덱 사이에서 겹치지 않게(취소한 쌍이 대기 목록에서 숨지 않는다).
 *   신원 카드에는 LLM이 남긴 기록 한 줄(못 정함의 사유 · 답을 못 읽음 · 사람이 뒤집음 — citationLlmNote)이 붙는다.
 * 판단은 기존 POST /api/reconcile(결정 2형). 되돌리기는 POST /api/reconcile/undo(판정 전 상태로).
 */
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import { isStrongMention, mentionSuffix, MENTION_STRONG_COUNT } from "@/citations/tier";
import { STREAM_META } from "@/inbox/streams";
import type { CitationItem, CitationSignals } from "@/inbox/load-citation"; // 타입만(로더는 서버 모듈)
import { BAR_W, COL_MIN_W, FS, FS_BADGE, GAP, TAG_RADIUS } from "@/app/home/home-scale";
import type { StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { mutedLine } from "./stage-parts";

const GOLD = "var(--accent-gold)";

function chip(on: boolean, label: string, title?: string) {
  return (
    <span
      key={label}
      title={title}
      style={{
        fontSize: FS_BADGE, borderRadius: TAG_RADIUS, padding: `0 ${GAP.inner}px`, whiteSpace: "nowrap",
        border: `1px solid ${on ? "var(--warn-soft)" : "var(--border)"}`, color: on ? GOLD : "var(--muted)",
      }}
    >
      {on ? "✓" : "·"} {label}
    </span>
  );
}

/** 대사 신호 3종 + 빗변 + 구 LLM 판정 — signals에 이미 전부 있다(§2.2). */
function EvidenceChips({ s }: { s: CitationSignals }) {
  const strongMention = isStrongMention(s.sections ?? [], s.mentionCount ?? 0); // tier.ts 한 벌(audit A32)
  const sec = mentionSuffix(s.sections ?? []);
  return (
    <span style={{ display: "inline-flex", gap: GAP.inner, flexWrap: "wrap" }}>
      {chip(!!s.influential, "Highly Influential (S2)", "Semantic Scholar 공식 신호 — 인용자가 피인용작에 강하게 의존. 우리 최종 판정(load/nominal)의 입력 중 하나(같은 뜻 아님)")}
      {chip((s.intents ?? []).includes("methodology"), "Methods", "S2 인용 의도 분류")}
      {chip(strongMention, `Mentions ${s.mentionCount ?? 0}${sec}`, `로컬 본문 분석 — 방법/실험 섹션 또는 ${MENTION_STRONG_COUNT}회+면 신호 성립`)}
      {s.triangleImplied && chip(true, "빗변", "A→B→C 간접 경로 존재 — 신호 0이면 명목 확정의 구조 근거")}
      {s.llmJudged &&
        chip(
          true,
          `LLM 기울기: ${s.llmTier === "load" ? "load(하중)" : "nominal(명목)"} (자기확신 ${(s.llmConfidence ?? 0).toFixed(2)})`,
          "구 Ollama 판정 이력(2026-09-24 은퇴) — 단일 판정 + 자기확신. 확률이 아니며 load/nominal 비교 점수도 아님",
        )}
    </span>
  );
}

/** 발췌 안 매칭 성 강조(07-18 — 어느 항목인지 즉답): 첫 등장을 금색 굵게. */
function ExcerptWithAnchor({ text, surname }: { text: string; surname?: string }) {
  if (!surname) return <>…{text}…</>;
  const idx = text.toLowerCase().indexOf(surname.toLowerCase());
  if (idx < 0) return <>…{text}…</>;
  return (
    <>
      …{text.slice(0, idx)}
      <strong style={{ color: GOLD }}>{text.slice(idx, idx + surname.length)}</strong>
      {text.slice(idx + surname.length)}…
    </>
  );
}

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const quoteBox = { fontSize: FS[0], color: "var(--muted)", paddingLeft: GAP.inner, borderLeft: `${BAR_W}px solid var(--border)`, lineHeight: 1.6 } as const;
const titleLink = { color: "var(--text)", fontWeight: 700, textDecoration: "none" } as const;

/**
 * LLM 인용 확인(verify.citation — 스펙 §7)이 이 쌍에 남긴 기록 한 줄. 없으면 null.
 *   llm 카드: 판정(같은 논문 → 승인 / 다른 논문 → 거절)과 사유.
 *   신원 카드: 못 정함의 사유 · 사람이 LLM 판정을 되돌린 쌍 · 판정하지 못한 쌍(답을 못 읽은 시도 수) — 그래서 사람 차례가 된 이유.
 */
export function citationLlmNote(it: CitationItem): string | null {
  const llm = it.signals.identityLlm;
  if (!llm) return null;
  const reason = llm.reason ? ` — ${llm.reason}` : "";
  if (it.kind === "llm") {
    if (llm.verdict === "same") return `LLM 판정: 같은 논문 → 승인${reason}`;
    if (llm.verdict === "different") return `LLM 판정: 다른 논문 → 거절${reason}`;
    return null;
  }
  if (it.kind !== "identity") return null;
  if (llm.overruled) return "LLM 판정을 되돌린 쌍 — LLM은 다시 묻지 않는다";
  if (llm.verdict === "unsure") return `LLM이 못 정함${reason}`;
  if (llm.verdict == null && typeof llm.attempts === "number" && llm.attempts > 0) return `LLM이 판정하지 못했다(시도 ${llm.attempts}회)`;
  return null;
}

/** 신원 근거 — 좌 PDF 발췌 · 우 서재 서지 · 아래 매칭 근거 칩 · LLM 기록 한 줄. citing 제목은 허브 링크(발췌가 애매하면 참고문헌 탭에서 원문 확인). */
function IdentityEvidence({ it, from }: { it: CitationItem; from: string }) {
  const ev = it.signals.matchEvidence;
  const llmNote = citationLlmNote(it);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
      {llmNote && <p style={{ ...mutedLine, color: "var(--text)" }}>{llmNote}</p>}
      <p style={mutedLine}>
        <Link href={withFrom(`/papers/${it.citingId}`, from)} style={titleLink}>{it.citingTitle}</Link>의 참고문헌 항목
      </p>
      {/* 두 칸 — 칸 최소 폭은 COL_MIN_W(좁으면 한 칸으로 접힌다) */}
      <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${COL_MIN_W}px), 1fr))`, gap: GAP.block }}>
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <span style={fieldLabel}>PDF 참고문헌 발췌</span>
          <div style={quoteBox}>
            {it.signals.excerpt ? <ExcerptWithAnchor text={it.signals.excerpt} surname={ev?.surname} /> : "(발췌 없음)"}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <span style={fieldLabel}>서재의 이 논문</span>
          <div style={{ fontSize: FS[0], lineHeight: 1.5 }}>
            <Link href={withFrom(`/papers/${it.citedId}`, from)} style={titleLink}>{it.citedTitle}</Link>
            <div style={{ color: "var(--muted)" }}>
              {it.citedFirstAuthor
                ? `${it.citedFirstAuthor}${it.citedAuthorCount > 1 ? ` 외 ${it.citedAuthorCount - 1}` : ""}`
                : null}
              {it.citedYear && (
                <span title="DB 연도는 arXiv 게시 기준 — 발췌의 게재판 표기는 1년 늦을 수 있음(연도만 다르면 불일치가 아님)">
                  {it.citedFirstAuthor ? " · " : ""}{it.citedYear}(arXiv 기준)
                </span>
              )}
              {it.citedArxivId && (
                <>
                  {" · "}
                  <a href={`https://arxiv.org/abs/${it.citedArxivId}`} target="_blank" rel="noreferrer" style={{ color: "var(--link)" }}>
                    arXiv {it.citedArxivId} ↗
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      {ev ? (
        <span style={{ display: "inline-flex", gap: GAP.inner, flexWrap: "wrap" }}>
          {chip(true, `성 ${ev.surname}`, "발췌 항목 창에서 1저자 성 일치(단어 경계)")}
          {chip(true, `연도 ${ev.year}`, "같은 항목 창 안에서 연도 일치(arXiv 기준 — 게재판 표기는 +1년일 수 있음)")}
          {chip(true, `제목 토큰 ${ev.titleTokensHit}/${ev.titleTokensTotal}`, "제목 단어(4자+) 중 항목 창에서 4자 접두 일치(OCR 관용)한 수 — 70%+면 후보 성립. 원단어 눈셈과 다를 수 있음")}
        </span>
      ) : (
        <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>매칭 근거 미기록 — 다음 재구축에서 채워짐</span>
      )}
    </div>
  );
}

/** 중요도 근거 — 인용 쌍 · 신호 칩 · 본문 멘션 문장(점수가 아니라 증거 자체, 07-18). LLM 칩은 구 judge 이력 행에만 뜬다. */
function ImportanceEvidence({ it, from }: { it: CitationItem; from: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <div style={{ fontSize: FS[0], lineHeight: 1.5 }}>
        <Link href={withFrom(`/papers/${it.citingId}`, from)} style={titleLink}>{it.citingTitle}</Link>{" "}
        <span style={{ color: "var(--muted)" }}>→ 인용 →</span>{" "}
        <Link href={withFrom(`/papers/${it.citedId}`, from)} style={{ ...titleLink, fontWeight: 400 }}>{it.citedTitle}</Link>
      </div>
      <EvidenceChips s={it.signals} />
      {it.mentions.length > 0 ? (
        <ul style={{ ...quoteBox, margin: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: GAP.inner }}>
          {it.mentions.map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      ) : (
        <p style={mutedLine}>본문 등장 문장 없음(참고문헌 목록에만 존재) — 명목의 전형적 형태입니다.</p>
      )}
      <p style={{ ...mutedLine, fontSize: FS_BADGE }}>
        <span style={{ color: GOLD }}>load(하중)</span> = 실제로 이 인용에 기대는 것(방법 차용·베이스라인·의존) → 지도에 잉크 간선 ·{" "}
        nominal(명목) = 지나가는 언급·배경 → 연결은 유지되나 잉크 없음. 두지 않으면 명목으로 남는다.
      </p>
    </div>
  );
}

const short = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** 판정 POST → 무대 결정 보고. 성공 요약은 "인용하는 논문 → 인용된 논문 판정". 되돌리기 = 판정 전 상태로(undo API). */
async function decide(it: CitationItem, body: { approve: boolean } | { tier: "load" | "nominal" }, verdict: string): Promise<StageResult> {
  const r = await apiCall("/api/reconcile", "POST", { citingId: it.citingId, citedId: it.citedId, ...body });
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true,
    summary: `${short(it.citingTitle)} → ${short(it.citedTitle)} · ${verdict}`,
    undo: async (): Promise<UndoResult> => {
      const u = await apiCall("/api/reconcile/undo", "POST", { citingId: it.citingId, citedId: it.citedId });
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

/** LLM 판정 취소(scope=llm 카드의 유일한 행동) — 기존 undo. 최근 결정 줄의 되돌리기 = 같은 판정을 사람 판정으로 다시 낸다
 *  (되돌린 쌍은 pending이라 /api/reconcile가 받는다 — 그 판정은 사람 판정이라 LLM 목록에는 다시 서지 않는다). */
async function undoLlm(it: CitationItem): Promise<StageResult> {
  const r = await apiCall("/api/reconcile/undo", "POST", { citingId: it.citingId, citedId: it.citedId });
  if (!r.ok) return { ok: false, error: r.error };
  const approve = it.signals.identityLlm?.verdict === "same";
  return {
    ok: true,
    summary: `${short(it.citingTitle)} → ${short(it.citedTitle)} · LLM 판정 되돌림(인용 확인으로)`,
    undo: async (): Promise<UndoResult> => {
      const u = await apiCall("/api/reconcile", "POST", { citingId: it.citingId, citedId: it.citedId, approve });
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

function actions(it: CitationItem): StageAction[] {
  if (it.kind === "llm") {
    return [{ label: "LLM 판정 취소", title: "판정 전(대기)으로 — LLM은 이 쌍을 다시 묻지 않고 인용 확인(사람)으로 보낸다", run: () => undoLlm(it) }];
  }
  if (it.kind === "identity") {
    return [
      { label: "맞다", title: "승인 — 지도에 인용 선이 생기고 서재 내 피인용 수에 든다", run: () => decide(it, { approve: true }, "맞다") },
      { label: "아니다", title: "거절 — 이 매칭은 재구축이 다시 만들지 않는다", run: () => decide(it, { approve: false }, "아니다") },
    ];
  }
  return [
    { label: "load(하중)", title: "이 인용에 실제로 기대고 있다(방법 차용·베이스라인·의존) — 지도에 잉크 간선", run: () => decide(it, { tier: "load" }, "하중") },
    { label: "nominal(명목)", title: "지나가는 언급·배경 — 연결은 유지되나 지도 잉크 없음", run: () => decide(it, { tier: "nominal" }, "명목") },
  ];
}

export const citationCard: StreamCard<CitationItem> = {
  // 인용 쌍 — 흐름 안에서 유일, 재조회 뒤에도 같다. LLM 판정 카드(scope=llm)는 `llm|` 접두: 같은 흐름 키의 무대 숨김(방문 동안 남는다)이
  // 두 덱 사이에서 겹치면, 여기서 취소한 쌍이 대기 목록으로 가도 숨김에 걸려 보이지 않는다.
  idOf: (it) => `${it.kind === "llm" ? "llm|" : ""}${it.citingId}|${it.citedId}`,
  label: (it) => `${short(it.citingTitle)} → ${short(it.citedTitle)}`,
  question: (it) =>
    it.kind === "identity" ? STREAM_META.citation.question
      : it.kind === "llm" ? "LLM의 이 판정이 맞는가?"
      : "이 인용은 하중인가 명목인가?",
  tag: (it) =>
    it.kind === "importance" ? "인용 중요도 — 선택(대기 수에 넣지 않음)"
      : it.kind === "llm" ? "LLM 판정 — 선택(대기 수에 넣지 않음)"
      : null,
  optional: (it) => it.kind !== "identity", // 중요도는 로더가 신원 카드 뒤에 싣고, LLM 판정은 scope=llm 덱 전부다
  optionalTrailing: (it) => it.kind === "importance", // 같은 덱 — 신원 0건이면 무대가 위에 "진행할 목록 없음"(scope=llm은 page가 위 줄을 그린다)
  actions,
  Evidence: ({ item, from }) =>
    item.kind === "importance" ? <ImportanceEvidence it={item} from={from} /> : <IdentityEvidence it={item} from={from} />,
};
