"use client";

import { useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type Ref } from "react";
import { NEW_INSTITUTION_VALUE, reassignChoice } from "@/app/institutions/institution-labels";
import type { ReassignAliasBody } from "@/app/institutions/institution-client";

// 표기 재지정 폼(기관 스펙 §6·§8) — 기존 기관 select 또는 "새 기관…"(이름 + 상위 slug) → [적용]. 한 벌을 셋이 쓴다:
//   기관 상세 ⑨·/institutions 미귀속 표의 행(alias-table.tsx)과 인박스 alias 카드(src/app/inbox/alias-card.tsx — 2026-10-04).
// 폼은 선택·입력 상태와 본문 조립(institution-labels reassignChoice)만 맡고, 제출 뒤 무엇을 하는지(행: 호출 → refresh,
// 카드: 무대 결정 보고)는 onSubmit이 정한다. 치수·색은 소비처가 styles로 넘긴다(기관 표와 인박스의 스케일이 다르다).
// ref 손잡이(focusPick·startNew)는 인박스 카드의 숫자 키 행동(무대 계약 registerLocal)이 폼 안 단계를 여는 통로다.

export type AliasReassignFormHandle = {
  /** 기관 select에 포커스. */
  focusPick: () => void;
  /** "새 기관…"을 고르고 이름 칸에 포커스. */
  startNew: () => void;
};

export type AliasReassignFormStyles = { select: CSSProperties; name: CSSProperties; parent: CSSProperties; button: CSSProperties };

export function AliasReassignForm(props: {
  options: { value: string; label: string }[];
  busy: boolean;
  /** select 첫 칸 문구. */
  placeholder: string;
  styles: AliasReassignFormStyles;
  /** 조립된 본문 + 결정 요약용 이름(기관 이름 또는 새 기관 이름). */
  onSubmit: (body: ReassignAliasBody, label: string) => void;
  /** 입력 오류 한 줄(새 기관 이름 누락). */
  onError: (message: string) => void;
  ref?: Ref<AliasReassignFormHandle>;
}) {
  const { options, busy, placeholder, styles, onSubmit, onError, ref } = props;
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [newParent, setNewParent] = useState("");
  const [focusName, setFocusName] = useState(0);
  const pickRef = useRef<HTMLSelectElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  useImperativeHandle(ref, () => ({
    focusPick: () => pickRef.current?.focus(),
    startNew: () => { setTarget(NEW_INSTITUTION_VALUE); setFocusName((n) => n + 1); },
  }), []);
  // 새 기관 칸은 target이 바뀐 뒤에야 그려진다 — 커밋 뒤(effect)에 포커스.
  useEffect(() => { if (focusName > 0) nameRef.current?.focus(); }, [focusName]);

  function apply() {
    const c = reassignChoice(target, newName, newParent, options);
    if (c == null) return;
    if (!c.ok) { onError(c.error); return; }
    onSubmit(c.body, c.label);
  }

  return (
    <>
      <select ref={pickRef} aria-label="재지정할 기관" value={target} onChange={(e) => setTarget(e.target.value)} style={styles.select}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {target === NEW_INSTITUTION_VALUE && (
        <>
          <input
            ref={nameRef}
            value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="새 기관 이름" aria-label="새 기관 이름"
            style={styles.name}
          />
          <input value={newParent} onChange={(e) => setNewParent(e.target.value)} placeholder="상위 slug(선택)" aria-label="상위 기관 slug"
            style={styles.parent} />
        </>
      )}
      <button type="button" onClick={apply} disabled={busy || target === ""} style={styles.button}>적용</button>
    </>
  );
}
