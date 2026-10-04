"use client";

// 출처(venue) 확정(07-20 — 인용 확인/reconcile 패턴 차용): 정본 미연결 논문을 카드 덱으로 하나씩 확정.
//   지금까지 논문 상세(허브)의 "정본 연결"로 일일이 들어가야 했던 것을 운영 흐름으로.
//   두 섹션(reconcile 신원/성격 분리와 동형, 07-20 사용자):
//     A) 게재처 미연결 — 원문 게재처 문자열이 있음. 자동 제안(원클릭) + 기존 전체 목록 드롭다운 + 신규/수기.
//     B) 미게재(arXiv) — 원문이 게재처가 아님(제안 불가). 드롭다운/수기로 "사실 이건 어디 실렸다"를 넣거나 그대로 둠.
//   확정은 기존 POST /api/venues/assign(assignVenueByUser, user 소스 우선순위 4) 재사용 → 지도 즉시 자동 반영.
//   제안·드롭다운·신규 선택은 바로 확정하지 않고 확인 단계를 거친다(07-20 — 특히 토큰 일치는 약한 매칭 오확정 방지).
//   연도 = 게재 연도(venueYear, '그 학회 몇 년 회차' — 논문마다 따로·발표 연도와 다를 수 있음). 발표 연도는
//   플레이스홀더 힌트로만 보이고, 확정값은 사용자 입력(빈칸이면 연도 없이 확정 — 허브 VenueConnect와 동등).
//   kind(학회/저널/워크숍)는 신규 생성 시만 지정(/venues 렌즈 유형 라벨용). 기존 선택 시 그 venue의 kind 자동 유지.

import { useEffect, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeckKeys } from "@/app/journey/journey-keys";
import { confirmStepKey } from "@/app/inbox/confirm-keys";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import OpsNextQueue from "@/app/ops-next-queue";
import { apiCall } from "@/app/api-call";

type Suggestion = { venueId: string; shortName: string; slug: string; match: "exact" | "prefix" | "token" };
type Item = { paperId: string; title: string | null; venueText: string; pubYear: number | null; suggestions: Suggestion[] };
type VenueOpt = { venueId: string; shortName: string };
type Deck = { unlinked: Item[]; unpublished: Item[]; allVenues: VenueOpt[] };
type AssignBody = { venueId?: string; create?: { shortName: string; kind?: string } };

