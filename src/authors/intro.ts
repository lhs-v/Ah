/**
 * 저자 페이지 머리의 소개 자리 — 시안 비교(2026-11-27). 사용자 "사람에 대한 cv 같은 페이지 인데 보통 그사람에 대한 내용이 위에 보이잖아
 * 사용자가 그 사람에 대해 궁금해서 들어온 페이지 인데. 단순 배치를 위로 쭉 늘려서 보여주는 방법 말고". 소개(definition 절)는 그동안
 * `▸ 관리` 안에만 있었다. 시안 셋을 주소 `?intro=`로 고르고, 고른 뒤 토글은 걷는다. 순수(DB·react 0).
 *   - a 이름 바로 아래: 소개를 이름 바로 아래 머리말로(주어를 뗀다) — LinkedIn 머리 카드(이름 → 머리말 → 지금 자리) ·
 *       위키백과 첫 문단(주제를 먼저 정의) · NN/g 역피라미드(가장 중요한 것 먼저).
 *   - b 소개 칸: 지도 저자 카드·논문 요약과 같은 칸(LeadText)을 머리 끝에 — 같은 종류의 글은 화면마다 같은 모양(내부 일관성).
 *   - c 소개와 서재 논문 요약: 누구인가(소개) + 내 서재와의 접점(usage 절 — 이름표는 정본 "서재 논문 요약") 두 칸 — LinkedIn 머리 카드가
 *       이름 바로 아래 보는 사람과의 접점(함께 아는 사람)을 두는 것과 같은 생각. 소개가 없는 신원 모호 저자(103명)도 서재 논문 요약은 있다.
 *   셋 다 소개 전문을 보인다(더 보기 없음 — 사용자 "저자 페이지에서도 [더보기]로 보여줄 필요가 있어?": 카드는 미리보기, 페이지는 그 사람을 알려고 온 곳).
 */

export const INTRO_VARIANTS = ["none", "a", "b", "c"] as const;
export type IntroVariant = (typeof INTRO_VARIANTS)[number];

/** 주소 값 → 시안. 없거나 모르는 값은 지금 그대로(none). */
export function introVariantOf(v: string | null | undefined): IntroVariant {
  return v === "a" || v === "b" || v === "c" ? v : "none";
}

const SUBJECT_PARTICLE = /^(?:는|은|이|가) /;

/**
 * 한 줄 소개의 주어 떼기 — 이름 바로 아래 줄이라 "Kyle Lo는 …"의 주어가 겹친다. 소개 첫머리가 이름(또는 다른 표기) + 는·은·이·가 + 빈칸이면
 * 그만큼 뗀다(실DB 소개 328개 중 321개가 이 꼴). 맞는 이름이 없거나 뒤가 다른 조사면 그대로 둔다. 긴 이름부터 맞춘다.
 */
export function withoutSubject(text: string, names: readonly string[]): string {
  const t = text.trimStart();
  for (const name of [...names].filter((n) => n !== "").sort((a, b) => b.length - a.length)) {
    if (t.startsWith(name) && SUBJECT_PARTICLE.test(t.slice(name.length))) return t.slice(name.length).replace(SUBJECT_PARTICLE, "");
  }
  return text;
}
