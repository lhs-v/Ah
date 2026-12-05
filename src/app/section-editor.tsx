"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import { saveSection, unlockSection } from "@/app/entity-sections-client";
// 깊이 읽기(2026-10-07 통일 2묶음): 편집 칸은 절 본문 자리에서 열리므로 글 열 640(옛 760)과 같은 폭.
import { FS, FS_BADGE, READ_MEASURE_W } from "@/app/home/home-scale";

// Pass D 프런트 Task 3 — 절 편집·잠금 해제(이 리포 최초의 "페이지 안 편집" 클라 컴포넌트).
// 스펙 §6: ✎ → textarea → 저장(= actor 'user'·잠금). 편집 중 CWC 원문 대조(목업 ②).
// 서버 컴포넌트(entity-sections-view)가 절마다 하나씩 심는다 — 상태는 전부 이 안에 갇힌다.
// 저장·해제 성공은 router.refresh()로 페이지(force-dynamic)를 재조회시켜 화면과 DB를 다시 맞춘다.

export function SectionEditor(props: {
  kind: EntityKind;
  id: string;
  sectionKey: SectionKey;
  /** 절의 현재 본문(없는 절이면 null → 빈 textarea에서 첫 편집을 시작한다). */
  currentText: string | null;
  locked: boolean;
  /** 편집 중 대조할 CWC 원문(§6 목업 ② — 없으면 접이식 자체를 안 그린다). */
  cwcText: string | null;
  /** 잠금 해제 확인창의 뒷말 — 해제하면 그 절을 언제 다시 쓰는가(kind·절마다 다르다). 서버 표로 가른 완성된 말을 서버 컴포넌트가 싣는다(entity-sections-view unlockNoteOf). */
  unlockNote: string;
}) {
  const { kind, id, sectionKey, currentText, locked, cwcText, unlockNote } = props;
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    // 직렬화는 클라 래퍼에 갇혀 있다(전 필드 필수 타입 — 손 나열 누락은 tsc가 거절).
    // 여기서 fetch·JSON.stringify를 직접 쓰지 말 것(entity-sections-client.ts 머리주석의 계약).
    const r = await saveSection({ kind, id, sectionKey, text });
    setBusy(false);
    if (!r.ok) {
      setError(r.error); // throw가 아니라 인라인 표시 — 래퍼 계약
      return;
    }
    setEditing(false);
    router.refresh(); // force-dynamic 페이지 재조회 — 본문·출처 줄("내가 수정 · 잠김")이 함께 갱신된다
  }

  async function unlock() {
    if (busy) return;
    // 확인 한 번 — 잠금은 사용자가 세운 것이라 해제가 무슨 뜻인지(그 절을 언제 다시 쓰는가 — unlockNote)를 알리고 지운다. 뜻은 kind·절마다 달라(개념은 새 논문·프롬프트
    // 개정, 저자·기관 소개는 프로필 갱신 요청, 그 밖의 절은 다시 쓰이지 않는다 — 2026-12-06 멈춤) 서버가 표로 가른 말을 받는다.
    // "다음 회차부터"라고 적지 않는 이유: 게이트 기준선이 엔티티 단위라, 잠긴 동안 다른 절
    // 검토가 전 링크를 기준선에 남겼으면 해제해도 새 논문·프롬프트 개정 전까지 재선정되지
    // 않는다 — 조건을 그대로 적는 것이 정직하다(절별 기준선은 설계 공백으로 별도 기록).
    if (!window.confirm(`잠금을 해제할까요? ${unlockNote}`)) return;
    setBusy(true);
    setError(null);
    const r = await unlockSection({ kind, id, sectionKey });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    router.refresh();
  }

  const smallBtn: React.CSSProperties = {
    fontSize: FS[0], padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
    background: "var(--surface)", color: "var(--muted)", cursor: busy ? "default" : "pointer",
  };

  if (!editing) {
    return (
      <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6 }}>
        <button
          onClick={() => { setText(currentText ?? ""); setError(null); setEditing(true); }}
          disabled={busy}
          title="이 절 직접 수정(저장하면 잠깁니다)"
          style={smallBtn}
        >
          ✎
        </button>
        {locked && (
          <button onClick={unlock} disabled={busy} style={smallBtn}>
            잠금 해제
          </button>
        )}
        {error && <span style={{ fontSize: FS[0], color: "var(--err)" }}>{error}</span>}
      </span>
    );
  }

  return (
    <div style={{ marginTop: 6, maxWidth: READ_MEASURE_W, width: "100%" }}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={Math.min(18, Math.max(6, text.split("\n").length + 2))}
        style={{
          width: "100%", boxSizing: "border-box", padding: "0.45rem 0.55rem", fontSize: FS[0],
          fontFamily: "inherit", lineHeight: 1.5, background: "var(--bg, #0d1220)",
          border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", resize: "vertical",
        }}
      />
      {/* CWC 원문 대조(목업 ②) — 우리 층은 원문을 지우는 게 아니라 가리는 것이라 편집 중 언제든
          대조된다. 마크다운 렌더 대신 원문 그대로: 편집 대상도 마크다운 원문이라 원문끼리 맞대는
          쪽이 대조에 정직하다(렌더 결과와 맞대면 문법 차이가 안 보인다). */}
      {cwcText != null && cwcText.trim() !== "" && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>원문(CWC) 보기</summary>
          <div style={{ fontSize: FS[0], color: "var(--muted)", whiteSpace: "pre-wrap", marginTop: 4 }}>{cwcText}</div>
        </details>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
        <button
          onClick={save}
          disabled={busy}
          style={{ ...smallBtn, color: "var(--text)", fontWeight: 600, padding: "0.25rem 0.8rem" }}
        >
          저장
        </button>
        <button
          onClick={() => { setEditing(false); setError(null); }}
          disabled={busy}
          style={{ ...smallBtn, padding: "0.25rem 0.8rem" }}
        >
          취소
        </button>
        <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>저장하면 이 절이 잠겨 LLM이 덮지 않습니다</span>
        {error && <span style={{ fontSize: FS[0], color: "var(--err)" }}>{error}</span>}
      </div>
    </div>
  );
}
