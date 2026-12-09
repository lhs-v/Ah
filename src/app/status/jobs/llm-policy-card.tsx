"use client";

/**
 * /status/jobs 전역 LLM 정책 카드(스펙 §4 llm_policy · §6-2 · J3 "전역 한 벌 + 잡별 덮어쓰기").
 *
 * 왜 이 모양인가: 구 노트 정책 카드는 claude 모델·codex 모델·공용 effort를 한 줄에 다 펼쳐, codex를
 * 골라도 claude 모델 칸이 남았고 claude 어휘의 effort가 codex에 그대로 갔다(§1 실측). 새 표는 공급자별
 * 칸이 따로라(claude_model/effort · codex_model/effort · agy_model/effort) **고른 공급자의 두 칸만** 펼친다. 폴백 공급자를 고르면
 * 그 공급자 칸도 따라 펼친다 — 두 칸의 쓰임은 같다: 호출 종류마다 저장소 추천값을 먼저 따르므로(src/jobs/policy.ts — 호출 종류 설계 §5)
 * 이 칸은 추천값이 없는 종류가 쓰는 값이고, "큰 모델로 다시"가 그 공급자의 큰 모델로 물을 때의 값이며, 잡의 "다르게"에서 한 칸만 채운 묶음의 빈 칸도 이 칸을 쓴다. 폴백 호출만의 값이 아니다
 * (실제 답한 공급자·모델은 이력에 남는다 — §3 끝). legend가 그 쓰임을 말한다(SLOT_USE).
 *
 * 조용한 시간 = 창(window_start~end) 밖. 창은 usesWindow 잡(배치·주기 LLM)만 지킨다 — 즉시 잡(노트·연결
 * 제안)·수확은 창과 무관하다(레지스트리 usesWindow).
 *
 * 폼·fetch·오류 표시는 구 노트 정책 카드 관례 그대로(저장 중 비활성 · "저장 실패: {error}" · 성공 시
 * router.refresh()). 선택지는 @/jobs/llm-vocab PROVIDER_VOCAB(검증기와 한 벌, import 0 순수 모듈 — 클라 번들에
 * drizzle이 실리지 않는다), 시각·총량 칸 경계는 @/jobs/policy-bounds POLICY_BOUNDS(수정 라운드 1).
 * 빈 칸의 이름은 `모델 기본값(<실제 값>)`이다 — 칸을 비우면 CLI가 정하는 기본값이 돈다(codex는 모델 목록의 기본 모델·effort, claude는 개인 설정, agy는 호출 조립이 채우는 가장 큰 모델). 값은 서버가 읽어 props로 내린다.
 * 공급자 셋은 같은 줄이다(0084 — 사용자 2026-12-09 "시스템적으로는 동일 선상에"): 주 공급자 · 폴백 공급자 고르기가 셋 다 보이고, 폴백은 "끔"과 주가 아닌 공급자에서 고른다.
 * 주를 지금 폴백과 같은 공급자로 바꾸면 폴백이 옛 주로 자리를 바꾼다(labels withGlobalProvider) — 주와 폴백은 늘 다르다.
 * ProviderFields를 export하는 이유는 잡·종류의 폴백 묶음 편집이 같은 부품을 쓰고(job-row.tsx FallbackFields) 테스트가 props만으로 그리기 때문이다(PausedNotice와 같은 props-only 하위 컴포넌트 관례).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PROVIDER_VOCAB } from "@/jobs/llm-vocab";
import { POLICY_BOUNDS } from "@/jobs/policy-bounds";
import {
  PROVIDERS, llmPatchOf, providerField, withGlobalProvider, withProviderField,
  type LlmPolicyForm, type Provider,
} from "./labels";
import { apiCall, serverError } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";

const HOURS = Array.from(
  { length: POLICY_BOUNDS.hour.max - POLICY_BOUNDS.hour.min + 1 },
  (_, i) => POLICY_BOUNDS.hour.min + i,
);
const inputStyle: React.CSSProperties = {
  padding: "0.25rem 0.4rem", fontSize: FS[0], background: "var(--bg, #0d1220)",
  border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
};
const labelStyle: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };
/** 공급자 칸의 쓰임 — 주 공급자 칸이든 폴백 공급자 칸이든 같다(호출 종류가 추천값을 먼저 따르므로 이 칸은 추천값이 없을 때 · "큰 모델로 다시" · 한 칸만 채운 "다르게"의 빈 칸의 값). 문구는 상태와 무관하게 맞는 말이다. */
const SLOT_USE = "추천값이 없을 때 · 큰 모델로 다시 · 덮어쓰기의 빈 칸";

