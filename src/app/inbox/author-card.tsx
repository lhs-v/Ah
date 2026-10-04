"use client";

/**
 * 저자 신원 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 author 행) — 무대 계약(stage-contract.ts)만 지킨다.
 *
 * 질문 "이 S2 프로필이 서재의 이 저자인가?" — 근거: 이름 · S2 프로필(외부) · 서재 논문(제목 3 + 나머지 수) · 겹침 k/N(저자 상세와
 * 같은 computeOverlap — 로더 주석) · 최신 원장 사유 · 저자 페이지(정체성 블록 = 기록 화면).
 * 행동(배열 순서 = 숫자 키):
 *   맞다        — 지금 S2 프로필로 확정(POST /api/authors/[id]/identity {action:"confirm"}). 강조. 검증기를 깨우고 인박스에서는
 *                 되돌릴 수 없다 — 버튼 옆 "되돌릴 수 없음"(누르기 전 표시 · Enter로 확정되지 않는다 — 숫자 키·클릭만). 요약이 고치는
 *                 길을 적는다("확정 — 고치려면 저자 페이지에서 다시 지정·재검증"). S2 id가 없는 저자에겐 내지 않는다.
 *   다른 프로필 — S2 id 입력이 필요해 local 행동(계약 registerLocal — Evidence가 입력칸 포커스를 등록)이고, 제출은 저자 페이지와 **같은 폼**(AuthorS2IdForm — 같은 API
 *                 {action:"setS2"})이 decide()로 보고한다. 되돌릴 수 없음(되돌리기 = 다시 지정 — 사용자 행은 원장 되돌리기 대상이 아니다).
 *   재검증 요청 — POST /api/authors/[id]/reverify(author-client reverifyAuthor — 저자 페이지 버튼과 같은 래퍼·같은 응답 문구).
 *                 저자 페이지의 확인창 대신 무대의 "되돌릴 수 없음" 표시가 누르기 전에 알린다. 검증기가 다시 판정하므로 되돌릴 수 없다.
 */
import { useEffect, useRef } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { confirmAuthorIdentity, reverifyAuthor, type AuthorClientResult } from "@/app/authors/author-client";
import { reverifyMessage } from "@/app/authors/author-labels";
import { AuthorS2IdForm } from "@/app/authors/author-identity-controls";
import type { AuthorItem } from "@/inbox/load-author"; // 타입만(로더는 서버 모듈)
import type { OverlapResult } from "@/verify/author/local-evidence";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard } from "./stage-contract";
import { mutedLine } from "./stage-parts";

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const linkStyle = { color: "var(--link)" } as const;

/** "다른 프로필" 행동의 local 키 — Evidence가 입력칸 포커스 처리기를 등록한다(계약 registerLocal). */
const OTHER_KEY = "other-profile";

/** 겹침 한 줄 — 저자 상세 정체성 블록과 같은 숫자(computeOverlap), 문장으로. */
export function overlapText(o: OverlapResult | null): string {
  if (o == null) return "S2 논문 목록 없음(프로필 미수확) — 겹침을 셀 수 없음";
  const base = `서재 ${o.n}편 중 ${o.k}편이 S2 목록과 일치`;
  if (!o.undecidable) return base;
  return `${base} — 판정 불가(${o.n === 0 ? "서재 0편" : "S2 목록이 잘림"})`;
}

function AuthorEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<AuthorItem>) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => registerLocal(OTHER_KEY, () => inputRef.current?.focus()), [registerLocal]);
  // 지정 제출 → 무대 결정 보고(폼은 요청만 띄우고 끝 — 낙관 갱신·오류 줄은 무대 몫). 제출 시점에 동기로 부른다(계약).
  const report = (pending: Promise<AuthorClientResult<{ ok: true }>>, v: string) =>
    decide(pending.then((r): StageResult =>
      r.ok ? { ok: true, summary: `${it.name} — S2 id ${v} 지정 — 고치려면 다시 지정` } : { ok: false, error: r.error }));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <strong style={{ fontSize: FS[1] }}>{it.name}</strong>
        <span style={{ color: "var(--muted)" }}>S2 id {it.s2AuthorId ?? "—"}</span>
        {it.s2Url && (
          <a href={it.s2Url} target="_blank" rel="noreferrer" style={linkStyle}>S2 프로필 ↗</a>
        )}
        <Link href={withFrom(it.pageHref, from)} style={{ ...linkStyle, marginLeft: "auto" }}>저자 페이지 →</Link>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={fieldLabel}>서재 논문 {it.libraryCount}편</span>
        {it.paperTitles.length > 0 ? (
          <ul style={{ margin: 0, paddingLeft: GAP.block }}>
            {it.paperTitles.map((t, i) => <li key={i}>{t}</li>)}
            {it.morePapers > 0 && <li style={{ listStyle: "none", color: "var(--muted)" }}>외 {it.morePapers}편</li>}
          </ul>
        ) : (
          <p style={mutedLine}>서재에 이 저자의 논문이 없습니다</p>
        )}
      </div>
      <p style={{ margin: 0 }}>
        <span style={fieldLabel}>겹침 </span>{overlapText(it.overlap)}
      </p>
      {it.reason && (
        <p style={{ margin: 0 }}>
          <span style={fieldLabel}>최근 판정 사유 </span>{it.reason}
        </p>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, flexWrap: "wrap" }}>
        <span style={fieldLabel}>{it.s2AuthorId == null ? "S2 id" : "다른 프로필의 S2 id"}</span>
        <AuthorS2IdForm authorId={it.authorId} currentS2Id={it.s2AuthorId} inputRef={inputRef} onSubmit={report} />
      </div>
    </div>
  );
}

/** 재검증 요청 → 무대 결정 보고. 되돌리기 없음(검증기가 다시 판정한다). 요약 = 저자 페이지 버튼과 같은 응답 문구. */
async function reverify(it: AuthorItem): Promise<StageResult> {
  const r = await reverifyAuthor(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, summary: `${it.name} — ${reverifyMessage(r.data.warning, it.snapshotPresent)}` };
}

/** 맞다 → 무대 결정 보고. 무대 undo는 없다 — 고치는 길은 저자 페이지의 다시 지정·재검증(요약에 적는다). */
async function confirm(it: AuthorItem): Promise<StageResult> {
  const r = await confirmAuthorIdentity(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  // warning(검증기 잡을 받을 공급자 없음)은 재검증 요약처럼 덧붙인다 — 확정은 섰지만 프로필이 바로 오지 않는다.
  const tail = r.data.warning ? ` · ${r.data.warning}` : "";
  return { ok: true, summary: `${it.name} — S2 프로필 ${it.s2AuthorId} 확정 — 고치려면 저자 페이지에서 다시 지정·재검증${tail}` };
}

function actions(it: AuthorItem): StageAction[] {
  const confirmAction: StageAction[] = it.s2AuthorId == null ? [] : [{
    label: "맞다",
    title: "지금 S2 프로필로 확정 — 저자 프로필(정의·링크·소속)을 검증기가 다음 회차에 쓴다",
    irreversible: true, // 검증기를 깨운다 — 고치는 길은 저자 페이지(요약에 적는다)
    run: () => confirm(it),
  }];
  return [
    ...confirmAction,
    {
      label: it.s2AuthorId == null ? "S2 id 지정" : "다른 프로필", // 지금 프로필이 없으면 "다른"이 아니다
      title: "아래 입력칸에 맞는 S2 author id를 넣고 Enter — 정체성 교체 · 지표·프로필 재수확 예약(고치려면 다시 지정)",
      irreversible: true,
      local: OTHER_KEY,
    },
    {
      label: "재검증 요청",
      title: "검증기가 이 저자의 정체성을 처음부터 다시 판정한다(다음 회차)",
      irreversible: true,
      run: () => reverify(it),
    },
  ];
}

export const authorCard: StreamCard<AuthorItem> = {
  idOf: (it) => it.authorId,
  label: (it) => it.name,
  actions,
  Evidence: AuthorEvidence,
};
