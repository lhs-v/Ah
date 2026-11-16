"use client";

/**
 * 저자 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 author 행) — 무대 계약(stage-contract.ts)만 지킨다. 카드는 두 가지(로더
 * src/inbox/load-author.ts — 술어가 겹치지 않는다):
 *
 * ① 신원 — 질문 "이 S2 프로필이 서재의 이 저자인가?" — 근거: 이름 · S2 프로필(외부) · 서재 논문(제목 3 + 나머지 수) · 겹침 k/N(저자 상세와
 * 같은 computeOverlap — 로더 주석) · 최신 원장 사유 · 저자 페이지(정체성 블록 = 기록 화면).
 * 행동(배열 순서 = 버튼 순서):
 *   맞다        — 지금 S2 프로필로 확정(POST /api/authors/[id]/identity {action:"confirm"}). 강조. 검증기를 깨우고 인박스에서는
 *                 되돌릴 수 없다 — 버튼 옆 "되돌릴 수 없음"(누르기 전 표시). 요약이 고치는
 *                 길을 적는다("확정 — 고치려면 저자 페이지에서 다시 지정·재검증"). S2 id가 없는 저자에겐 내지 않는다.
 *   다른 프로필 — S2 id 입력이 필요해 local 행동(계약 registerLocal — Evidence가 입력칸 포커스를 등록)이고, 제출은 저자 페이지와 **같은 폼**(AuthorS2IdForm — 같은 API
 *                 {action:"setS2"})이 decide()로 보고한다. 되돌릴 수 없음(되돌리기 = 다시 지정 — 사용자 행은 원장 되돌리기 대상이 아니다).
 *   재검증 요청 — POST /api/authors/[id]/reverify(author-client reverifyAuthor — 저자 페이지 버튼과 같은 래퍼·같은 응답 문구).
 *                 저자 페이지의 확인창 대신 무대의 "되돌릴 수 없음" 표시가 누르기 전에 알린다. 검증기가 다시 판정하므로 되돌릴 수 없다.
 *
 * ② 지금 소속(2026-11-16 — 저자 스펙 §16.4) — 질문 "이 저자는 지금 어디 소속인가?" — 근거: 이름 · "지금 소속을 출처로 확인하지 못함 · 지금 값 ·
 * 이전 값 · 시도한 달" 한 줄 · 확인하지 못한 까닭 · 검증기가 찾은 곳(이름·페이지(외부)·그 페이지의 문장·날짜) · 저자 페이지.
 * 행동:
 *   출처 넣기    — local(계약 registerLocal — 주소 칸 포커스). 소속·출처 주소·그 페이지의 문장 세 칸(검증기 제안으로 미리 채운다)과 [확인하고 적기] —
 *                 POST /api/authors/[id]/affiliation {action:"source"}: 서버가 그 페이지를 받아 문장이 있는지 확인한 뒤에만 적는다(못 찾으면 그 까닭이
 *                 오류 줄로 서고 카드는 덱에 돌아온다). 되돌릴 수 없음(사람이 정한 소속 — 고치려면 다시 넣는다).
 *   모름으로 두기 — {action:"unknown"} — 출처 없이는 적지 않는다(관찰 없음 · 지금 값은 그대로). 되돌리기 = {action:"unknown", undo:true}.
 *   다시 찾기    — 갱신 요청(POST /api/authors/[id]/refresh — 저자 페이지 [갱신]과 같은 래퍼). 검증기가 다음 회차에 다시 찾고, 못 찾으면 카드가
 *                 다시 온다. 되돌릴 수 없음.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { confirmAuthorIdentity, reverifyAuthor, type AuthorClientResult } from "@/app/authors/author-client";
import { reverifyMessage } from "@/app/authors/author-labels";
import { AuthorS2IdForm } from "@/app/authors/author-identity-controls";
import { requestEntityRefresh } from "@/app/entity-refresh-client";
import type { AuthorAffiliationItem, AuthorIdentityItem, AuthorItem } from "@/inbox/load-author"; // 타입만(로더는 서버 모듈)
import type { OverlapResult } from "@/verify/author/local-evidence";
import { STREAM_META } from "@/inbox/streams";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { actionButton, field, mutedLine } from "./stage-parts";
import { leaveAuthorAffiliationUnknown, sourceAuthorAffiliation } from "./author-affiliation-client";

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const linkStyle = { color: "var(--link)" } as const;

/** "다른 프로필" 행동의 local 키 — Evidence가 입력칸 포커스 처리기를 등록한다(계약 registerLocal). */
const OTHER_KEY = "other-profile";
/** "출처 넣기" 행동의 local 키 — 주소 칸 포커스. */
const SOURCE_KEY = "affiliation-source";