const btn = (disabled: boolean): React.CSSProperties => ({
  fontSize: 13, padding: "0.25rem 0.7rem", borderRadius: 6,
  border: "1px solid var(--border)", background: "var(--surface)",
  color: disabled ? "var(--muted)" : "var(--text)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
});
const field: React.CSSProperties = { fontSize: 13, padding: "0.25rem 0.5rem", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" };

const MATCH_LABEL: Record<Suggestion["match"], string> = { exact: "정확 일치", prefix: "접두 일치", token: "토큰 일치" };

type PrimaryRef = RefObject<HTMLButtonElement | null>;

/** 확인 단계 — "○○로 확정?" + 게재 연도 입력 + 확정/취소. 연도를 여기서 받아 선택부에서 빠뜨릴 위험 제거(07-20).
 *  게재 연도(venueYear = '그 학회 몇 년 회차')는 발표 연도와 다를 수 있어 발표 연도는 플레이스홀더 힌트로만. */
function ConfirmStep({ it, pending, onConfirm, onCancel, primaryRef }: {
  it: Item; pending: { body: AssignBody; label: string };
  onConfirm: (it: Item, body: AssignBody, year: number | null) => void;
  onCancel: () => void;
  primaryRef?: PrimaryRef;
}) {
  const [year, setYear] = useState("");
  const y = (() => { const n = parseInt(year, 10); return Number.isInteger(n) && n > 1900 && n < 2100 ? n : null; })();
  return (
    <article style={{ border: "1px solid var(--accent-gold, #6a5a2a)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8, lineHeight: 1.5 }}>{it.title ?? "(제목 없음)"}</div>
      <div style={{ fontSize: 14, marginBottom: 12 }}>
        이 논문의 출처를 <strong style={{ color: "var(--text)" }}>{pending.label}{y != null ? ` ${y}` : ""}</strong>{" "}(으)로 확정할까요?
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 12 }}>
        <span style={{ fontSize: 10, color: "var(--muted)" }}>게재 연도</span>
        <input
          value={year}
          onChange={(e) => setYear(e.target.value)}
          placeholder={it.pubYear != null ? `${it.pubYear} (발표연도·확인 요)` : "선택(빈칸이면 연도 없이)"}
          title="그 학회/저널의 게재 회차 연도(발표 연도와 다를 수 있음). 빈칸이면 연도 없이 확정."
          style={{ ...field, width: 180 }}
          autoFocus
          onKeyDown={(e) => {
            const k = confirmStepKey(e.key, e.nativeEvent.isComposing);
            if (!k) return;
            e.preventDefault();
            if (k === "confirm") onConfirm(it, pending.body, y);
            else onCancel();
          }}
        />
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button ref={primaryRef} style={{ ...btn(false), fontWeight: 600 }} onClick={() => onConfirm(it, pending.body, y)}>확정</button>
        <button style={btn(false)} onClick={onCancel}>취소</button>
      </div>
    </article>
  );
}

/** 확정 카드 — 제안(원클릭) + 기존 전체 목록 드롭다운 + 신규 생성. 모두 확인 단계(ConfirmStep) 경유.
 *  선택부는 "무엇을 확정할지"만 고르고, 게재 연도는 확인 단계에서 입력(빠뜨림 방지). */
// primaryRef(감사 B5 A110 — 덱 공용 키의 Enter): 선택 단계에선 첫 제안 버튼, 확인 단계에선 [확정]. 제안이 없는 카드는 비어
// Enter가 아무 일도 하지 않는다(목록·새 출처는 입력이 필요해 대신 누를 기본값이 없다).
function ConfirmCard({ it, allVenues, onAssign, showSuggestions, primaryRef }: {
  it: Item; allVenues: VenueOpt[];
  onAssign: (it: Item, body: AssignBody, year: number | null) => void;
  showSuggestions: boolean;
  primaryRef?: PrimaryRef;
}) {
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  const [pick, setPick] = useState(""); // 드롭다운 선택 venueId
  const [pending, setPending] = useState<{ body: AssignBody; label: string } | null>(null);

  // 확인 대기: "○○로 확정?" + 게재 연도 입력(여기서 — 선택부에서 연도 빠뜨리고 확정하는 걸 방지, 07-20)
  //   + 확정/취소. 연도 state는 이 단계 지역(ConfirmStep) — 취소·전환 시 자동 초기화, 카드 전역 오염 없음.
  if (pending) {
    return <ConfirmStep it={it} pending={pending} onConfirm={onAssign} onCancel={() => setPending(null)} primaryRef={primaryRef} />;
  }

  return (
    <article style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6, lineHeight: 1.5 }}>
        <Link href={withFrom(`/papers/${it.paperId}`, "/venues/confirm")} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none" }}>
          {it.title ?? "(제목 없음)"}
        </Link>
      </div>
      {it.venueText ? (
        <div style={{ fontSize: 13, marginBottom: 10 }}>
          원문 출처{" "}
          <span style={{ color: "var(--text)", fontWeight: 600, borderLeft: "2px solid var(--border)", paddingLeft: 8 }}>{it.venueText}</span>
          {" "}— 어느 출처로 확정할까요?
        </div>
      ) : (
        <div style={{ fontSize: 13, marginBottom: 10, color: "var(--muted)" }}>
          출처 정보 없음(arXiv) — 실제 출처를 알면 아래에서 고르거나 입력해 확정하세요.
        </div>
      )}

      {/* 자동 매칭 제안(클릭 → 확인) — 게재처 문자열 섹션에서만 */}
      {showSuggestions && it.suggestions.length > 0 && (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 10, color: "var(--muted)", marginBottom: 4 }}>제안</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {it.suggestions.map((s, i) => (
              <button
                key={s.venueId}
                ref={i === 0 ? primaryRef : undefined}
                onClick={() => setPending({ body: { venueId: s.venueId }, label: s.shortName })}
                title={`${MATCH_LABEL[s.match]} (${s.slug}) — 클릭하면 확인 후 확정`}
                style={{ ...btn(false), display: "inline-flex", gap: 6, alignItems: "center" }}
              >
                <span style={{ fontWeight: 600 }}>{s.shortName}</span>
                <span style={{ fontSize: 10, color: "var(--muted)" }}>{MATCH_LABEL[s.match]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 기존 전체 목록 드롭다운(제안에 없어도 기존 출처 선택 — 중복 생성 방지) */}
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <span style={{ fontSize: 10, color: "var(--muted)" }}>기존 출처</span>
        <select value={pick} onChange={(e) => setPick(e.target.value)} style={field}>
          <option value="">목록에서 선택…</option>
          {allVenues.map((v) => <option key={v.venueId} value={v.venueId}>{v.shortName}</option>)}
        </select>
        {pick && (
          <button
            style={{ ...btn(false), fontWeight: 600 }}
            onClick={() => {
              const v = allVenues.find((x) => x.venueId === pick);
              setPending({ body: { venueId: pick }, label: v?.shortName ?? "선택 출처" });
            }}
          >선택 확정</button>
        )}
      </div>

      {/* 신규 생성(수기) — 클릭 → 확인. kind는 신규 생성 시만(기존 선택은 그 venue kind 유지) */}
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <span style={{ fontSize: 10, color: "var(--muted)" }}>새 출처</span>
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="약칭 (예: TMLR)" style={{ ...field, width: 150 }} />
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ ...field, fontSize: 12 }}>
          <option value="conference">학회</option>
          <option value="journal">저널</option>
          <option value="workshop">워크숍</option>
          <option value="other">기타</option>
        </select>
        <button
          style={btn(!newName.trim())}
          disabled={!newName.trim()}
          onClick={() => setPending({ body: { create: { shortName: newName.trim(), kind } }, label: newName.trim() })}
        >생성·확정</button>
      </div>
      {/* 게재 연도는 여기가 아니라 확인 단계(ConfirmStep)에서 입력 — 선택부에서 연도 빠뜨리고 확정하는 것 방지(07-20). */}
    </article>
  );
}

