"use client";

// 인용 확인(07-18 개편 — 구 "인용 대사/대조/재검토" 명칭 통일 + 사용자 "근거 알아보기 힘듦" 해소):
//   pending은 성격이 다른 두 질문이라 섹션 분리 —
//   A) 신원 확인(matchKey=fuzzy): 3층 퍼지 매칭 — "이 참고문헌 항목이 정말 그 논문인가?" 발췌 대조.
//   B) 성격 판정(규칙 미판정 — status auto ∧ needsLlm): 하중 신호 0·명목 증거 0이라 규칙이 못 정한 쌍. 기본은 nominal(잉크 없음)이고
//      사람이 원하면 load로 올린다(선택 — 뱃지 총량 밖). 구 Ollama judge의 저확신 승격 경로는 2026-09-24 은퇴. — "하중인가 명목인가?"
//   근거 칩 — B(성격)는 카드 체크리스트와 동일 공식 용어(Highly Influential·Methods·Mentions)+빗변·LLM,
//   A(신원)는 3층 매칭 근거(성·연도·제목 토큰 — detect FuzzyEvidence, 07-18 대조 UI).

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeckKeys } from "@/app/journey/journey-keys";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import OpsNextQueue from "@/app/ops-next-queue";
import { apiCall } from "@/app/api-call";
import { isStrongMention, mentionSuffix, MENTION_STRONG_COUNT } from "@/citations/tier";

type Signals = {
  matchKey?: string; excerpt?: string;
  influential?: boolean; intents?: string[]; mentionCount?: number; sections?: string[];
  triangleImplied?: boolean;
  llmJudged?: boolean; llmTier?: "load" | "nominal"; llmConfidence?: number;
  // 3층 퍼지 매칭 근거(07-18 대조 UI) — 매처가 "왜 같은 논문이라 봤는지"
  matchEvidence?: { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };
};
type Item = {
  citingId: string; citedId: string; citingTitle: string; citedTitle: string;
  citedArxivId?: string | null; citedYear?: string | null;
  citedFirstAuthor?: string | null; citedAuthorCount?: number;
  mentions?: string[]; // 본문 멘션 문장(최대 3) — B 판단 재료(07-18)
  /** pending = 신원 질문(A) · auto = 성격 질문(B, 규칙 미판정) — 2026-09-24 GET이 싣는다. */
  status?: "pending" | "auto";
  signals: Signals;
};

const GOLD = "var(--accent-gold)";

function chip(on: boolean, label: string, title?: string) {
  return (
    <span
      key={label}
      title={title}
      style={{
        fontSize: 10, borderRadius: 6, padding: "0 5px", lineHeight: "16px", whiteSpace: "nowrap",
        border: `1px solid ${on ? "#6a5a2a" : "var(--border)"}`,
        color: on ? GOLD : "var(--muted)", opacity: on ? 1 : 0.45,
      }}
    >
      {on ? "✓" : "·"} {label}
    </span>
  );
}

