"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { policySavePayload, shouldRunNow, type NoteRunPolicy } from "@/notes/run-policy";
import { requestRunNow, resumeRun, savePolicy, type PolicyPauseJson } from "@/notes/policy-client";

// F-2 §Task3 — "노트 배치 정책" 블록. 웹은 DB 한 행(note_run_policy)만 바꾸고, CLI 러너가 그것을
// 읽어 판단한다(OS 스케줄러는 손대지 않음 — §Plan Why). 2026-09-19(인박스 여정 §7·§8): 러너가 상주
// 데몬이 되면서 "지금 실행"은 다음 틱이 아니라 **즉시**가 됐고(문구는 T8, 실제 즉시화는 T9), 한도는
// 일반 실패와 갈라져 이 카드 맨 위의 일시정지 알림 + [재개]로 다뤄진다(blocked ≠ failed).

// 한도 3컬럼은 GET 응답에 늘 실리지만(서버 행 그대로) 옛 응답·초기화 직후를 견디도록 Partial이다.
type Policy = NoteRunPolicy & Partial<PolicyPauseJson> & { updatedAt?: string };

/** "지금 실행" 안내 한 원천(§7.10) — 버튼 title·안내문·누른 뒤 메시지가 같은 말을 해야 한다. */
export const RUN_NOW_HINT = "시간 창을 무시하고 즉시 1회 실행합니다(데몬이 떠 있으면 바로 시작)";

/**
 * 말미 안내문의 "지금 실행"은 … 절 — `RUN_NOW_HINT`의 서술어만 관형형으로 바꾼 **파생 문자열**이다.
 * JSX 안에 `.replace(...)`를 적어 두면 어미를 한 글자 잘못 떼어도("…실행라는") 상수만 보는 핀은
 * 통과한다 — 실제로 한 번 그렇게 났다. 파생을 여기 순수 함수로 꺼내 테스트가 결과 문장을 본다.
 *
 * T9: 상수 끝에 괄호 보충("(데몬이 떠 있으면 바로 시작)")이 붙어 `/합니다$/`가 더는 안 맞는다 —
 * 서술어 뒤에 괄호가 와도 잡도록 앞보기로 바꾼다. 안 고치면 치환이 조용히 통째로 빗나가
 * "…실행합니다(…)라는 요청입니다"가 된다(상수만 보는 핀은 그래도 초록이다 — 아래 헬퍼 핀이 잡는다).
 */
export function runNowHelpText(): string {
  return RUN_NOW_HINT.replace(/합니다(?=\(|$)/, "하라는 요청입니다");
}

/** ISO → "MM-DD HH:mm"(UTC 고정). 스탬프가 로캘·타임존을 타면 테스트가 못박을 수 없고, 사람이
 *  보는 값도 기기마다 달라진다. 값이 없거나 깨졌으면 "미상" — 지어내지 않는다(D10). */
export function pausedStamp(iso: string | null): string {
  if (!iso) return "미상";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "미상" : d.toISOString().slice(5, 16).replace("T", " ");
}

/**
 * 한도 일시정지 알림(§8.4) — 정책 카드 **맨 위**에 선다.
 *
 * 왜 상태 한 줄이 아니라 카드인가: "고장이 아니라 한도다"라는 사실과 "[재개] 한 번이면 이어진다"는
 * 출구가 같은 자리에 있어야 사람이 러너 로그를 뒤지지 않는다(D10 — 자동 재개가 없는 대신 출구가
 * 눈에 보여야 한다). props만 받는 이유는 테스트다(NotePolicy 본체는 useEffect fetch라 정적 렌더가
 * "불러오는 중"에서 멈춘다 — tests/home/note-policy-paused-render.test.tsx).
 */
export function PausedNotice(props: {
  pausedReason: string;
  pausedAt: string | null;
  resetAt: string | null;
  busy: boolean;
  onResume: () => void;
}) {
  return (
    <div style={{
      display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginBottom: 10,
      padding: "0.5rem 0.7rem", borderRadius: 8,
      border: "1px solid var(--accent-teal)", background: "var(--surface)",
    }}>
      <span style={{ fontSize: 13, color: "var(--text)" }}>
        한도로 일시정지 — {props.pausedReason} · {pausedStamp(props.pausedAt)}
        {" · "}재설정 예정 {pausedStamp(props.resetAt)} · 고장이 아닙니다
      </span>
      <button
        onClick={props.onResume}
        disabled={props.busy}
        title="일시정지를 풀고 러너를 깨웁니다(백로그부터 이어갑니다)"
        style={{
          fontSize: 12, padding: "0.3rem 0.8rem", borderRadius: 6,
          border: "1px solid var(--accent-teal)", background: "var(--surface)",
          color: "var(--accent-teal)", cursor: props.busy ? "default" : "pointer", fontWeight: 600,
        }}
      >
        재개
      </button>
    </div>
  );
}

const MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "기본(Opus)" },
  { value: "sonnet", label: "Sonnet" },
  { value: "opus", label: "Opus" },
];

