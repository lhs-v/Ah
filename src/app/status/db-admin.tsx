"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiCall, serverError } from "@/app/api-call";
import { FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";

// 글자·모서리·간격은 홈 표 값(10-07 통일 3묶음 — 상태 화면 한 장은 리터럴까지): 본문 FS[0] 13(옛 12·13), 보조 FS_BADGE 11, 카드·입력 모서리 RADIUS 6(옛 8·6),
// 간격 GAP.inner 8(옛 6·8·10). 입력·버튼의 rem 안쪽 여백은 컨트롤 치수라 그대로(4묶음).
// §10 DB 관리(07-19) — 논문 완전 삭제. 서재엔 없고 여기서만(운영 작업). 2단계 확인(제목 재입력)으로
// 오조작 방지. 검색은 팔레트 API 재사용(논문 id·제목·저자) — 별도 검색 API 불요.

type PaperItem = { id: string; label: string; sub: string | null };
type Preview = { title: string | null; highlights: number; citations: number };

export default function DbAdmin() {
  const router = useRouter();
  const [all, setAll] = useState<PaperItem[]>([]);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<PaperItem | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // 팔레트에서 논문 목록만 뽑아 로컬 검색(세션 1회 조회).
  useEffect(() => {
    void apiCall<{ items?: { id: string; type: string; label: string; sub: string | null }[] }>("/api/palette", "GET").then((r) => {
      if (!r.ok) return;
      setAll((r.data.items ?? []).filter((i) => i.type === "paper").map((i) => ({ id: i.id, label: i.label, sub: i.sub })));
    });
  }, []);

  const matches = q.trim().length < 2 ? [] : all.filter((p) => p.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);

  async function openConfirm(p: PaperItem) {
    setSelected(p);
    setConfirmText("");
    setPreview(null);
    setMsg(null);
    // 미리보기 count 로드(무엇이 함께 사라지는지).
    // 미리보기 실패는 무해 — 삭제 자체는 가능.
    const r = await apiCall<Preview>(`/api/papers/${p.id}`, "GET");
    if (r.ok) setPreview(r.data);
  }

  async function doDelete() {
    if (!selected || confirmText !== selected.label || busy) return;
    setBusy(true);
    try {
      const r = await apiCall(`/api/papers/${selected.id}`, "DELETE");
      if (!r.ok && r.status === 0) {
        setMsg(`오류: ${r.error}`);
      } else if (r.ok) {
        setMsg(`"${selected.label}" 삭제 완료.`);
        setAll((prev) => prev.filter((p) => p.id !== selected.id));
        setSelected(null);
        setConfirmText("");
        router.refresh(); // /status 실패 논문·대기열 등 갱신
      } else {
        setMsg(`삭제 실패: ${serverError(r) ?? r.status}`);
      }
    } finally {
      setBusy(false);
    }
  }

  const canDelete = selected != null && confirmText === selected.label && !busy;

  return (
    <div>
      {/* 한 줄(2026-10-19 /status 한 화면 — 이 절은 2열의 오른쪽 38%에 선다): 무엇이 함께 사라지는지는 title과 확인 상자(건수 미리보기)가 말한다. */}
      <p
        style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, marginBottom: GAP.inner }}
        title="논문을 코퍼스에서 영구 제거합니다. 하이라이트·위키·인용 관계·임베딩·PDF가 모두 삭제되며 되돌릴 수 없습니다."
      >
        <span style={{ color: "var(--err)" }}>⚠ 위험</span> — 논문 영구 제거(되돌릴 수 없음)
      </p>

      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="삭제할 논문 제목 검색(2자+)"
        style={{ width: "100%", maxWidth: 360, padding: "0.35rem 0.6rem", fontSize: FS[0], background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS, color: "var(--text)" }}
      />

      {matches.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, marginTop: GAP.inner }}>
          {matches.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS, padding: `${GAP.inner}px ${GAP.inner * 2}px` }}>
              <span style={{ minWidth: 0 }}>
                <span style={{ fontSize: FS[0], color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "block" }}>{p.label}</span>
                {p.sub && <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{p.sub}</span>}
              </span>
              <button onClick={() => openConfirm(p)} disabled={busy} style={{ flex: "0 0 auto", fontSize: FS[0], padding: "0.25rem 0.6rem", borderRadius: RADIUS, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--err)", cursor: "pointer" }}>
                삭제
              </button>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div style={{ marginTop: GAP.inner, background: "var(--surface)", border: "1px solid var(--err)", borderRadius: RADIUS, padding: `${GAP.inner}px ${GAP.inner * 2}px` }}>
          <div style={{ fontSize: FS[0], color: "var(--err)", fontWeight: 600, marginBottom: GAP.inner / 2 }}>⚠ 영구 삭제 — 되돌릴 수 없음</div>
          <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: GAP.inner }}>
            {preview
              ? `하이라이트 ${preview.highlights} · 인용 관계 ${preview.citations} · PDF · 임베딩이 모두 삭제됩니다.`
              : "관련 데이터가 모두 삭제됩니다."}
          </div>
          <div style={{ fontSize: FS[0], color: "var(--text)", marginBottom: GAP.inner / 2 }}>확인: 아래에 제목을 정확히 입력하세요</div>
          <input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={selected.label}
            style={{ width: "100%", maxWidth: 360, padding: "0.35rem 0.6rem", fontSize: FS[0], background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: RADIUS, color: "var(--text)" }}
          />
          <div style={{ display: "flex", gap: GAP.inner, marginTop: GAP.inner }}>
            <button onClick={() => { setSelected(null); setConfirmText(""); }} disabled={busy} style={{ fontSize: FS[0], padding: "0.3rem 0.8rem", borderRadius: RADIUS, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer" }}>
              취소
            </button>
            <button onClick={doDelete} disabled={!canDelete} style={{ fontSize: FS[0], padding: "0.3rem 0.8rem", borderRadius: RADIUS, border: `1px solid ${canDelete ? "var(--err)" : "var(--border)"}`, background: canDelete ? "#3a1a1a" : "var(--surface)", color: canDelete ? "var(--err)" : "var(--muted)", cursor: canDelete ? "pointer" : "default", fontWeight: 600 }}>
              {busy ? "삭제 중…" : "영구 삭제"}
            </button>
          </div>
        </div>
      )}

      {msg && <div style={{ marginTop: GAP.inner, fontSize: FS[0], color: "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