/** 대사 신호 3종 + 빗변 + LLM 판정 — signals에 이미 전부 있다(§2.2). 화면만 못 보여주고 있었다. */
function EvidenceChips({ s }: { s: Signals }) {
  const strongMention = isStrongMention(s.sections ?? [], s.mentionCount ?? 0); // tier.ts 한 벌(audit A32)
  const sec = mentionSuffix(s.sections ?? []);
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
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

/** 발췌 안 매칭 성 강조(07-18 사용자 — 어느 항목인지 즉답): 첫 등장을 금색 굵게. */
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

/** 신원 확인 카드(07-18 대조 UI) — 질문은 하나: "이 참고문헌 항목 = 이 논문인가?"
 * 좌 = PDF 발췌(항목 경계 절단 — 번호 토큰 포함) · 우 = 서재 서지(저자·연도·arXiv 원문 링크) ·
 * 하단 = 매칭 근거 칩. 발췌의 매칭 성은 금색 강조 — 어느 항목을 말하는지 즉답. */
type PrimaryRef = RefObject<HTMLButtonElement | null>;

function IdentityCard({ it, onDecide, primaryRef }: { it: Item; onDecide: (it: Item, approve: boolean) => void; primaryRef?: PrimaryRef }) {
  const ev = it.signals.matchEvidence;
  return (
    <article style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8, lineHeight: 1.5 }}>
        {/* citing 허브 링크(07-18 리뷰) — 발췌가 없거나 애매하면 참고문헌 탭에서 원문 확인 */}
        <Link href={withFrom(`/papers/${it.citingId}`, "/reconcile")} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none" }}>
          {it.citingTitle}
        </Link>
        의 참고문헌 항목이 아래 논문인가?
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
        <div>
          <div style={{ fontSize: 10, color: "var(--muted)", marginBottom: 4 }}>PDF 참고문헌 발췌</div>
          <div style={{ fontSize: 12, color: "var(--muted)", paddingLeft: 10, borderLeft: "2px solid var(--border)", lineHeight: 1.6 }}>
            {it.signals.excerpt ? <ExcerptWithAnchor text={it.signals.excerpt} surname={ev?.surname} /> : "(발췌 없음)"}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 10, color: "var(--muted)", marginBottom: 4 }}>서재의 이 논문</div>
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>
            <Link href={withFrom(`/papers/${it.citedId}`, "/reconcile")} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none" }}>
              {it.citedTitle}
            </Link>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
              {it.citedFirstAuthor
                ? `${it.citedFirstAuthor}${(it.citedAuthorCount ?? 0) > 1 ? ` 외 ${(it.citedAuthorCount ?? 1) - 1}` : ""}`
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
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        {ev ? (
          <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
            {chip(true, `성 ${ev.surname}`, "발췌 항목 창에서 1저자 성 일치(단어 경계)")}
            {chip(true, `연도 ${ev.year}`, "같은 항목 창 안에서 연도 일치(arXiv 기준 — 게재판 표기는 +1년일 수 있음)")}
            {chip(true, `제목 토큰 ${ev.titleTokensHit}/${ev.titleTokensTotal}`, "제목 단어(4자+) 중 항목 창에서 4자 접두 일치(OCR 관용)한 수 — 70%+면 후보 성립. 원단어 눈셈과 다를 수 있음")}
          </span>
        ) : (
          <span style={{ fontSize: 11, color: "var(--muted)" }}>매칭 근거 미기록 — 다음 재구축에서 채워짐</span>
        )}
        {/* W1-C17: 무스타일 네이티브 버튼 → 기존 버튼 문법(navBtn — venues/confirm btn과 동형) 적용 */}
        <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8 }}>
          <button ref={primaryRef} style={{ ...navBtn(false), fontWeight: 600 }} onClick={() => onDecide(it, true)}>승인</button>
          <button style={navBtn(false)} onClick={() => onDecide(it, false)}>거절</button>
        </span>
      </div>
    </article>
  );
}

/** 성격 판정 카드(B) — 질문이 "하중인가 명목인가"이므로 답 버튼도 그 둘(07-18 사용자 발각:
 * 구 승인/거절 재사용은 거절이 실존 간선을 파괴하는 함정이었다 — 신원은 certain이라 연결 부정 없음).
 * LLM 칩은 구 judge 잡(2026-09-24 은퇴)이 남긴 이력 행에만 뜬다 — 수치는 확률이 아니라 자기확신. */
function NatureCard({ it, onTier, primaryRef }: { it: Item; onTier: (it: Item, tier: "load" | "nominal") => void; primaryRef?: PrimaryRef }) {
  return (
    <article style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ lineHeight: 1.5 }}>
        <Link href={withFrom(`/papers/${it.citingId}`, "/reconcile")} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none" }}>
          {it.citingTitle}
        </Link>{" "}
        <span style={{ color: "var(--muted)" }}>→ 인용 →</span>{" "}
        <Link href={withFrom(`/papers/${it.citedId}`, "/reconcile")} style={{ color: "var(--text)", textDecoration: "none" }}>
          {it.citedTitle}
        </Link>
      </div>
      <div style={{ margin: "6px 0" }}>
        <EvidenceChips s={it.signals} />
      </div>
      {/* 판단 재료(07-18 사용자): 점수 하나 더가 아니라 모델이 봤던 증거(본문 문장) 자체를 노출 */}
      {(it.mentions?.length ?? 0) > 0 ? (
        <ul style={{ margin: "6px 0", paddingLeft: 10, listStyle: "none", borderLeft: "2px solid var(--border)", display: "flex", flexDirection: "column", gap: 4 }}>
          {it.mentions!.map((m, i) => (
            <li key={i} style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.6 }}>{m}</li>
          ))}
        </ul>
      ) : (
        <div style={{ fontSize: 11, color: "var(--muted)", margin: "6px 0" }}>
          본문 등장 문장 없음(참고문헌 목록에만 존재) — 명목의 전형적 형태입니다.
        </div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        {/* W1-C17: 무스타일 네이티브 버튼 → 기존 버튼 문법 적용(승인/거절과 동일 규칙) */}
        <button ref={primaryRef} style={{ ...navBtn(false), fontWeight: 600 }} onClick={() => onTier(it, "load")} title="이 인용에 실제로 기대고 있다(방법 차용·베이스라인·의존) — 지도에 잉크 간선">
          load(하중)으로 확정
        </button>
        <button style={navBtn(false)} onClick={() => onTier(it, "nominal")} title="지나가는 언급·배경 — 연결은 유지되나 지도 잉크 없음">
          nominal(명목)으로 확정
        </button>
      </div>
    </article>
  );
}