/** 카드 스택 — 한 건 크게, 확정 즉시 다음(reconcile Deck 동형). 섹션마다 자기 커서. */
function DeckView({ title, desc, items, allVenues, showSuggestions, onAssign, keysActive, onExit }: {
  title: React.ReactNode; desc: React.ReactNode; items: Item[]; allVenues: VenueOpt[]; showSuggestions: boolean;
  onAssign: (it: Item, body: AssignBody, year: number | null) => void;
  keysActive: boolean; onExit: () => void;
}) {
  const [cursor, setCursor] = useState(0);
  const total = items.length;
  const idx = Math.min(cursor, Math.max(0, total - 1)); // 제거로 total 줄면 자동 클램프
  const current = items[idx];
  // 덱 공용 키(감사 B5 A110 — 인박스·인용 확인과 같은 useDeckKeys). 두 섹션 중 keysActive인 한 곳만 받는다.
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
            <button style={btn(idx <= 0)} disabled={idx <= 0} onClick={() => setCursor(idx - 1)}>← 이전</button>
            <button style={btn(idx >= total - 1)} disabled={idx >= total - 1} onClick={() => setCursor(idx + 1)}>다음 →</button>
          </div>
        )}
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 12px", lineHeight: 1.6 }}>{desc}</div>
      {keysActive && total > 0 && (
        <div style={{ fontSize: 12, color: "var(--muted)", margin: "-6px 0 10px" }}>
          키: j 다음 · k 이전 · Enter {showSuggestions ? "첫 제안(확인 단계에선 확정)" : "확인 단계에서 확정"} · Esc 나가기(확인 단계에선 취소)
        </div>
      )}
      {total === 0 ? <p style={{ fontSize: 13, color: "var(--muted)" }}>없음 — 모두 처리했습니다.</p>
        : current ? <ConfirmCard key={current.paperId} it={current} allVenues={allVenues} onAssign={onAssign} showSuggestions={showSuggestions} primaryRef={primaryRef} /> : null}
    </section>
  );
}