/** 지금 소속 카드의 질문·"판단하면" 줄(신원 카드는 STREAM_META.author의 것). */
export const AFFILIATION_QUESTION = "이 저자는 지금 어디 소속인가?";
export const AFFILIATION_EFFECT = "판단하면: 저자의 지금 소속이 출처와 함께 적히거나, 모르는 채로 남는다";

/** 겹침 한 줄 — 저자 상세 정체성 블록과 같은 숫자(computeOverlap), 문장으로. */
export function overlapText(o: OverlapResult | null): string {
  if (o == null) return "S2 논문 목록 없음(프로필 미수확) — 겹침을 셀 수 없음";
  const base = `서재 ${o.n}편 중 ${o.k}편이 S2 목록과 일치`;
  if (!o.undecidable) return base;
  return `${base} — 판정 불가(${o.n === 0 ? "서재 0편" : "S2 목록이 잘림"})`;
}

/** 지금 소속 카드의 첫 줄 — "지금 소속을 출처로 확인하지 못함 · 지금 값 X · 이전 값 Y · 2026년 11월 시도". */
export function affiliationStatusLine(it: Pick<AuthorAffiliationItem, "current" | "previous" | "atMonth">): string {
  const parts = ["지금 소속을 출처로 확인하지 못함"];
  if (it.current != null) parts.push(`지금 값 ${it.current}`);
  if (it.previous != null && it.previous !== it.current) parts.push(`이전 값 ${it.previous}`);
  if (it.atMonth != null) parts.push(`${it.atMonth} 시도`);
  return parts.join(" · ");
}

/** 페이지가 밝힌 날짜(YYYY-MM-DD·YYYY-MM·YYYY) → "2024년 8월 기준". */
export function asOfText(asOf: string | null): string | null {
  const m = asOf == null ? null : /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(asOf);
  if (!m) return null;
  return `${m[1]}년${m[2] ? ` ${Number(m[2])}월` : ""}${m[3] ? ` ${Number(m[3])}일` : ""} 기준`;
}

// ── ① 신원 ───────────────────────────────────────────────────────────────────────────────

function AuthorEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<AuthorIdentityItem>) {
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
async function reverify(it: AuthorIdentityItem): Promise<StageResult> {
  const r = await reverifyAuthor(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, summary: `${it.name} — ${reverifyMessage(r.data.warning, it.snapshotPresent)}` };
}

/** 맞다 → 무대 결정 보고. 무대 undo는 없다 — 고치는 길은 저자 페이지의 다시 지정·재검증(요약에 적는다). */
async function confirm(it: AuthorIdentityItem): Promise<StageResult> {
  const r = await confirmAuthorIdentity(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  // warning(검증기 잡을 받을 공급자 없음)은 재검증 요약처럼 덧붙인다 — 확정은 섰지만 프로필이 바로 오지 않는다.
  const tail = r.data.warning ? ` · ${r.data.warning}` : "";
  return { ok: true, summary: `${it.name} — S2 프로필 ${it.s2AuthorId} 확정 — 고치려면 저자 페이지에서 다시 지정·재검증${tail}` };
}

function identityActions(it: AuthorIdentityItem): StageAction[] {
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

// ── ② 지금 소속 ──────────────────────────────────────────────────────────────────────────

/** 출처 넣기 제출(local 행동의 끝 — 배선 테스트가 직접 부른다). 서버가 페이지에서 문장을 확인하지 못하면 그 까닭이 오류 줄로 선다. */
export async function submitSource(it: AuthorAffiliationItem, input: { name: string; url: string; quote: string }): Promise<StageResult> {
  const r = await sourceAuthorAffiliation(it.authorId, input);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, summary: `${it.name} — 지금 소속 ${input.name.trim()}(출처 확인)` };
}

/** 모름으로 두기 → 되돌리기 = 그 표지 걷기(카드가 덱에 돌아온다). */
export async function leaveUnknown(it: AuthorAffiliationItem): Promise<StageResult> {
  const r = await leaveAuthorAffiliationUnknown(it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true, summary: `${it.name} — 지금 소속 모름으로 둠`,
    undo: async (): Promise<UndoResult> => {
      const u = await leaveAuthorAffiliationUnknown(it.authorId, true);
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

/** 다시 찾기 = 갱신 요청(검증기 차례). 되돌리기 없음. */
export async function searchAgain(it: AuthorAffiliationItem): Promise<StageResult> {
  const r = await requestEntityRefresh("author", it.authorId);
  if (!r.ok) return { ok: false, error: r.error };
  const tail = r.data.warning ? ` · ${r.data.warning}` : "";
  return { ok: true, summary: `${it.name} — 지금 소속 다시 찾기 요청(다음 회차)${tail}` };
}

function AffiliationEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<AuthorAffiliationItem>) {
  const urlRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => registerLocal(SOURCE_KEY, () => urlRef.current?.focus()), [registerLocal]);
  const [name, setName] = useState(it.proposed?.name ?? it.previous ?? "");
  const [url, setUrl] = useState(it.proposed?.url ?? "");
  const [quote, setQuote] = useState(it.proposed?.quote ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    decide(submitSource(it, { name, url, quote })); // 제출 시점에 동기로(계약)
  };
  const asOf = asOfText(it.proposed?.asOf ?? null);
  const input = { ...field, width: "100%", maxWidth: "100%", boxSizing: "border-box" as const };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <strong style={{ fontSize: FS[1] }}>{it.name}</strong>
        <Link href={withFrom(it.pageHref, from)} style={{ ...linkStyle, marginLeft: "auto" }}>저자 페이지 →</Link>
      </div>
      <p style={{ margin: 0 }}>{affiliationStatusLine(it)}</p>
      {it.reason && (
        <p style={{ margin: 0 }}>
          <span style={fieldLabel}>확인하지 못한 까닭 </span>{it.reason}
        </p>
      )}
      {it.proposed && (
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <span style={fieldLabel}>검증기가 찾은 곳</span>
          <span>
            {it.proposed.name}
            {" · "}<a href={it.proposed.url} target="_blank" rel="noreferrer" style={{ ...linkStyle, wordBreak: "break-all" }}>{it.proposed.url} ↗</a>
            {asOf && <span style={{ color: "var(--muted)" }}>{` · ${asOf}`}</span>}
          </span>
          <q style={{ color: "var(--muted)", wordBreak: "break-word" }}>{it.proposed.quote}</q>
        </div>
      )}
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={fieldLabel}>출처 넣기 — 그 소속을 적은 페이지와 그 페이지의 문장(페이지를 열어 문장이 있는지 확인한 뒤에 적는다)</span>
        <input aria-label="소속" placeholder="소속(그 페이지 표기 그대로)" value={name} onChange={(e) => setName(e.target.value)} style={input} />
        <input ref={urlRef} aria-label="출처 주소" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} style={input} />
        <input aria-label="그 페이지의 문장" placeholder="그 페이지의 문장 그대로(소속 이름 포함)" value={quote} onChange={(e) => setQuote(e.target.value)} style={input} />
        <span><button type="submit" style={actionButton(false)}>확인하고 적기</button></span>
      </form>
    </div>
  );
}

function affiliationActions(it: AuthorAffiliationItem): StageAction[] {
  return [
    {
      label: "출처 넣기",
      title: "아래 칸에 그 소속을 적은 페이지 주소와 그 페이지의 문장을 넣고 [확인하고 적기] — 페이지에서 문장을 확인한 뒤에만 적는다",
      irreversible: true, // 사람이 정한 소속 — 고치려면 다시 넣는다
      local: SOURCE_KEY,
    },
    {
      label: "모름으로 두기",
      title: "출처 없이는 소속을 적지 않는다 — 이 카드만 닫는다(지금 값은 그대로 · 되돌릴 수 있다)",
      run: () => leaveUnknown(it),
    },
    {
      label: "다시 찾기",
      title: "검증기가 다음 회차에 이 저자의 지금 소속을 다시 찾는다 — 못 찾으면 카드가 다시 온다",
      irreversible: true,
      run: () => searchAgain(it),
    },
  ];
}

// ── 카드 ──────────────────────────────────────────────────────────────────────────────────

function AuthorCardEvidence(props: EvidenceProps<AuthorItem>) {
  const { item } = props;
  if (item.kind === "affiliation") return <AffiliationEvidence {...props} item={item} />;
  return <AuthorEvidence {...props} item={item} />;
}

export const authorCard: StreamCard<AuthorItem> = {
  // 신원 카드 id는 저자 id 그대로(옛 카드와 같다) · 소속 카드는 접두 — 한 흐름 안에서 유일.
  idOf: (it) => (it.kind === "affiliation" ? `affiliation:${it.authorId}` : it.authorId),
  label: (it) => (it.kind === "affiliation" ? `${it.name} — 지금 소속` : it.name),
  question: (it) => (it.kind === "affiliation" ? AFFILIATION_QUESTION : STREAM_META.author.question),
  effect: (it) => (it.kind === "affiliation" ? AFFILIATION_EFFECT : STREAM_META.author.effect),
  actions: (it) => (it.kind === "affiliation" ? affiliationActions(it) : identityActions(it)),
  Evidence: AuthorCardEvidence,
};