const keyOf = (it: Item) => `${it.citingId}|${it.citedId}`;
// 신원 덱 = pending(3층 퍼지 + 2026-09-24 짧은 제목 probable). 구 판정(matchKey === "fuzzy")은 짧은 제목 행을 성격 덱으로 흘렸다.
const isIdentity = (it: Item) => it.status === "pending" || (it.status == null && it.signals.matchKey === "fuzzy");

const navBtn = (disabled: boolean): React.CSSProperties => ({
  fontSize: 13, padding: "0.25rem 0.7rem", borderRadius: 6,
  border: "1px solid var(--border)", background: "var(--surface)",
  color: disabled ? "var(--muted)" : "var(--text)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
});

/** 한 종류(신원 또는 성격)의 독립 카드 스택 — 한 건만 크게, 판단 즉시 다음. 종류마다 자기 cursor.
 * 신원·성격은 질문이 서로 달라 각각 독립 덱으로(07-19 사용자 — 다음 버튼으로 넘나들 필요 없게). */
// 키(감사 B5 A110 — 인박스 한 편 모드와 같은 useDeckKeys): 두 덱 중 keysActive인 한 덱만 j/k/Enter/Esc를 받는다.
// Enter = 그 카드의 굵은 판단 버튼(신원 [승인] · 성격 [load]) — 버튼·링크·입력에 포커스가 있으면 그 요소에 맡긴다.
function Deck({ title, desc, items, renderCard, keysActive, enterLabel, onExit }: {
  title: React.ReactNode;
  desc: React.ReactNode;
  items: Item[];
  renderCard: (it: Item, idx: number, primaryRef: PrimaryRef) => React.ReactNode;
  keysActive: boolean;
  enterLabel: string;
  onExit: () => void;
}) {
  const [cursor, setCursor] = useState(0);
  const total = items.length;
  const idx = Math.min(cursor, Math.max(0, total - 1)); // 제거로 total 줄면 자동 클램프
  const current = items[idx];
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  useDeckKeys({
    active: keysActive && total > 0,
    onNext: () => setCursor(Math.min(idx + 1, total - 1)),
    onPrev: () => setCursor(Math.max(idx - 1, 0)),
    primaryRef,
    onExit,
  });

  return (
    <section style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "0 0 4px" }}>
        <div>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
          {total > 0 && <span style={{ fontSize: 13, color: "var(--muted)", marginLeft: 8 }}>{idx + 1} / {total}</span>}
        </div>
        {total > 1 && (
          <div style={{ display: "flex", gap: 6 }}>
            <button style={navBtn(idx <= 0)} disabled={idx <= 0} onClick={() => setCursor(idx - 1)}>← 이전</button>
            <button style={navBtn(idx >= total - 1)} disabled={idx >= total - 1} onClick={() => setCursor(idx + 1)}>다음 →</button>
          </div>
        )}
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 12px", lineHeight: 1.6 }}>{desc}</div>
      {keysActive && total > 0 && (
        <div style={{ fontSize: 12, color: "var(--muted)", margin: "-6px 0 10px" }}>키: j 다음 · k 이전 · Enter {enterLabel} · Esc 나가기</div>
      )}
      {total === 0 ? <p style={{ fontSize: 13, color: "var(--muted)" }}>대기 중인 확인이 없습니다 — 모두 처리했습니다.</p> : current ? renderCard(current, idx, primaryRef) : null}
    </section>
  );
}

