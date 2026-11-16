/**
 * 시안 막대 — 저자 소속 기록(2026-11-16 · 기관 스펙 §16 "이후 소속")을 논문 페이지·기관 페이지에서 어떻게 보일지 실제 경로에서 견주는 장치.
 * 사용자가 운영 서버에서 열어 고르면 고른 시안만 남기고 이 파일과 나머지 시안은 지운다(지도 시안 `?spread=0`·`?cam=0`과 같은 관례 — 고르는 동안은
 * 늘 보인다). 고르기는 URL 한 칸(`?later=` — 링크 전환, 클라 상태 없음)이고 `근거`(`?refs=1`)는 각 요소 곁에 그 요소를 받치는 조사 번호
 * (reports/institutions/2026-11-16-later-affiliation-ux/sources.md 1~38 · "위험"은 그 안의 약점 근거)를 띄운다.
 * 새 색 없음(CSS 변수만) · 글자 FS[0]·FS_BADGE · 누르는 높이 TOUCH_TARGET 44 · 호버 전용 없음 · 폴드 821폭에서 한 덩이(줄바꿈 허용).
 * 훅이 없는 표시 부품이라 서버 페이지와 클라 레인(institution-lane)이 함께 쓴다.
 */
import Link from "next/link";
import type { InstitutionAfterwards, PaperAfterwards } from "@/institutions/afterwards";
import { FS, FS_BADGE, PAGE_PAD, RADIUS, TAG_RADIUS, TOUCH_TARGET } from "@/app/home/home-scale";

/** 논문 페이지 시안 — line 레인 밑 한 줄(§3-1 B · 기본 = 조사의 추천, 고르는 것은 사용자) · chip 칩 줄 끝(§3-1 A) · head 머리 저자 줄 꼬리 · off 지금. */
export const PAPER_LATER_VARIANTS = ["line", "chip", "head", "off"] as const;
export type PaperLaterVariant = (typeof PAPER_LATER_VARIANTS)[number];
/** 기관 페이지 시안 — section 논문 목록 뒤 따로 선 절(§3-2 B · 기본) · inline 연도별 목록 안(§3-2 A) · authors 들어온 사람 단위(§3-2 C) · off 지금. */
export const INSTITUTION_LATER_VARIANTS = ["section", "inline", "authors", "off"] as const;
export type InstitutionLaterVariant = (typeof INSTITUTION_LATER_VARIANTS)[number];

/** ?later= 값 → 시안. 모르는 값·없음은 기본(fallback). 배열이면 첫 값. */
export function parseLaterVariant<V extends string>(raw: string | string[] | undefined, variants: readonly V[], fallback: V): V {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (variants as readonly string[]).includes(v ?? "") ? (v as V) : fallback;
}

/** 요소마다 받치는 조사 번호(sources.md) — `근거`를 켰을 때만 곁에 선다. */
export const LATER_REFS = {
  line: "1·2·3·6·7·8·12 · 위험 11",
  chip: "6·7·8 · 위험 3·21",
  head: "1·2·10 · 위험 3·6",
  panel: "3·5·8·16",
  footnote: "3 · 사용자 결정 11-16",
  section: "13·14·15·16·17·18",
  inline: "19·20·23 · 위험 15·16",
  authors: "26·31 · 위험 8",
  count: "15·17·18",
} as const;

/** 지금 주소의 검색 칸을 그대로 두고 set만 바꾼 주소(null이면 지운다). 해시는 붙이지 않는다. */
export function protoHref(path: string, params: Record<string, string | string[] | undefined>, set: Record<string, string | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k in set || v == null) continue;
    for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
  }
  for (const [k, v] of Object.entries(set)) if (v != null) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** 근거 번호 꼬리표 — 시안 장치라 점선 테두리로 내용과 가른다(누르지 않는다). */
export function ProtoRefTag({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <span
      style={{
        fontSize: FS_BADGE, color: "var(--muted)", border: "1px dashed var(--border)", borderRadius: TAG_RADIUS,
        padding: "0 4px", marginLeft: 6, whiteSpace: "nowrap", fontWeight: 400, letterSpacing: 0,
      }}
    >
      시안 근거 {text}
    </span>
  );
}

/** 막대 끝 상태 한 마디(논문) — 이 논문에 무엇이 서는지 · 왜 아무것도 없는지(시안을 바꿔도 같은 논문에선 같은 재료다). */
export function paperLaterStatus(v: PaperAfterwards | null): string {
  if (!v) return "기록을 읽지 못함";
  if (v.groups.length > 0) return `이 논문 ${v.groups.length}곳`;
  switch (v.skipped) {
    case "no_reading": return "첫 쪽 읽기 전 · 따지지 않음";
    case "no_paper_time": return "첫 쪽에 소속 없음 · 따지지 않음";
    case "author_list_mismatch": return "저자 목록 어긋남 · 따지지 않음";
    case "no_date": return "논문 날짜 모름 · 따지지 않음";
    default: return v.unfolded.length > 0 ? `해당 없음 · 목록에 없는 이름 ${v.unfolded.length}개` : "이 논문엔 해당 없음";
  }
}

/** 막대 끝 상태 한 마디(기관). */
export function institutionLaterStatus(v: InstitutionAfterwards | null): string {
  if (!v) return "기록을 읽지 못함";
  return v.rows.length > 0 ? `${v.rows.length}편 · 저자 ${v.arrivals.length}명` : "이 기관엔 해당 없음";
}

export type ProtoOption = { key: string; label: string; href: string };

/** 떠 있는 시안 막대 — 오른쪽 아래(리더 겹층 z ≤ 20 위 · 명령 팔레트 100 아래). 링크마다 누르는 높이 44. */
export function LaterProtoBar(props: {
  title: string; options: readonly ProtoOption[]; current: string; refsOn: boolean; refsHref: string; status: string;
}) {
  const { title, options, current, refsOn, refsHref, status } = props;
  const item = (on: boolean): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", minHeight: TOUCH_TARGET, padding: "0 10px", fontSize: FS[0], whiteSpace: "nowrap",
    textDecoration: "none", color: on ? "var(--text)" : "var(--link)", fontWeight: on ? 600 : 400,
    borderBottom: on ? "2px solid var(--text)" : "2px solid transparent",
  });
  return (
    <nav
      aria-label="시안 고르기"
      style={{
        position: "fixed", right: PAGE_PAD, bottom: PAGE_PAD, zIndex: 30, maxWidth: `calc(100vw - ${PAGE_PAD * 2}px)`,
        display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 2, padding: "0 8px",
        background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS,
      }}
    >
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)", letterSpacing: 0.3, padding: "0 4px", whiteSpace: "nowrap" }}>시안 · {title}</span>
      {options.map((o) => (
        <Link key={o.key} href={o.href} aria-current={o.key === current ? "page" : undefined} style={item(o.key === current)}>
          {o.label}
        </Link>
      ))}
      <Link href={refsHref} aria-current={refsOn ? "true" : undefined} style={item(refsOn)}>
        {refsOn ? "근거 숨기기" : "근거"}
      </Link>
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)", padding: "0 4px", whiteSpace: "nowrap" }}>{status}</span>
    </nav>
  );
}
