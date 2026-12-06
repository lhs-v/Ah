"use client";

/**
 * /status/jobs 종류 줄의 설정 고치기(호출 종류 설계 §5 · §7.2) — 집 잡이 종류를 둘 이상 부르는 종류 줄 밑에 선다(KindRowView.editable).
 * 집 잡의 종류가 하나뿐이면 그 잡 줄의 펼침에서 주·폴백을 함께 고친다(job-row.tsx PolicyEditor) — 같은 층이 두 자리에서 고쳐지지 않게 여기에는 서지 않는다.
 *
 * 두 묶음: 주 "다르게"는 잡 칸과 같은 부품(job-row.tsx OverrideFields), 폴백 "따로"는 FallbackFields(공급자 + ProviderFields role fallback)다. 켜서 모델·effort를 둘 다 비우면
 * 이 종류의 집 잡 칸 → 추천값을 따르고(어느 잡인지 이름을 밝힌다 — KindRowView.homeLabel), 한 칸만 채우면 빈 칸은 그 공급자의 전역 칸의 같은 칸이다(src/jobs/policy.ts resolveSlot) — 빈 칸 이름이 그 말을 한다(labels emptySlotKind).
 * 초안은 서버가 내린 저장 칸(KindRowView.raw) 그대로에서 출발하고, 부모가 key={raw.updatedAt}로 다시 세운다(저장하면 서버 값으로 — 30초 새로고침은 updatedAt을 안 바꿔 편집 중인 값을 지우지 않는다).
 * 저장은 POST /api/jobs/kinds/[kind]/policy — 주·폴백 여섯 칸을 함께 보내고(labels.kindPolicyPatchOf), 실패 문구는 서버가 준 그대로 보인다.
 * <details>인 이유는 잡 펼침과 같다(클라 상태 없이 접히고, router.refresh()가 열림을 닫지 않는다).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { KindRowView } from "@/jobs/view";
import { emptySlotKind, initialKindDraft, kindPolicyPatchOf, withPrimaryProvider, type KindPolicyDraft } from "./labels";
import { FallbackFields, OverrideFields } from "./job-row";
import { apiCall, serverError } from "@/app/api-call";
import { CHIP_MIN_H, FS, FS_BADGE, GAP } from "@/app/home/home-scale";

const overrideLabel = (homeLabel: string) => `다르게 — 이 종류만 공급자를 정한다(모델·effort를 둘 다 비우면 ${homeLabel} 잡 설정 · 추천값)`;
const fallbackLabel = (homeLabel: string) => `폴백도 따로 — 주 호출이 실패·한도일 때 한 번 더 부를 공급자(모델·effort를 둘 다 비우면 ${homeLabel} 잡 설정 · 추천값)`;

function Editor({ row }: { row: KindRowView }) {
  const router = useRouter();
  const [initial] = useState<KindPolicyDraft>(() => initialKindDraft(row));
  const [draft, setDraft] = useState<KindPolicyDraft>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    const patch = kindPolicyPatchOf(initial, draft, row.inheritedProvider);
    // 바뀐 칸이 없으면 보내지 않는다(검증기는 빈 패치를 거부한다 — 실패 문구 대신 사실을 말한다).
    if (Object.keys(patch).length === 0) {
      setMsg("바뀐 칸이 없습니다.");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r = await apiCall(`/api/jobs/kinds/${encodeURIComponent(row.id)}/policy`, "POST", patch);
      if (!r.ok && r.status === 0) {
        setMsg(`오류: ${r.error}`);
      } else if (!r.ok) {
        setMsg(`실패: ${String(serverError(r) ?? r.status).slice(0, 160)}`);
      } else {
        setMsg("저장했습니다.");
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, marginTop: GAP.inner / 2 }}>
      <OverrideFields
        draft={draft.override}
        disabled={busy}
        label={overrideLabel(row.homeLabel)}
        emptyLabel={emptySlotKind(row.homeLabel)}
        onChange={(override) => setDraft((d) => withPrimaryProvider({ ...d, override }, row.inheritedProvider))}
      />
      <FallbackFields
        draft={draft.fallback}
        disabled={busy}
        label={fallbackLabel(row.homeLabel)}
        emptyLabel={emptySlotKind(row.homeLabel)}
        onChange={(fallback) => setDraft((d) => ({ ...d, fallback }))}
      />
      <div style={{ display: "flex", gap: GAP.inner, alignItems: "center" }}>
        <button
          type="button"
          onClick={save}
          disabled={busy}
          style={{
            fontSize: FS[0], padding: "0.25rem 0.6rem", minHeight: CHIP_MIN_H, borderRadius: 6, background: "var(--surface)",
            border: "1px solid var(--border)", color: "var(--text)", cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1,
          }}
        >
          저장
        </button>
        {msg && <span role="status" style={{ fontSize: FS[0], color: "var(--muted)" }}>{msg}</span>}
      </div>
    </div>
  );
}

export default function KindPolicyEditor({ row }: { row: KindRowView }) {
  return (
    <details data-kind-editor={row.id} style={{ marginTop: 2 }}>
      <summary style={{ fontSize: FS_BADGE, color: "var(--muted)", cursor: "pointer", minHeight: CHIP_MIN_H, display: "flex", alignItems: "center" }}>
        이 종류 설정 고치기
      </summary>
      <Editor key={row.raw.updatedAt ?? "no-row"} row={row} />
    </details>
  );
}
