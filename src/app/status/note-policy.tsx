"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { policySavePayload, shouldRunNow, type NoteRunPolicy } from "@/notes/run-policy";
import { requestRunNow, savePolicy } from "@/notes/policy-client";

// F-2 §Task3 — "노트 배치 정책" 블록. 웹은 DB 한 행(note_run_policy)만 바꾸고, CLI 러너(60분 틱 —
// register-task.ps1 -IntervalMinutes 기본값·실등록 실측, S-Task B4 리뷰에서 35분 표류 정정)가
// 그것을 읽어 판단한다(OS 스케줄러는 손대지 않음 — §Plan Why). "지금 실행"은 즉시가 아니라 다음 틱에서
// 창을 무시하고 실행하는 플래그일 뿐 — UI가 정직하게 그렇게 표기한다.

type Policy = NoteRunPolicy & { updatedAt?: string };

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
        setMsg("다음 틱(최대 60분)에서 창을 무시하고 실행합니다 — 지금 바로 실행되는 것은 아닙니다.");
      }
    } catch (e) {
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
      ? "활성 · 다음 틱에서 실행 예정"
      : `활성 · 창 밖 대기(${decision.reason ?? ""})`;

  const inputStyle: React.CSSProperties = {
    padding: "0.25rem 0.4rem", fontSize: 13, background: "var(--bg, #0d1220)",
    border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
  };
  const labelStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };

  return (
    <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.7rem 0.8rem" }}>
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

        <label style={labelStyle}>
          회당 편수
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
          title="다음 틱(최대 60분)에서 창을 무시하고 실행합니다"
          style={{ fontSize: 12, padding: "0.35rem 0.9rem", borderRadius: 6, border: "1px solid var(--accent-teal)", background: "var(--surface)", color: "var(--accent-teal)", cursor: saving ? "default" : "pointer", fontWeight: 600 }}
        >
          지금 실행
        </button>
      </div>

      <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, marginBottom: 0 }}>
        "지금 실행"은 즉시 실행이 아니라 다음 스케줄 틱(최대 60분 후)에서 시간 창을 무시하고 1회 실행하라는 요청입니다.
        회당 편수는 논문(노트 생성 → 분류 제안), 회당 개념 수는 개념·분야 페이지 보강, 회당 검증(V)은 신규 벤치마크 제안·저자 프로필·기관 승격/프로필
        자동 검증입니다 — 비용이 달라 숫자가 따로입니다(논문 1편 = LLM 2회, 개념·검증 1종 = 1회). 0이면 그 큐를 아예 돌리지 않습니다.
        공급자는 러너가 부를 CLI입니다(claude -p / codex exec). 폴백을 켜면 주 공급자 호출이 실패할 때 나머지 하나로 1회만 재시도합니다.
        "모델"은 claude 전용, "codex 모델"은 codex 전용이고 effort는 둘 다에 적용됩니다.
      </p>

      {msg && <div style={{ marginTop: 8, fontSize: 12, color: "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