export default function ReconcilePage() {
  // W2-1(?from= 규약): 발신처(서재·홈·상태 등)로 1단계 복귀 — 무효/부재면 /status 폴백(감사 B5 A93 — 운영 덱 통일, 구 서재).
  //   마운트 후 window 1회 시딩(graph3 ?h= 패턴) — useSearchParams의 Suspense 경계 요구 회피.
  const [back, setBack] = useState("/status");
  useEffect(() => {
    setBack(backTarget(new URLSearchParams(window.location.search).get("from"), "/status"));
  }, []);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null); // 판단 POST 실패 한 줄(audit A31)
  const load = () => {
    setError(false);
    // 비-200(500 {error})은 "대기 없음"이 아니라 오류다(audit A30).
    apiCall<Item[]>("/api/reconcile", "GET").then((r) => (r.ok ? setItems(r.data) : setError(true)));
  };
  useEffect(() => { load(); }, []);

  // 판단 즉시 로컬에서 그 건을 제거(낙관적 — 리로드 없이 다음 건이 자리에). 원본 items에서 제거하므로 두 덱이
  // 같은 소스를 공유. POST가 실패하면 서버 목록을 다시 읽어 그 카드를 되돌리고 한 줄로 알린다(audit A31 —
  // 구: .catch(()=>{})로 삼켜 판단이 사라진 것처럼 보였다).
  const remove = (it: Item) => setItems((prev) => (prev ? prev.filter((x) => keyOf(x) !== keyOf(it)) : prev));
  const post = async (it: Item, body: Record<string, unknown>) => {
    remove(it);
    setSaveError(null);
    const r = await apiCall("/api/reconcile", "POST", { citingId: it.citingId, citedId: it.citedId, ...body });
    if (!r.ok) {
      setSaveError(`저장 실패 — 카드를 되돌렸습니다(${r.error})`);
      load();
    }
  };

  const decide = (it: Item, approve: boolean) => post(it, { approve });
  // 성격 확정(B — 07-18 결정 2형): 연결은 유지, 티어만 사람 판정(userTier — 재구축도 존중).
  const decideTier = (it: Item, tier: "load" | "nominal") => post(it, { tier });

  const router = useRouter();
  const exit = () => router.push(back); // Esc = 백링크 목적지로(덱 공용 키)
  const list = items ?? [];
  const identity = list.filter(isIdentity);
  const nature = list.filter((i) => !isIdentity(i));

  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 3라운드: 전역 nav가 보이는 화면 — nav 탭 맨 경로 복귀는 중복이라 숨김(규약 2를 백링크에도). */}
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가) — 구 "인용 확인 + 영문 부기"를 단일 원천으로. */}
      <h1 style={{ marginTop: 0 }}>{tFull("citationReview")}</h1>
      {saveError && <p style={{ color: "var(--err)", fontSize: 13 }}>{saveError}</p>}
      {error ? (
        <p style={{ color: "var(--err)" }}>
          목록을 불러오지 못했습니다.{" "}
          <button onClick={load} style={navBtn(false)}>다시 불러오기</button>
        </p>
      )
        : items === null ? <p>불러오는 중…</p>
        : list.length === 0 ? (
          // W2-2(구 W1-A7 대체): 빈 덱 → 잔량 있는 다음 덱으로 순환, 전부 0이면 "← 운영 상태로"만.
          <p>
            대기 중인 확인이 없습니다 — 모두 처리했습니다.{" "}
            <OpsNextQueue currentHref="/reconcile" />
          </p>
        )
        : (
        <>
          {/* 신원(A)·성격(B)은 질문이 달라 각각 독립 덱(위/아래). 한 건씩 집중 판단. */}
          <Deck
            // W1-B12: 한글 주·영문 부 — 페이지 h1("인용 확인 Citation Review")과 병기 순서 통일.
            title={<>참고문헌 매칭 <span style={{ fontWeight: 400, color: "var(--muted)" }}>Reference Matching</span></>}
            desc={<>참고문헌 문자열을 서재의 논문에 퍼지(3층)로 매칭했거나, 두 단어 이하 짧은 제목이 다른 항목 안에서 일치한 후보 — <strong style={{ color: "var(--text)" }}>이 인용이 정말 그 논문인가?</strong> 발췌를 대조해 승인(지도 간선 반영)·거절(영구 억제). 판단하면 다음 건으로.</>}
            items={identity}
            renderCard={(it, _i, ref) => <IdentityCard key={keyOf(it)} it={it} onDecide={decide} primaryRef={ref} />}
            keysActive={identity.length > 0}
            enterLabel="승인"
            onExit={exit}
          />
          <Deck
            title={<>인용 중요도 <span style={{ fontWeight: 400, color: "var(--muted)" }}>Citation Importance</span></>}
            desc={
              <>
                연결은 확실(arXiv/제목 확정)하되 본문 언급·S2 신호가 없어 규칙이 성격을 못 정한 인용 —
                {" "}<strong style={{ color: "var(--text)" }}>load(하중)인가 nominal(명목)인가?</strong> 두지 않으면 명목으로 남는다(선택 사항).
                <br />
                <span style={{ color: GOLD }}>load(하중)</span> = 실제로 이 인용에 기대는 것(방법 차용·베이스라인·의존) → 지도에 잉크 간선.
                {" "}<span style={{ color: "var(--muted)" }}>nominal(명목)</span> = 지나가는 언급·배경 → 연결은 유지되나 잉크 없음.
              </>
            }
            items={nature}
            renderCard={(it, _i, ref) => <NatureCard key={keyOf(it)} it={it} onTier={decideTier} primaryRef={ref} />}
            keysActive={identity.length === 0}
            enterLabel="load(하중)"
            onExit={exit}
          />
        </>
      )}
    </main>
  );
}