/**
 * LLM 공급자 이중화(설계 §3)의 화면 어휘. 여기는 클라이언트 컴포넌트라 `@/db/schema`의 **값**을
 * import하면 drizzle이 브라우저 번들에 실린다(policy-client.ts와 같은 관례) — 그래서 옵션을 손으로
 * 적고, 스키마 어휘(LLM_PROVIDERS·CODEX_MODELS)와 갈라지지 않는 것은
 * tests/home/note-policy-options.test.ts가 집합 비교로 지킨다. 옵션을 고치면 그 테스트가 먼저 빨개진다.
 */
export const PROVIDER_OPTIONS: { value: string; label: string }[] = [
  { value: "claude", label: "claude (claude -p)" },
  { value: "codex", label: "codex (codex exec)" },
];

// ""(=null)이면 codex CLI에 모델을 넘기지 않고 기본(gpt-6-astra)을 쓴다.
export const CODEX_MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "기본(gpt-6-astra)" },
  { value: "gpt-6-astra", label: "gpt-6-astra" },
  { value: "gpt-5.6-sol", label: "gpt-5.6-sol" },
  { value: "gpt-5.5", label: "gpt-5.5" },
];

// claude -p --effort <level>. ""(=null)이면 플래그를 넘기지 않아 CLI 기본이 그대로 쓰인다.
const EFFORT_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "기본(CLI)" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "xhigh", label: "xhigh" },
  { value: "max", label: "max" },
];

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export default function NotePolicy() {
  const router = useRouter();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/notes/policy")
      .then((r) => r.json())
      .then((d: Policy) => setPolicy(d))
      .catch(() => setMsg("정책 로드 실패"))
      .finally(() => setLoading(false));
  }, []);

  async function save() {
    if (!policy || saving) return;
    setSaving(true);
    setMsg(null);
    try {
      // 본문 필드 목록은 아래 입력 컨트롤과 **별개 위치**라, 컨트롤만 늘리면 화면은 바뀌는데 저장이
      // 조용히 무시된다. 그래서 ① 목록은 policySavePayload 하나가 만들고(구조 테스트가 완전성을 지킨다)
      // ② 직렬화는 savePolicy 안에 갇혀 있다(인자 타입이 전 필드 필수라 손 나열은 tsc가 거절한다).
      // 여기서 fetch·JSON.stringify를 직접 쓰지 말 것 — 그 순간 두 장치가 다 무력해진다.
      const res = await savePolicy(policySavePayload(policy));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`저장 실패: ${data.error ?? res.status}`);
      } else {
        setPolicy(data);
        setMsg("저장했습니다.");
        router.refresh();
      }
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  async function runNow() {
    if (saving) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await requestRunNow();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`요청 실패: ${data.error ?? res.status}`);
      } else {
        setPolicy(data);
        setMsg(`${RUN_NOW_HINT} — 러너가 곧바로 받습니다.`);
      }
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  async function resume() {
    if (!policy || saving) return;
    setSaving(true);
    setMsg(null);
    const before = policy;
    // 낙관 갱신 — 누른 즉시 카드가 사라진다(응답이 오면 서버 값으로 덮고, 실패하면 되돌린다).
    setPolicy({ ...policy, pausedReason: null, pausedAt: null, resetAt: null });
    try {
      const res = await resumeRun();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPolicy(before);
        setMsg(`재개 실패: ${data.error ?? res.status}`);
      } else {
        setPolicy(data);
        setMsg("재개했습니다 — 러너가 백로그부터 이어갑니다.");
        router.refresh();
      }
    } catch (e) {
      setPolicy(before);
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p style={{ fontSize: 13, color: "var(--muted)" }}>정책 불러오는 중…</p>;
  if (!policy) return <p style={{ fontSize: 13, color: "var(--err)" }}>{msg ?? "정책을 불러올 수 없습니다"}</p>;

  const decision = shouldRunNow(policy, new Date());
  const statusLine = !policy.enabled
    ? "비활성"
    : decision.run
      ? "활성 · 즉시 처리 대기"
      : `활성 · 창 밖 대기(${decision.reason ?? ""})`;

  const inputStyle: React.CSSProperties = {
    padding: "0.25rem 0.4rem", fontSize: 13, background: "var(--bg, #0d1220)",
    border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
  };
  const labelStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };

  return (
    <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.7rem 0.8rem" }}>
      {policy.pausedReason && (
        <PausedNotice
          pausedReason={policy.pausedReason}
          pausedAt={policy.pausedAt ?? null}
          resetAt={policy.resetAt ?? null}
          busy={saving}
          onResume={resume}
        />
      )}
      <div style={{ fontSize: 13, color: "var(--text)", marginBottom: 10 }}>
        {statusLine} · 회당 {policy.limitPerRun}편
        {policy.enrichLimitPerRun > 0 ? ` · 개념 ${policy.enrichLimitPerRun}종` : " · 개념 보강 꺼짐"}
        {policy.verifyLimitPerRun > 0 ? ` · 검증 ${policy.verifyLimitPerRun}종` : " · 검증 꺼짐"}
        {" · "}{policy.windowStartHour}~{policy.windowEndHour}시
        {` · 공급자 ${policy.provider}${policy.fallback ? `(폴백 ${policy.provider === "claude" ? "codex" : "claude"})` : ""}`}
        {policy.provider === "codex" ? ` · ${policy.codexModel ?? "gpt-6-astra"}` : ""}
        {policy.model ? ` · ${policy.model}` : " · 기본(Opus)"}
        {policy.effort ? ` · effort ${policy.effort}` : " · effort 기본(CLI)"}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <label style={{ ...labelStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input
            type="checkbox"
            checked={policy.enabled}
            onChange={(e) => setPolicy({ ...policy, enabled: e.target.checked })}
          />
          활성
        </label>

        {/* 데몬은 이 숫자를 **라운드 캡**으로 쓴다(최종 리뷰 I-3) — 라운드가 끝나면 pump가 다시
            판정하고, 백로그가 남아 있으면 30초 안전망이 곧 다음 라운드를 연다. 그래서 작게 잡아도
            처리량이 아니라 "한 번에 훑는 덩어리"만 줄어든다(중간에 [끔]·[일시정지]가 더 빨리 든다). */}
        <label style={labelStyle}>
          라운드당 편수
          <input
            type="number"
            min={1}
            max={50}
            value={policy.limitPerRun}
            onChange={(e) => setPolicy({ ...policy, limitPerRun: Number(e.target.value) })}
            style={{ ...inputStyle, width: 64 }}
          />
        </label>

        {/* 개념 예산은 논문 예산과 **별개 숫자**다(단위가 개념·분야, 1종 = claude -p 1회 — 설계 §8).
            0이 허용 범위 안인 것이 중요하다: 기본이 0(끔)이라 올린 뒤 다시 끌 수 있어야 한다. */}
        <label style={labelStyle}>
          회당 개념 수
          <input
            type="number"
            min={0}
            max={50}
            value={policy.enrichLimitPerRun}
            onChange={(e) => setPolicy({ ...policy, enrichLimitPerRun: Number(e.target.value) })}
            style={{ ...inputStyle, width: 64 }}
          />
        </label>

        {/* 검증 예산(V 큐 — 신규 벤치마크 제안 자동 검증)도 별개 숫자다(단위가 제안 slug 1종,
            1종 = claude -p 1회 — 검증 라인 설계 §3). 0 허용이 중요한 것도 같다: 기본이 0(끔)이라
            올린 뒤 다시 끌 수 있어야 한다. */}
        <label style={labelStyle}>
          회당 검증(V)
          <input
            type="number"
            min={0}
            max={50}
            value={policy.verifyLimitPerRun}
            onChange={(e) => setPolicy({ ...policy, verifyLimitPerRun: Number(e.target.value) })}
            style={{ ...inputStyle, width: 64 }}
          />
        </label>

        <label style={labelStyle}>
          시작 시(포함)
          <select
            value={policy.windowStartHour}
            onChange={(e) => setPolicy({ ...policy, windowStartHour: Number(e.target.value) })}
            style={inputStyle}
          >
            {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
          </select>
        </label>

        <label style={labelStyle}>
          종료 시(제외)
          <select
            value={policy.windowEndHour}
            onChange={(e) => setPolicy({ ...policy, windowEndHour: Number(e.target.value) })}
            style={inputStyle}
          >
            {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
          </select>
        </label>

        {/* 공급자·폴백·codex 모델(설계 §3). model/effort와 자리를 나란히 두는 이유는 셋 다 "어떤
            LLM으로 도느냐"라서다 — model은 claude 전용, codex 모델은 codex 전용, effort는 공용. */}
        <label style={labelStyle}>
          공급자
          <select
            value={policy.provider}
            onChange={(e) => setPolicy({ ...policy, provider: e.target.value as Policy["provider"] })}
            style={inputStyle}
          >
            {PROVIDER_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>

        <label style={{ ...labelStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input
            type="checkbox"
            checked={policy.fallback}
            onChange={(e) => setPolicy({ ...policy, fallback: e.target.checked })}
          />
          폴백
        </label>

        <label style={labelStyle}>
          codex 모델
          <select
            value={policy.codexModel ?? ""}
            onChange={(e) => setPolicy({ ...policy, codexModel: e.target.value === "" ? null : e.target.value })}
            style={inputStyle}
          >
            {CODEX_MODEL_OPTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>

        <label style={labelStyle}>
          모델
          <select
            value={policy.model ?? ""}
            onChange={(e) => setPolicy({ ...policy, model: e.target.value === "" ? null : e.target.value })}
            style={inputStyle}
          >
            {MODEL_OPTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>

        <label style={labelStyle}>
          effort
          <select
            value={policy.effort ?? ""}
            onChange={(e) => setPolicy({ ...policy, effort: e.target.value === "" ? null : e.target.value })}
            style={inputStyle}
          >
            {EFFORT_OPTIONS.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
          </select>
        </label>

        <button
          onClick={save}
          disabled={saving}
          style={{ fontSize: 12, padding: "0.35rem 0.9rem", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: saving ? "default" : "pointer", fontWeight: 600 }}
        >
          저장
        </button>

        <button
          onClick={runNow}
          disabled={saving}
          title={RUN_NOW_HINT}
          style={{ fontSize: 12, padding: "0.35rem 0.9rem", borderRadius: 6, border: "1px solid var(--accent-teal)", background: "var(--surface)", color: "var(--accent-teal)", cursor: saving ? "default" : "pointer", fontWeight: 600 }}
        >
          지금 실행
        </button>
      </div>

      <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, marginBottom: 0 }}>
        "지금 실행"은 {runNowHelpText()} — 러너가 상주하며 곧바로 받습니다.
        시간 창은 <strong>개념 보강·검증에만</strong> 적용됩니다: note·suggest는 논문이 준비되는 대로 즉시, enrich·verify만 이 창 안에서 돕니다.
        라운드당 편수는 논문(노트 생성 → 연결 제안)이고 <strong>데몬은 라운드 사이에 다시 판정합니다</strong> — 백로그가 남으면 30초 뒤 다음 라운드가 이어갑니다(작게 잡아도 총 처리량은 줄지 않고, 중간에 끄거나 일시정지한 것이 더 빨리 반영됩니다).
        회당 개념 수는 개념·분야 페이지 보강, 회당 검증(V)은 신규 벤치마크 제안·저자 프로필·기관 승격/프로필
        자동 검증입니다 — 비용이 달라 숫자가 따로입니다(논문 1편 = LLM 2회, 개념·검증 1종 = 1회). 0이면 그 큐를 아예 돌리지 않습니다.
        공급자는 러너가 부를 CLI입니다(claude -p / codex exec). 폴백을 켜면 주 공급자 호출이 실패할 때 나머지 하나로 1회만 재시도합니다.
        "모델"은 claude 전용, "codex 모델"은 codex 전용이고 effort는 둘 다에 적용됩니다.
      </p>

      {msg && <div style={{ marginTop: 8, fontSize: 12, color: "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
