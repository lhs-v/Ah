"use client";

/**
 * /status/jobs 전역 LLM 정책 카드(스펙 §4 llm_policy · §6-2 · J3 "전역 한 벌 + 잡별 덮어쓰기").
 *
 * 왜 이 모양인가: 구 note-policy.tsx는 claude 모델·codex 모델·공용 effort를 한 줄에 다 펼쳐, codex를
 * 골라도 claude 모델 칸이 남았고 claude 어휘의 effort가 codex에 그대로 갔다(§1 실측). 새 표는 공급자별
 * 칸이 따로라(claude_model/effort · codex_model/effort) **고른 공급자의 두 칸만** 펼친다. 폴백을 켜면
 * 보조 공급자 칸이 "폴백용"으로 따라 펼친다 — 폴백 호출이 쓸 값을 숨기지 않는다(실제 답한 공급자·모델은
 * 이력에 남는다 — §3 끝).
 *
 * 조용한 시간 = 창(window_start~end) 밖. 창은 usesWindow 잡(배치·주기 LLM)만 지킨다 — 즉시 잡(노트·연결
 * 제안)·판정·수확은 창과 무관하다(레지스트리 usesWindow).
 *
 * 폼·fetch·오류 표시는 구 note-policy.tsx 관례 그대로(저장 중 비활성 · "저장 실패: {error}" · 성공 시
 * router.refresh()). 선택지는 @/jobs/llm-vocab PROVIDER_VOCAB(검증기와 한 벌, import 0 순수 모듈 — 클라 번들에
 * drizzle이 실리지 않는다), 시각·총량 칸 경계는 @/jobs/policy-bounds POLICY_BOUNDS(수정 라운드 1).
 * ProviderFields를 export하는 이유는 테스트다(PausedNotice와 같은 props-only 하위 컴포넌트 관례).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PROVIDER_VOCAB } from "@/jobs/llm-vocab";
import { POLICY_BOUNDS } from "@/jobs/policy-bounds";
import {
  PROVIDERS, llmPatchOf, otherOf, providerField, withProviderField,
  type LlmPolicyForm, type Provider,
} from "./labels";

const HOURS = Array.from(
  { length: POLICY_BOUNDS.hour.max - POLICY_BOUNDS.hour.min + 1 },
  (_, i) => POLICY_BOUNDS.hour.min + i,
);
const inputStyle: React.CSSProperties = {
  padding: "0.25rem 0.4rem", fontSize: 13, background: "var(--bg, #0d1220)",
  border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
};
const labelStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };

export function ProviderFields(props: {
  provider: Provider;
  role: "primary" | "fallback";
  model: string | null;
  effort: string | null;
  onChange: (field: "model" | "effort", value: string | null) => void;
}) {
  const o = PROVIDER_VOCAB[props.provider];
  const pick = (field: "model" | "effort") => (e: React.ChangeEvent<HTMLSelectElement>) =>
    props.onChange(field, e.target.value === "" ? null : e.target.value);
  return (
    <fieldset
      data-provider={props.provider}
      data-role={props.role}
      style={{
        border: "1px solid var(--border)", borderRadius: 6, padding: "0.35rem 0.6rem 0.5rem", margin: 0,
        display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end",
      }}
    >
      <legend style={{ fontSize: 12, padding: "0 4px", color: props.role === "fallback" ? "var(--muted)" : "var(--text)" }}>
        {props.provider}{props.role === "fallback" ? " — 폴백용" : ""}
      </legend>
      <label style={labelStyle}>
        모델
        <select name={`${props.provider}-model`} value={props.model ?? ""} onChange={pick("model")} style={inputStyle}>
          <option value="">기본(CLI)</option>
          {o.models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <label style={labelStyle}>
        effort
        <select name={`${props.provider}-effort`} value={props.effort ?? ""} onChange={pick("effort")} style={inputStyle}>
          <option value="">기본(CLI)</option>
          {o.efforts.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </label>
    </fieldset>
  );
}

export default function LlmPolicyCard(props: { initial: LlmPolicyForm }) {
  const router = useRouter();
  const [form, setForm] = useState<LlmPolicyForm>(props.initial);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    if (saving) return;
    setSaving(true);
    setMsg(null);
    try {
      // 본문은 llmPatchOf 한 곳이 9칸을 이름으로 나열한다 — 여기서 form을 통째로 직렬화하지 않는다.
      const res = await fetch("/api/jobs/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(llmPatchOf(form)),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`저장 실패: ${String((data as { error?: unknown }).error ?? res.status).slice(0, 160)}`);
      } else {
        setMsg("저장했습니다 — 데몬이 다음 판정부터 따릅니다.");
        router.refresh();
      }
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const fields = (p: Provider, role: "primary" | "fallback") => (
    <ProviderFields
      provider={p}
      role={role}
      model={providerField(form, p, "model")}
      effort={providerField(form, p, "effort")}
      onChange={(field, v) => setForm((f) => withProviderField(f, p, field, v))}
    />
  );

  return (
    <div style={{
      background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.7rem 0.8rem",
      display: "flex", flexDirection: "column", gap: 10,
    }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <label style={labelStyle}>
          공급자
          <select
            name="provider"
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value as Provider })}
            style={inputStyle}
          >
            {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label style={{ ...labelStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input
            type="checkbox"
            name="fallback"
            checked={form.fallback}
            onChange={(e) => setForm({ ...form, fallback: e.target.checked })}
          />
          폴백 — 주 공급자가 실패·한도면 보조 공급자로 1회 재시도
        </label>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {fields(form.provider, "primary")}
        {form.fallback && fields(otherOf(form.provider), "fallback")}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <span style={{ fontSize: 12, color: "var(--text)", alignSelf: "center" }}>조용한 시간</span>
        <label style={labelStyle}>
          배치 시작 시(포함)
          <select
            name="window-start"
            value={form.windowStartHour}
            onChange={(e) => setForm({ ...form, windowStartHour: Number(e.target.value) })}
            style={inputStyle}
          >
            {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
          </select>
        </label>
        <label style={labelStyle}>
          종료 시(제외)
          <select
            name="window-end"
            value={form.windowEndHour}
            onChange={(e) => setForm({ ...form, windowEndHour: Number(e.target.value) })}
            style={inputStyle}
          >
            {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
          </select>
        </label>
        <label style={labelStyle}>
          일일 총량(LLM 호출)
          <input
            type="number"
            name="daily-cap"
            min={POLICY_BOUNDS.dailyCap.min}
            max={POLICY_BOUNDS.dailyCap.max}
            step={1}
            placeholder="없음"
            value={form.dailyCap ?? ""}
            onChange={(e) => setForm({ ...form, dailyCap: e.target.value === "" ? null : Number(e.target.value) })}
            style={{ ...inputStyle, width: 80 }}
          />
        </label>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          style={{
            fontSize: 12, padding: "0.35rem 0.9rem", minHeight: 32, borderRadius: 6, border: "1px solid var(--border)",
            background: "var(--surface)", color: "var(--text)", cursor: saving ? "default" : "pointer", fontWeight: 600,
          }}
        >
          저장
        </button>
      </div>

      <p style={{ fontSize: 11, color: "var(--muted)", margin: 0 }}>
        창 밖이 조용한 시간입니다 — 배치·주기 LLM 잡(개념 보강·검증·큐레이션)은 쉬고, 노트·연결 제안(도착 즉시)과
        인용 판정·수확은 계속 돕니다. 시작=종료면 하루 종일. 일일 총량은 claude·codex 호출 합(자정 리셋)이고 비우면
        상한이 없습니다. 잡마다 다른 공급자·모델을 쓰려면 아래 잡 표에서 행을 펼쳐 &quot;다르게&quot;를 켜세요.
      </p>
      {msg && <div role="status" style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