/** 공급자 하나의 모델·effort 칸. 전역 카드 · 잡 · 종류의 폴백 칸이 같은 부품을 쓴다 — 빈 칸 이름(emptyLabel)과 legend는 쓰는 자리가 정한다: 전역 카드의 빈 칸은 CLI가 정하는 실제 기본값이고,
 *  잡·종류 안의 폴백 칸의 빈 칸은 전역 칸(labels EMPTY_SLOT_*)이다. legend를 안 주면 전역 칸의 쓰임(SLOT_USE)을 말한다. */
export function ProviderFields(props: {
  provider: Provider;
  role: "primary" | "fallback";
  model: string | null;
  effort: string | null;
  emptyLabel: string;
  legend?: string;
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
      <legend style={{ fontSize: FS[0], padding: "0 4px", color: props.role === "fallback" ? "var(--muted)" : "var(--text)" }}>
        {props.legend ?? `${props.provider} — ${SLOT_USE}`}
      </legend>
      <label style={labelStyle}>
        모델
        <select name={`${props.provider}-model`} value={props.model ?? ""} onChange={pick("model")} style={inputStyle}>
          <option value="">{props.emptyLabel}</option>
          {o.models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <label style={labelStyle}>
        effort
        <select name={`${props.provider}-effort`} value={props.effort ?? ""} onChange={pick("effort")} style={inputStyle}>
          <option value="">{props.emptyLabel}</option>
          {o.efforts.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </label>
    </fieldset>
  );
}

export default function LlmPolicyCard(props: {
  initial: LlmPolicyForm;
  /** 칸을 비우면 도는 실제 기본값 한 줄(JobsStateView.defaults — 예: codex "gpt-6.2-astra · low"). 모르면 서버가 "알 수 없음"을 내린다. */
  defaults: Record<Provider, string>;
}) {
  const router = useRouter();
  const [form, setForm] = useState<LlmPolicyForm>(props.initial);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    if (saving) return;
    setSaving(true);
    setMsg(null);
    try {
      // 본문은 llmPatchOf 한 곳이 11칸을 이름으로 나열한다 — 여기서 form을 통째로 직렬화하지 않는다.
      const r = await apiCall("/api/jobs/policy", "POST", llmPatchOf(form));
      if (!r.ok && r.status === 0) {
        setMsg(`오류: ${r.error}`);
      } else if (!r.ok) {
        setMsg(`저장 실패: ${String(serverError(r) ?? r.status).slice(0, 160)}`);
      } else {
        setMsg("저장했습니다 — 데몬이 다음 판정부터 따릅니다.");
        router.refresh();
      }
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
      emptyLabel={`모델 기본값(${props.defaults[p]})`}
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
            onChange={(e) => setForm(withGlobalProvider(form, e.target.value as Provider))}
            style={inputStyle}
          >
            {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label style={labelStyle}>
          폴백 — 주 공급자가 실패·한도면 1회 다시
          <select
            name="fallback-provider"
            value={form.fallbackProvider ?? ""}
            onChange={(e) => setForm({ ...form, fallbackProvider: e.target.value === "" ? null : (e.target.value as Provider) })}
            style={inputStyle}
          >
            <option value="">끔</option>
            {PROVIDERS.filter((p) => p !== form.provider).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {fields(form.provider, "primary")}
        {form.fallbackProvider != null && form.fallbackProvider !== form.provider && fields(form.fallbackProvider, "fallback")}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <span style={{ fontSize: FS[0], color: "var(--text)", alignSelf: "center" }}>조용한 시간</span>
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
            fontSize: FS[0], padding: "0.35rem 0.9rem", minHeight: 32, borderRadius: 6, border: "1px solid var(--border)",
            background: "var(--surface)", color: "var(--text)", cursor: saving ? "default" : "pointer", fontWeight: 600,
          }}
        >
          저장
        </button>
      </div>

      <p style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: 0 }}>
        창 밖이 조용한 시간입니다 — 배치·주기 LLM 잡(개념 보강·검증·큐레이션)은 쉬고, 노트·연결 제안(도착 즉시)과
        수확은 계속 돕니다. 시작=종료면 하루 종일. 일일 총량은 LLM 호출 합(claude·codex·agy — 자정 리셋)이고 비우면
        상한이 없습니다. 잡마다 다른 공급자·모델을 쓰려면 아래 잡 표에서 행을 펼쳐 &quot;다르게&quot;를 켜세요.
      </p>
      {msg && <div role="status" style={{ fontSize: FS[0], color: "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