export default function VenueConfirmPage() {
  // W2-1(?from= 규약): 발신처(상태·홈 등)로 1단계 복귀 — 무효/부재면 상태 폴백(기존 정적 백링크 유지).
  //   마운트 후 window 1회 시딩(graph3 ?h= 패턴) — useSearchParams의 Suspense 경계 요구 회피.
  const [back, setBack] = useState("/status");
  useEffect(() => {
    setBack(backTarget(new URLSearchParams(window.location.search).get("from"), "/status"));
  }, []);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [error, setError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null); // 확정 POST 실패 한 줄(audit A31)
  const load = () => {
    setError(false);
    // 비-200(500 {error})은 "확정할 것 없음"이 아니라 오류다(audit A30).
    apiCall<Partial<Deck>>("/api/venues/confirm", "GET").then((r) => {
      if (!r.ok) { setError(true); return; }
      const d = r.data;
      setDeck({ unlinked: d.unlinked ?? [], unpublished: d.unpublished ?? [], allVenues: d.allVenues ?? [] });
    });
  };
  useEffect(() => { load(); }, []);

  // 확정 즉시 로컬 제거(낙관적 — 리로드 없이 다음 건). 두 섹션 모두에서 제거(paperId 유일). POST가 실패하면
  // 서버 목록을 다시 읽어 그 카드를 되돌리고 한 줄로 알린다(audit A31 — 구: .catch(()=>{})로 삼켰다).
  const remove = (it: Item) => setDeck((prev) => prev ? {
    ...prev,
    unlinked: prev.unlinked.filter((x) => x.paperId !== it.paperId),
    unpublished: prev.unpublished.filter((x) => x.paperId !== it.paperId),
  } : prev);

  const assign = async (it: Item, body: AssignBody, year: number | null) => {
    remove(it);
    setSaveError(null);
    const r = await apiCall("/api/venues/assign", "POST", { paperId: it.paperId, ...body, year: year ?? undefined });
    if (!r.ok) {
      setSaveError(`확정 실패 — 카드를 되돌렸습니다(${r.error})`);
      load();
    }
  };

  const router = useRouter();
  const exit = () => router.push(back); // Esc = 백링크 목적지로(덱 공용 키)
  const total = deck ? deck.unlinked.length + deck.unpublished.length : 0;
  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 3라운드: nav 탭 맨 경로 복귀는 중복이라 숨김 — 기본 폴백 /status는 nav 밖이라 생존(탭이 못 하는 복귀). */}
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가) — 구 "출처 확정 + 영문 부기"를 단일 원천으로. */}
      <h1 style={{ marginTop: 0 }}>{tFull("venueConfirm")}</h1>
      {saveError && <p style={{ color: "var(--err)", fontSize: 13 }}>{saveError}</p>}
      {error ? (
        <p style={{ color: "var(--err)" }}>
          목록을 불러오지 못했습니다.{" "}
          <button onClick={load} style={btn(false)}>다시 불러오기</button>
        </p>
      )
        : deck === null ? <p>불러오는 중…</p>
        : total === 0 ? (
          // W2-2(구 W1-A7 대체): 빈 덱 → 잔량 있는 다음 덱으로 순환, 전부 0이면 "← 운영 상태로"만.
          <p>
            확정 대기 중인 출처가 없습니다 — 모두 처리했습니다.{" "}
            <OpsNextQueue currentHref="/venues/confirm" />
          </p>
        )
        : (
        <>
          <DeckView
            title={<>출처 미연결 <span style={{ fontWeight: 400, color: "var(--muted)" }}>Unlinked</span></>}
            desc={<>원문 출처 문자열은 있으나 정본 미연결 — <strong style={{ color: "var(--text)" }}>이 원문이 어느 출처인가?</strong> 제안·기존 목록·새 출처 중 고르면 확인 후 확정(지도 즉시 반영). 판단하면 다음 건으로.</>}
            items={deck.unlinked}
            allVenues={deck.allVenues}
            showSuggestions
            onAssign={assign}
            keysActive={deck.unlinked.length > 0}
            onExit={exit}
          />
          <DeckView
            title={<>미게재(arXiv) <span style={{ fontWeight: 400, color: "var(--muted)" }}>Unpublished</span></>}
            desc={<>출처 정보 없이 arXiv로만 남은 논문 — 대부분 그대로 두면 되지만, <strong style={{ color: "var(--text)" }}>실제로는 어딘가에 실렸다면</strong> 기존 목록에서 고르거나 새로 만들어 확정하세요. 자동 제안은 없습니다(원문이 출처 표기가 아니므로).</>}
            items={deck.unpublished}
            allVenues={deck.allVenues}
            showSuggestions={false}
            onAssign={assign}
            keysActive={deck.unlinked.length === 0}
            onExit={exit}
          />
        </>
      )}
    </main>
  );
}
