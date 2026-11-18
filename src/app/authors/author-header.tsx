// 저자 머리(기관 스펙 §17.4 저자 · 2단계 — 방향 A "자리 줄"): 이름 · 신원 판정 전이면 `확인 전` · `다른 표기: X (논문 N편)` ·
// `지금 소속: X (YYYY년 M월 확인)` 한 줄(또는 `지금 소속: 확인된 기록 없음`) · 밖 링크(↗). 괄호 확인 달(확인이 없으면 그 문장)이 누르는 곳 — 그 줄 바로
// 아래 출처 줄이 펴진다(소속 이력과 같은 펼침 · 출처 보이기 B 2026-11-18 — 옛 `출처 ▾` 알약은 걷었다).
// 옛 세 출처 줄("소속 LLM: · S2 프로필: · 논문 첫 쪽:")은 걷었다 — 판단을 사용자에게 넘기는 줄이었다(감사 §2-3). 그 셋은 이제 출처 칸 안에만 선다
// (확인 · 가장 늦은 서재 논문에 적힌 소속 · Semantic Scholar 프로필(날짜 없음) — institutions/position-view.ts authorNow). 지금 소속은 마지막 자리에
// 확인이 있을 때만 말한다(기관 페이지 `지금 X에 있다고 확인된 사람`과 같은 셈). 지표(h·논문·인용)는 대표 논문 블록 머리로, 운영 표지(재수확
// 대기 · 자동 처리 3회 실패)는 `▸ 관리`로 옮겼다(§17.1 규칙 3 — 러너·잡·S2를 읽는 화면에 쓰지 않는다).
// 렌더 — 페이지가 detail과 자리 재료(now)를 읽어 내려준다(펼침 상태는 NowLine이 든다).

import type { AuthorDetail } from "@/classify/lens-queries";
import type { AuthorPositionsView } from "@/institutions/position-view";
import { IDENTITY_UNCHECKED, NOW_AFFILIATION_HEAD, S2_PROFILE_LINK } from "@/institutions/position-words";
import { variantsLine } from "@/authors/aliases";
import { AUTHOR_LINK_KIND_LABEL } from "@/app/authors/author-link-cards";
import { s2AuthorUrl } from "@/app/authors/author-labels";
import { NowLine } from "@/app/position-line";
import { FS, GAP } from "@/app/home/home-scale";

/** 신원 검증을 지난 판정 — 아니면 머리에 `확인 전`(지도 오간 사람 카드와 같은 규칙 · 기관 스펙 §17.1 "미검증 · 확인 전"을 하나로). */
export const isVerifiedIdentity = (verdict: AuthorDetail["identityVerdict"]): boolean => verdict === "confirmed" || verdict === "corrected";

export function AuthorHeader(props: { detail: AuthorDetail; now: AuthorPositionsView["now"]; from: string }) {
  const { detail: d, now, from } = props;
  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  const variants = variantsLine(d.variants);
  // 밖 링크(3차 — §17.5): 저자가 둔 링크(홈페이지 · Scholar · GitHub · 소속 — 라벨 표 밖 kind는 버린다) + Semantic Scholar 프로필(id에서 조립)
  const links = [
    ...(d.links ?? []).flatMap((l) => {
      const label = (AUTHOR_LINK_KIND_LABEL as Record<string, string | undefined>)[l.kind];
      return label ? [{ href: l.url, text: `${label} ↗`, title: l.reason }] : [];
    }),
    ...(d.s2AuthorId ? [{ href: s2AuthorUrl(d.s2AuthorId), text: S2_PROFILE_LINK, title: undefined }] : []),
  ];
  return (
    <div style={{ wordBreak: "keep-all" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: FS[1] }}>{d.name}</h1>
        {!isVerifiedIdentity(d.identityVerdict) && <span style={muted}>{IDENTITY_UNCHECKED}</span>}
      </div>
      {/* 다른 표기 — 표기마다 그 이름으로 적힌 서재 논문 수(저자 스펙 §17.3 · 기관 스펙 §17.1 "다른 표기: X (논문 N편)") */}
      {variants != null && <p style={{ ...muted, margin: "4px 0 0", lineHeight: 1.5 }}>{variants}</p>}
      <NowLine segs={now.segs} sources={now.sources} from={from} id="now-affiliation" label={NOW_AFFILIATION_HEAD.replace(/: $/, "")} />
      {links.length > 0 && (
        <p style={{ fontSize: FS[0], margin: 0, display: "flex", flexWrap: "wrap", columnGap: GAP.inner * 2, rowGap: 0, lineHeight: 1.8 }}>
          {links.map((l, i) => (
            <a key={`${l.href}:${i}`} href={l.href} target="_blank" rel="noopener noreferrer" title={l.title} style={{ color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap" }}>
              {l.text}
            </a>
          ))}
        </p>
      )}
    </div>
  );
}
